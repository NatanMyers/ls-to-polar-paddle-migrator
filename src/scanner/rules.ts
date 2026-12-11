export type FindingCategory =
  | 'sdk-import'
  | 'checkout-url'
  | 'webhook-endpoint'
  | 'hmac-verification'
  | 'customer-subscription-ids'
  | 'license-key-api'
  | 'env-config';

export type FindingSeverity = 'high' | 'medium' | 'low';

export interface ScanRule {
  id: string;
  category: FindingCategory;
  severity: FindingSeverity;
  description: string;
  pattern: RegExp;
  /** Optional filename regex to restrict noisy patterns (e.g., generic HMAC helpers). */
  filePattern?: RegExp;
}

export const CATEGORY_LABELS: Record<FindingCategory, string> = {
  'sdk-import': 'SDK Imports & Client Calls',
  'checkout-url': 'Checkout URLs & Lemon.js Overlay',
  'webhook-endpoint': 'Webhook Endpoints & Event Handlers',
  'hmac-verification': 'HMAC Signature Verification',
  'customer-subscription-ids': 'Customer / Subscription / Variant IDs',
  'license-key-api': 'License-Key API Calls',
  'env-config': 'Environment Variables & Config',
};

export const SCAN_RULES: readonly ScanRule[] = [
  // 1. SDK imports & direct SDK calls
  {
    id: 'ls-sdk-package',
    category: 'sdk-import',
    severity: 'high',
    description: 'Reference to @lemonsqueezy/lemonsqueezy.js package',
    pattern: /@lemonsqueezy\/lemonsqueezy\.js/,
  },
  {
    id: 'ls-sdk-setup',
    category: 'sdk-import',
    severity: 'high',
    description: 'Lemon Squeezy SDK initialization (lemonSqueezySetup)',
    pattern: /\blemonSqueezySetup\s*\(/,
  },
  {
    id: 'ls-rest-api-base',
    category: 'sdk-import',
    severity: 'high',
    description: 'Direct call to api.lemonsqueezy.com REST API',
    pattern: /https?:\/\/api\.lemonsqueezy\.com\/v1\/(?!licenses)/i,
  },

  // 2. Checkout URLs & Lemon.js overlay
  {
    id: 'ls-checkout-url',
    category: 'checkout-url',
    severity: 'high',
    description: 'Hosted Lemon Squeezy checkout/buy URL',
    pattern: /https?:\/\/[a-z0-9-]+\.lemonsqueezy\.com\/(?:checkout|buy)\b/i,
  },
  {
    id: 'ls-lemon-js-script',
    category: 'checkout-url',
    severity: 'high',
    description: 'Lemon.js overlay embed script',
    pattern: /app\.lemonsqueezy\.com\/assets\/lemon\.js|lemon\.js/i,
  },
  {
    id: 'ls-overlay-api',
    category: 'checkout-url',
    severity: 'medium',
    description: 'Lemon.js client overlay API or button class',
    pattern: /\b(?:createLemonSqueezy|LemonSqueezy\??\.Url\.Open|lemonsqueezy-button)\b/,
  },

  // 3. Webhook endpoints & LS event names
  {
    id: 'ls-webhook-event-header',
    category: 'webhook-endpoint',
    severity: 'high',
    description: 'Lemon Squeezy X-Event-Name webhook header',
    pattern: /['"`]x-event-name['"`]/i,
  },
  {
    id: 'ls-webhook-event-name',
    category: 'webhook-endpoint',
    severity: 'high',
    description: 'Lemon Squeezy webhook event name literal',
    pattern:
      /['"`](?:subscription_created|subscription_updated|subscription_cancelled|subscription_resumed|subscription_expired|subscription_paused|subscription_unpaused|subscription_payment_failed|subscription_payment_success|subscription_payment_recovered|order_created|order_refunded|license_key_created|license_key_updated)['"`]/,
  },
  {
    id: 'ls-webhook-route-path',
    category: 'webhook-endpoint',
    severity: 'medium',
    description: 'Lemon Squeezy webhook route path',
    pattern: /\/(?:api\/)?webhooks?\/(?:lemon[-_]?squeezy|ls)\b/i,
  },

  // 4. HMAC signature verification
  {
    id: 'ls-hmac-signature-header',
    category: 'hmac-verification',
    severity: 'high',
    description: 'Lemon Squeezy X-Signature HMAC header check',
    pattern: /['"`]x-signature['"`]/i,
  },
  {
    id: 'ls-hmac-sha256-verify',
    category: 'hmac-verification',
    severity: 'high',
    description: 'HMAC-SHA256 webhook signature verification routine',
    pattern: /createHmac\s*\(\s*['"`]sha256['"`]/,
    filePattern: /webhook|lemon|billing|payment/i,
  },
  {
    id: 'ls-timing-safe-equal',
    category: 'hmac-verification',
    severity: 'medium',
    description: 'Timing-safe signature comparison in billing/webhook handler',
    pattern: /\btimingSafeEqual\s*\(/,
    filePattern: /webhook|lemon|billing|payment/i,
  },

  // 5. Customer / Subscription / Variant / Order IDs
  {
    id: 'ls-customer-id-field',
    category: 'customer-subscription-ids',
    severity: 'high',
    description: 'Lemon Squeezy customer ID column or property',
    pattern:
      /\b(?:lemon_?squeezy_?customer_?id|lemonSqueezyCustomerId|ls_customer_id|lsCustomerId)\b/,
  },
  {
    id: 'ls-subscription-id-field',
    category: 'customer-subscription-ids',
    severity: 'high',
    description: 'Lemon Squeezy subscription ID column or property',
    pattern:
      /\b(?:lemon_?squeezy_?subscription_?id|lemonSqueezySubscriptionId|ls_subscription_id|lsSubscriptionId|lemonSqueezyId)\b/,
  },
  {
    id: 'ls-variant-or-order-id-field',
    category: 'customer-subscription-ids',
    severity: 'medium',
    description: 'Lemon Squeezy variant, store, or order ID field',
    pattern:
      /\b(?:lemon_?squeezy_?(?:variant|order|store|product)_?id|lemonSqueezy(?:Variant|Order|Store|Product)Id|ls_(?:variant|order|store)_id)\b/,
  },
  {
    id: 'ls-update-payment-url',
    category: 'customer-subscription-ids',
    severity: 'medium',
    description: 'Lemon Squeezy customer portal / update_payment_method URL field',
    pattern: /\b(?:update_payment_method|customer_portal_update_subscription)\b/,
  },

  // 6. License-key API calls
  {
    id: 'ls-license-api-url',
    category: 'license-key-api',
    severity: 'high',
    description: 'Lemon Squeezy License API endpoint (/v1/licenses/*)',
    pattern: /api\.lemonsqueezy\.com\/v1\/licenses\/(?:activate|validate|deactivate)/i,
  },
  {
    id: 'ls-license-sdk-call',
    category: 'license-key-api',
    severity: 'high',
    description: 'Lemon Squeezy License SDK method call',
    pattern: /\b(?:activateLicense|validateLicense|deactivateLicense|getLicenseKey|listLicenseKeys)\s*\(/,
  },

  // 7. Environment variables & configuration
  {
    id: 'ls-env-var',
    category: 'env-config',
    severity: 'medium',
    description: 'Lemon Squeezy environment variable',
    pattern:
      /\b(?:NEXT_PUBLIC_)?(?:LEMON_?SQUEEZY|LEMONSQUEEZY)_[A-Z0-9_]+\b/,
  },
];
