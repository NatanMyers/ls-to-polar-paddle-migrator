import crypto from 'node:crypto';
import type {
  CanonicalBillingEvent,
  CanonicalEventType,
  CanonicalSubscriptionStatus,
  WebhookVerificationResult,
} from '../../types/billing.js';
import {
  processWebhookIdempotently,
  type IdempotencyStore,
  type IdempotentProcessResult,
} from '../shared/idempotency.js';

export type WebhookHeaders =
  | Headers
  | Record<string, string | string[] | undefined>;

export interface PolarVerifyOptions {
  /** Max allowed clock skew / replay window in seconds (default: 300). */
  toleranceSeconds?: number;
  /** Override current UNIX time in seconds (for deterministic unit tests). */
  nowSeconds?: number;
}

export interface PolarWebhookPayload {
  type: string;
  timestamp?: string;
  data: {
    id: string;
    status?: string;
    customer_id?: string | null;
    customer?: {
      id?: string;
      email?: string | null;
      external_id?: string | null;
    } | null;
    user?: {
      email?: string | null;
    } | null;
    subscription_id?: string | null;
    product_id?: string | null;
    price_id?: string | null;
    cancel_at_period_end?: boolean;
    current_period_end?: string | null;
    ended_at?: string | null;
    paused_at?: string | null;
    amount?: number | null;
    total_amount?: number | null;
    currency?: string | null;
    metadata?: Record<string, unknown> | null;
  };
}

function getHeader(headers: WebhookHeaders, name: string): string | undefined {
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    return headers.get(name) ?? undefined;
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, string | string[] | undefined>)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

/**
 * Resolves a Standard Webhooks signing key:
 * - `whsec_<base64>` -> base64-decoded key bytes (standardwebhooks spec)
 * - `polar_whs_...` or raw secret -> UTF-8 bytes (matches @polar-sh/sdk behavior)
 */
function resolvePolarSigningKey(secret: string): Buffer {
  if (secret.startsWith('whsec_')) {
    return Buffer.from(secret.slice('whsec_'.length), 'base64');
  }
  return Buffer.from(secret, 'utf8');
}

/**
 * Generates Standard Webhooks headers (`webhook-id`, `webhook-timestamp`, `webhook-signature`)
 * for local Polar sandbox testing and Vitest suites.
 */
export function signPolarWebhookPayload(params: {
  rawBody: string;
  secret: string;
  webhookId: string;
  timestampSeconds?: number;
}): Record<string, string> {
  const ts = params.timestampSeconds ?? Math.floor(Date.now() / 1000);
  const key = resolvePolarSigningKey(params.secret);
  const signedContent = `${params.webhookId}.${ts}.${params.rawBody}`;
  const sig = crypto.createHmac('sha256', key).update(signedContent, 'utf8').digest('base64');

  return {
    'webhook-id': params.webhookId,
    'webhook-timestamp': String(ts),
    'webhook-signature': `v1,${sig}`,
  };
}

/**
 * Cryptographically verifies Polar.sh Standard Webhooks headers using HMAC-SHA256
 * with constant-time comparison and replay-window validation.
 */
export function verifyPolarWebhookSignature(
  rawBody: string | Buffer,
  headers: WebhookHeaders,
  secret: string,
  options: PolarVerifyOptions = {}
): WebhookVerificationResult {
  if (!secret) {
    return { valid: false, reason: 'Missing Polar webhook secret' };
  }

  const webhookId = getHeader(headers, 'webhook-id');
  const webhookTimestamp = getHeader(headers, 'webhook-timestamp');
  const webhookSignature = getHeader(headers, 'webhook-signature');

  if (!webhookId || !webhookTimestamp || !webhookSignature) {
    return {
      valid: false,
      reason: 'Missing required Standard Webhooks headers (webhook-id, webhook-timestamp, webhook-signature)',
    };
  }

  const tsSeconds = Number(webhookTimestamp);
  if (!Number.isInteger(tsSeconds) || tsSeconds <= 0) {
    return { valid: false, reason: 'Invalid webhook-timestamp header' };
  }

  const tolerance = options.toleranceSeconds ?? 300;
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSeconds - tsSeconds) > tolerance) {
    return {
      valid: false,
      reason: `Webhook timestamp outside tolerance window (${tolerance}s)`,
      timestampSeconds: tsSeconds,
    };
  }

  const bodyString = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const key = resolvePolarSigningKey(secret);
  const signedContent = `${webhookId}.${webhookTimestamp}.${bodyString}`;
  const expectedDigest = crypto.createHmac('sha256', key).update(signedContent, 'utf8').digest();

  const signatureParts = webhookSignature.trim().split(/\s+/);
  for (const part of signatureParts) {
    const [version, b64Sig] = part.split(',', 2);
    if (version !== 'v1' || !b64Sig) {
      continue;
    }
    const providedDigest = Buffer.from(b64Sig, 'base64');
    if (
      providedDigest.length === expectedDigest.length &&
      crypto.timingSafeEqual(providedDigest, expectedDigest)
    ) {
      return { valid: true, timestampSeconds: tsSeconds };
    }
  }

  return {
    valid: false,
    reason: 'Signature mismatch',
    timestampSeconds: tsSeconds,
  };
}

function normalizeMetadata(metadata: Record<string, unknown> | null | undefined): Record<string, string> {
  if (!metadata) return {};
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(metadata)) {
    if (v !== null && v !== undefined) {
      result[k] = String(v);
    }
  }
  return result;
}

