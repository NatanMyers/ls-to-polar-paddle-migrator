import crypto from 'node:crypto';
import type {
  CanonicalBillingEvent,
  CanonicalEventType,
  WebhookVerificationResult,
} from '../../types/billing.js';
import {
  processWebhookIdempotently,
  type IdempotencyStore,
  type IdempotentProcessResult,
} from '../shared/idempotency.js';

export type PaddleWebhookHeaders =
  | Headers
  | Record<string, string | string[] | undefined>;

export interface PaddleVerifyOptions {
  /** Max allowed clock skew / replay window in seconds (default: 300). */
  toleranceSeconds?: number;
  /** Override current UNIX time in seconds (for deterministic unit tests). */
  nowSeconds?: number;
}

export interface PaddleWebhookPayload {
  event_id: string;
  event_type: string;
  occurred_at: string;
  data: {
    id: string;
    status?: string;
    customer_id?: string | null;
    subscription_id?: string | null;
    currency_code?: string | null;
    paused_at?: string | null;
    canceled_at?: string | null;
    current_billing_period?: {
      starts_at?: string;
      ends_at?: string;
    } | null;
    scheduled_change?: {
      action: 'cancel' | 'pause' | 'resume';
      effective_at?: string;
    } | null;
    items?: Array<{
      price?: {
        id?: string;
        product_id?: string;
        unit_price?: {
          amount?: string;
          currency_code?: string;
        };
      };
    }>;
    details?: {
      totals?: {
        total?: string;
        currency_code?: string;
      };
    };
    custom_data?: Record<string, unknown> | null;
  };
}

function getHeader(headers: PaddleWebhookHeaders, name: string): string | undefined {
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(
    headers as Record<string, string | string[] | undefined>
  )) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

/**
 * Generates a `Paddle-Signature` header (`ts=<unix>;h1=<hex>`) for sandbox testing & Vitest.
 */
export function signPaddleWebhookPayload(params: {
  rawBody: string;
  secret: string;
  timestampSeconds?: number;
}): string {
  const ts = params.timestampSeconds ?? Math.floor(Date.now() / 1000);
  const signedPayload = `${ts}:${params.rawBody}`;
  const h1 = crypto
    .createHmac('sha256', params.secret)
    .update(signedPayload, 'utf8')
    .digest('hex');
  return `ts=${ts};h1=${h1}`;
}

/**
 * Cryptographically verifies Paddle Billing's `Paddle-Signature` header
 * (`ts=<unix>;h1=<hex_hmac_sha256>`) using constant-time comparison and replay protection.
 */
export function verifyPaddleWebhookSignature(
  rawBody: string | Buffer,
  headersOrSignature: PaddleWebhookHeaders | string,
  secret: string,
  options: PaddleVerifyOptions = {}
): WebhookVerificationResult {
  if (!secret) {
    return { valid: false, reason: 'Missing Paddle webhook secret' };
  }

  const signatureHeader =
    typeof headersOrSignature === 'string'
      ? headersOrSignature
      : getHeader(headersOrSignature, 'paddle-signature');

  if (!signatureHeader) {
    return { valid: false, reason: 'Missing Paddle-Signature header' };
  }

  let tsStr: string | undefined;
  const h1Signatures: string[] = [];

  for (const segment of signatureHeader.split(';')) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const val = trimmed.slice(eqIndex + 1).trim();
    if (key === 'ts') {
      tsStr = val;
    } else if (key === 'h1' && val) {
      h1Signatures.push(val);
    }
  }

  if (!tsStr || h1Signatures.length === 0) {
    return { valid: false, reason: 'Malformed Paddle-Signature header (expected ts=...;h1=...)' };
  }

  const tsSeconds = Number(tsStr);
  if (!Number.isInteger(tsSeconds) || tsSeconds <= 0) {
    return { valid: false, reason: 'Invalid ts value in Paddle-Signature header' };
  }

  const tolerance = options.toleranceSeconds ?? 300;
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > tolerance) {
    return {
      valid: false,
      reason: `Paddle webhook timestamp outside tolerance window (${tolerance}s)`,
      timestampSeconds: tsSeconds,
    };
  }

  const bodyString = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const expectedDigest = crypto
    .createHmac('sha256', secret)
    .update(`${tsStr}:${bodyString}`, 'utf8')
    .digest();

  for (const hexSig of h1Signatures) {
    if (!/^[a-fA-F0-9]+$/.test(hexSig) || hexSig.length % 2 !== 0) {
      continue;
    }
    const providedDigest = Buffer.from(hexSig, 'hex');
    if (
      providedDigest.length === expectedDigest.length &&
      crypto.timingSafeEqual(providedDigest, expectedDigest)
    ) {
      return { valid: true, timestampSeconds: tsSeconds };
    }
  }

  return {
    valid: false,
    reason: 'Paddle webhook signature mismatch',
    timestampSeconds: tsSeconds,
  };
}

function normalizeCustomData(
  customData: Record<string, unknown> | null | undefined
): Record<string, string> {
  if (!customData) return {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(customData)) {
    if (v !== null && v !== undefined) {
      result[k] = String(v);
    }
  }
  return result;
}

