import type {
  CheckoutSessionInput,
  CheckoutSessionResult,
  FetchLike,
} from '../../types/billing.js';

export interface PolarCheckoutConfig {
  accessToken: string;
  sandbox?: boolean;
  fetchImpl?: FetchLike;
}

export interface PolarCheckoutApiResponse {
  id: string;
  url: string;
  status: string;
  expires_at?: string | null;
}

const POLAR_API_BASE = 'https://api.polar.sh/v1';
const POLAR_SANDBOX_API_BASE = 'https://sandbox-api.polar.sh/v1';

export async function createPolarCheckoutSession(
  input: CheckoutSessionInput,
  config: PolarCheckoutConfig
): Promise<CheckoutSessionResult> {
  if (!config.accessToken) {
    throw new Error('Polar accessToken is required');
  }
  if (!input.productOrPriceId) {
    throw new Error('productOrPriceId (Polar Product ID) is required');
  }

  const baseUrl = config.sandbox ? POLAR_SANDBOX_API_BASE : POLAR_API_BASE;
  const fetchFn: FetchLike = config.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);

  const body: Record<string, unknown> = {
    products: [input.productOrPriceId],
    success_url: input.successUrl,
    allow_discount_codes: input.allowDiscountCodes ?? true,
  };

  if (input.customerEmail) {
    body['customer_email'] = input.customerEmail;
  }
  if (input.externalCustomerId) {
    body['external_customer_id'] = input.externalCustomerId;
  }
  if (input.customData && Object.keys(input.customData).length > 0) {
    body['metadata'] = input.customData;
  }

  const response = await fetchFn(`${baseUrl}/checkouts/`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Polar checkout creation failed (${response.status}): ${errText}`);
  }

  const data = (await response.json()) as PolarCheckoutApiResponse;

  return {
    provider: 'polar',
    checkoutId: data.id,
    checkoutUrl: data.url,
    expiresAt: data.expires_at ?? null,
    rawResponse: data,
  };
}