function mapPolarStatus(
  rawStatus: string | undefined,
  eventType: string,
  metadata: Record<string, string>
): CanonicalBillingEvent['status'] {
  if (metadata['billing_paused'] === 'true' || rawStatus === 'paused') {
    return 'paused';
  }
  switch (rawStatus) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
      return 'past_due';
    case 'unpaid':
      return 'unpaid';
    case 'canceled':
    case 'cancelled':
      return 'cancelled';
    case 'revoked':
    case 'expired':
      return 'expired';
    case 'incomplete':
    case 'incomplete_expired':
      return 'incomplete';
    case 'paid':
      return 'paid';
    case 'failed':
      return 'failed';
    default:
      if (eventType === 'order.created' || eventType === 'order.paid') return 'paid';
      if (eventType === 'subscription.revoked') return 'expired';
      if (eventType === 'subscription.canceled') return 'cancelled';
      return 'unknown';
  }
}

function mapPolarEventType(
  polarType: string,
  status: CanonicalBillingEvent['status']
): CanonicalEventType | null {
  switch (polarType) {
    case 'subscription.created':
    case 'subscription.active':
      return 'subscription_created';
    case 'subscription.canceled':
    case 'subscription.revoked':
      return 'subscription_cancelled';
    case 'subscription.past_due':
    case 'order.payment_failed':
      return 'subscription_payment_failed';
    case 'subscription.updated':
    case 'subscription.uncanceled':
      // Polar emits subscription.updated with status="past_due"/"unpaid" on renewal failures,
      // whereas Lemon Squeezy emitted a dedicated subscription_payment_failed event.
      if (status === 'past_due' || status === 'unpaid') {
        return 'subscription_payment_failed';
      }
      return 'subscription_updated';
    case 'order.created':
    case 'order.paid':
      return 'order_created';
    default:
      return null;
  }
}

/**
 * Normalizes a verified Polar webhook payload into a canonical Lemon Squeezy-compatible event.
 * Returns null for non-migrated informational Polar events (e.g. product.updated).
 */
export function normalizePolarWebhookEvent(
  payload: PolarWebhookPayload,
  webhookId: string
): CanonicalBillingEvent | null {
  const customData = normalizeMetadata(payload.data.metadata);
  const status = mapPolarStatus(payload.data.status, payload.type, customData);
  const canonicalType = mapPolarEventType(payload.type, status);

  if (!canonicalType) {
    return null;
  }

  const isOrder = payload.type.startsWith('order.');
  const subscriptionId = isOrder ? (payload.data.subscription_id ?? null) : payload.data.id;
  const orderId = isOrder ? payload.data.id : null;
  const amount = payload.data.total_amount ?? payload.data.amount ?? null;

  return {
    idempotencyKey: `polar:${webhookId}`,
    provider: 'polar',
    providerEventId: webhookId,
    providerEventType: payload.type,
    eventType: canonicalType,
    occurredAt: payload.timestamp ?? new Date().toISOString(),
    customerId: payload.data.customer_id ?? payload.data.customer?.id ?? null,
    externalCustomerId:
      payload.data.customer?.external_id ?? customData['user_id'] ?? null,
    customerEmail: payload.data.customer?.email ?? payload.data.user?.email ?? null,
    subscriptionId,
    orderId,
    productId: payload.data.product_id ?? null,
    priceOrVariantId: payload.data.price_id ?? payload.data.product_id ?? null,
    status: status as CanonicalSubscriptionStatus | 'paid' | 'failed' | 'unknown',
    cancelAtPeriodEnd: Boolean(payload.data.cancel_at_period_end),
    currentPeriodEnd: payload.data.current_period_end ?? payload.data.ended_at ?? null,
    pausedAt:
      payload.data.paused_at ??
      (status === 'paused' ? (payload.timestamp ?? new Date().toISOString()) : null),
    currency: payload.data.currency ? payload.data.currency.toUpperCase() : null,
    amountMinor: typeof amount === 'number' ? amount : null,
    customData,
    rawPayload: payload,
  };
}

export interface HandlePolarWebhookParams<T> {
  rawBody: string | Buffer;
  headers: WebhookHeaders;
  secret: string;
  idempotencyStore: IdempotencyStore;
  onEvent: (event: CanonicalBillingEvent) => Promise<T>;
  verifyOptions?: PolarVerifyOptions;
}

export type HandlePolarWebhookOutcome<T> =
  | { status: 'invalid_signature'; reason: string }
  | { status: 'ignored'; providerEventType: string }
  | IdempotentProcessResult<T>;

export async function handlePolarWebhook<T>(
  params: HandlePolarWebhookParams<T>
): Promise<HandlePolarWebhookOutcome<T>> {
  const verification = verifyPolarWebhookSignature(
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

  const webhookId = getHeader(params.headers, 'webhook-id') ?? crypto.randomUUID();
  const bodyStr = Buffer.isBuffer(params.rawBody) ? params.rawBody.toString('utf8') : params.rawBody;
  const payload = JSON.parse(bodyStr) as PolarWebhookPayload;
  const canonical = normalizePolarWebhookEvent(payload, webhookId);

  if (!canonical) {
    return { status: 'ignored', providerEventType: payload.type };
  }

  return processWebhookIdempotently(canonical, params.idempotencyStore, params.onEvent);
}