function mapPaddleStatus(
  rawStatus: string | undefined,
  eventType: string
): CanonicalBillingEvent['status'] {
  if (eventType === 'subscription.paused') return 'paused';
  if (eventType === 'subscription.canceled') return 'cancelled';
  if (eventType === 'subscription.past_due') return 'past_due';
  if (eventType === 'transaction.payment_failed') return 'failed';

  switch (rawStatus) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
      return 'past_due';
    case 'paused':
      return 'paused';
    case 'canceled':
    case 'cancelled':
      return 'cancelled';
    case 'completed':
    case 'paid':
      return 'paid';
    case 'failed':
      return 'failed';
    default:
      return 'unknown';
  }
}

function mapPaddleEventType(
  paddleEventType: string,
  status: CanonicalBillingEvent['status']
): CanonicalEventType | null {
  switch (paddleEventType) {
    case 'subscription.created':
    case 'subscription.activated':
      return 'subscription_created';
    case 'subscription.updated':
    case 'subscription.paused':
    case 'subscription.resumed':
      if (status === 'past_due') {
        return 'subscription_payment_failed';
      }
      return 'subscription_updated';
    case 'subscription.canceled':
      return 'subscription_cancelled';
    case 'subscription.past_due':
    case 'transaction.payment_failed':
      return 'subscription_payment_failed';
    case 'transaction.completed':
    case 'transaction.paid':
      return 'order_created';
    default:
      return null;
  }
}

/**
 * Normalizes a verified Paddle Billing webhook payload into a canonical Lemon Squeezy-compatible event.
 */
export function normalizePaddleWebhookEvent(
  payload: PaddleWebhookPayload
): CanonicalBillingEvent | null {
  const status = mapPaddleStatus(payload.data.status, payload.event_type);
  const canonicalType = mapPaddleEventType(payload.event_type, status);

  if (!canonicalType) {
    return null;
  }

  const customData = normalizeCustomData(payload.data.custom_data);
  const isTransaction = payload.event_type.startsWith('transaction.');
  const firstItem = payload.data.items?.[0];

  const amountRaw =
    payload.data.details?.totals?.total ?? firstItem?.price?.unit_price?.amount ?? null;
  const amountMinor = amountRaw !== null ? Number.parseInt(amountRaw, 10) : null;

  const currency =
    payload.data.currency_code ??
    payload.data.details?.totals?.currency_code ??
    firstItem?.price?.unit_price?.currency_code ??
    null;

  const cancelAtPeriodEnd =
    payload.data.scheduled_change?.action === 'cancel' || status === 'cancelled';

  return {
    idempotencyKey: `paddle:${payload.event_id}`,
    provider: 'paddle',
    providerEventId: payload.event_id,
    providerEventType: payload.event_type,
    eventType: canonicalType,
    occurredAt: payload.occurred_at,
    customerId: payload.data.customer_id ?? null,
    externalCustomerId: customData['user_id'] ?? customData['external_customer_id'] ?? null,
    customerEmail: customData['email'] ?? null,
    subscriptionId: isTransaction
      ? (payload.data.subscription_id ?? null)
      : payload.data.id,
    orderId: isTransaction ? payload.data.id : null,
    productId: firstItem?.price?.product_id ?? null,
    priceOrVariantId: firstItem?.price?.id ?? null,
    status,
    cancelAtPeriodEnd,
    currentPeriodEnd:
      payload.data.current_billing_period?.ends_at ??
      payload.data.scheduled_change?.effective_at ??
      payload.data.canceled_at ??
      null,
    pausedAt:
      payload.data.paused_at ??
      (status === 'paused' ? payload.occurred_at : null),
    currency: currency ? currency.toUpperCase() : null,
    amountMinor: Number.isNaN(amountMinor) ? null : amountMinor,
    customData,
    rawPayload: payload,
  };
}

export interface HandlePaddleWebhookParams<T> {
  rawBody: string | Buffer;
  headers: PaddleWebhookHeaders;
  secret: string;
  idempotencyStore: IdempotencyStore;
  onEvent: (event: CanonicalBillingEvent) => Promise<T>;
  verifyOptions?: PaddleVerifyOptions;
}

export type HandlePaddleWebhookOutcome<T> =
  | { status: 'invalid_signature'; reason: string }
  | { status: 'ignored'; providerEventType: string }
  | IdempotentProcessResult<T>;

export async function handlePaddleWebhook<T>(
  params: HandlePaddleWebhookParams<T>
): Promise<HandlePaddleWebhookOutcome<T>> {
  const verification = verifyPaddleWebhookSignature(
    params.rawBody,
    params.headers,
    params.secret,
    params.verifyOptions
  );

  if (!verification.valid) {
    return {
      status: 'invalid_signature',
      reason: verification.reason ?? 'Invalid signature',
    };
  }

  const bodyStr = Buffer.isBuffer(params.rawBody) ? params.rawBody.toString('utf8') : params.rawBody;
  const payload = JSON.parse(bodyStr) as PaddleWebhookPayload;
  const canonical = normalizePaddleWebhookEvent(payload);

  if (!canonical) {
    return { status: 'ignored', providerEventType: payload.event_type };
  }

  return processWebhookIdempotently(canonical, params.idempotencyStore, params.onEvent);
}
