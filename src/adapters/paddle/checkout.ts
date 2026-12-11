import type {
  CheckoutSessionInput,
  CheckoutSessionResult,
  FetchLike,
} from '../../types/billing.js';

export interface PaddleCheckoutConfig {
  apiKey: string;
  sandbox?: boolean;
  fetchImpl?: FetchLike;
}

export interface PaddleTransactionApiResponse {
  data: {
    id: string;
    status: string;
    checkout?: {
      url?: string | null;
    } | null;
  };
}

export interface PaddleOverlayCheckoutConfig {
  items: Array<{ priceId: string; quantity: number }>;
  customer?: { email: string };
  customData?: Record<string, string>;
  settings: {
    successUrl: string;
    allowLogout?: boolean;
  };
}

const PADDLE_API_BASE = 'https://api.paddle.com';
const PADDLE_SANDBOX_API_BASE = 'https://sandbox-api.paddle.com';

/**
 * Creates a server-side Paddle Billing v2 Transaction and returns its hosted checkout URL.
 */
export async function createPaddleCheckoutSession(
  input: CheckoutSessionInput,
  config: PaddleCheckoutConfig
): Promise<CheckoutSessionResult> {
  if (!config.apiKey) {
    throw new Error('Paddle apiKey is required');
  }
  if (!input.productOrPriceId) {
    throw new Error('productOrPriceId (Paddle Price ID, e.g. pri_...) is required');
  }

  const baseUrl = config.sandbox ? PADDLE_SANDBOX_API_BASE : PADDLE_API_BASE;
  const fetchFn: FetchLike = config.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);

  const customData: Record<string, string> = {
    ...(input.customData ?? {}),
  };
  if (input.externalCustomerId && !customData['user_id']) {
    customData['user_id'] = input.externalCustomerId;
  }

  const body: Record<string, unknown> = {
    items: [
      {
        price_id: input.productOrPriceId,
        quantity: input.quantity ?? 1,
      },
    ],
    checkout: {
      url: input.successUrl,
    },
  };

  if (Object.keys(customData).length > 0) {
    body['custom_data'] = customData;
  }

  const response = await fetchFn(`${baseUrl}/transactions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Paddle transaction/checkout creation failed (${response.status}): ${errText}`);
  }

  const payload = (await response.json()) as PaddleTransactionApiResponse;
  const checkoutUrl = payload.data.checkout?.url;
  if (!checkoutUrl) {
    throw new Error(
      `Paddle transaction ${payload.data.id} succeeded without checkout.url; configure a default payment link in Paddle Checkout Settings.`
    );
  }

  return {
    provider: 'paddle',
    checkoutId: payload.data.id,
    checkoutUrl,
    expiresAt: null,
    rawResponse: payload,
  };
}

/**
 * Drop-in Paddle.js overlay configuration replacing `LemonSqueezy.Url.Open(...)`.
 */
export function buildPaddleOverlayConfig(
  input: CheckoutSessionInput
): PaddleOverlayCheckoutConfig {
  const customData: Record<string, string> = {
    ...(input.customData ?? {}),
  };
  if (input.externalCustomerId && !customData['user_id']) {
    customData['user_id'] = input.externalCustomerId;
  }

  return {
    items: [{ priceId: input.productOrPriceId, quantity: input.quantity ?? 1 }],
    ...(input.customerEmail ? { customer: { email: input.customerEmail } } : {}),
    ...(Object.keys(customData).length > 0 ? { customData } : {}),
    settings: {
      successUrl: input.successUrl,
      allowLogout: false,
    },
  };
}
