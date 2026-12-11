export type BillingProvider = 'polar' | 'paddle';

/**
 * Canonical Lemon Squeezy-compatible event types produced by both Polar.sh and
 * Paddle Billing webhook normalizers so downstream app business logic stays untouched.
 */
export type CanonicalEventType =
  | 'subscription_created'
  | 'subscription_updated'
  | 'subscription_cancelled'
  | 'subscription_payment_failed'
  | 'order_created';

export type CanonicalSubscriptionStatus =
  | 'active'
  | 'trialing'
  | 'past_due'
  | 'paused'
  | 'cancelled'
  | 'expired'
  | 'unpaid'
  | 'incomplete';

export interface CanonicalBillingEvent {
  /** Deterministic idempotency key safe for DB unique constraint (e.g. "polar:evt_123"). */
  idempotencyKey: string;
  provider: BillingProvider;
  providerEventId: string;
  providerEventType: string;
  /** Mapped Lemon Squeezy equivalent event name. */
  eventType: CanonicalEventType;
  occurredAt: string;
  customerId: string | null;
  externalCustomerId: string | null;
  customerEmail: string | null;
  subscriptionId: string | null;
  orderId: string | null;
  productId: string | null;
  priceOrVariantId: string | null;
  status: CanonicalSubscriptionStatus | 'paid' | 'failed' | 'unknown';
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  pausedAt: string | null;
  currency: string | null;
  /** Amount in minor currency units (e.g. cents), if present. */
  amountMinor: number | null;
  customData: Record<string, string>;
  rawPayload: unknown;
}

export interface CheckoutSessionInput {
  /** Polar Product ID or Paddle Price ID. */
  productOrPriceId: string;
  quantity?: number;
  customerEmail?: string;
  externalCustomerId?: string;
  successUrl: string;
  cancelUrl?: string;
  allowDiscountCodes?: boolean;
  customData?: Record<string, string>;
}

export interface CheckoutSessionResult {
  provider: BillingProvider;
  checkoutId: string;
  checkoutUrl: string;
  expiresAt: string | null;
  rawResponse: unknown;
}

export interface WebhookVerificationResult {
  valid: boolean;
  reason?: string;
  timestampSeconds?: number;
}

export interface LicenseKeyActivateInput {
  licenseKey: string;
  instanceName: string;
}

export interface LicenseKeyValidateInput {
  licenseKey: string;
  instanceId?: string;
}

export interface LicenseKeyDeactivateInput {
  licenseKey: string;
  instanceId: string;
}

/**
 * Drop-in response shape matching Lemon Squeezy's /v1/licenses/* JSON contract
 * so desktop apps, CLI tools, and WordPress/Electron plugins keep working without
 * forcing an immediate client upgrade.
 */
export interface LemonSqueezyCompatLicenseResponse {
  valid?: boolean;
  activated?: boolean;
  deactivated?: boolean;
  error: string | null;
  license_key: {
    id: string;
    status: 'inactive' | 'active' | 'expired' | 'disabled';
    key: string;
    activation_limit: number;
    activation_usage: number;
    created_at: string;
    expires_at: string | null;
  } | null;
  instance: {
    id: string;
    name: string;
    created_at: string;
  } | null;
  meta: {
    provider: BillingProvider;
    customer_id: string | null;
    product_id: string | null;
    subscription_id?: string | null;
  };
}

export type FetchLike = (
  input: string | URL,
  init?: RequestInit
) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
}>;
