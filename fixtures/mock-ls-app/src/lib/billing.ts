import {
  lemonSqueezySetup,
  createCheckout,
  getSubscription,
  cancelSubscription,
} from '@lemonsqueezy/lemonsqueezy.js';

export function initBilling(): void {
  lemonSqueezySetup({
    apiKey: process.env.LEMONSQUEEZY_API_KEY ?? '',
  });
}

export async function createProCheckout(userId: string, email: string): Promise<string> {
  initBilling();
  const storeId = process.env.LEMONSQUEEZY_STORE_ID ?? '';
  const variantId = '987654';
  const result = await createCheckout(storeId, variantId, {
    checkoutData: {
      email,
      custom: { user_id: userId },
    },
  });
  return result.data?.data.attributes.url ?? 'https://acme.lemonsqueezy.com/checkout/buy/fallback';
}

export async function fetchBillingPortalUrl(lemonSqueezySubscriptionId: string): Promise<string | null> {
  initBilling();
  const sub = await getSubscription(lemonSqueezySubscriptionId);
  return sub.data?.data.attributes.urls.update_payment_method ?? null;
}

export async function stopSubscription(lemonSqueezySubscriptionId: string): Promise<void> {
  initBilling();
  await cancelSubscription(lemonSqueezySubscriptionId);
}
