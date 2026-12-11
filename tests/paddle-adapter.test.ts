import { describe, expect, it, vi } from 'vitest';
import {
  InMemoryIdempotencyStore,
  paddle,
  type CanonicalBillingEvent,
  type FetchLike,
} from '../src/index.js';

const NOW = 1_797_000_000;
const PADDLE_SECRET = 'pdl_ntfset_01j8testwebhooksecret999';

function makePaddleSubscriptionPayload(
  eventType: string,
  overrides: Partial<paddle.PaddleWebhookPayload['data']> = {}
): paddle.PaddleWebhookPayload {
  return {
    event_id: `evt_${eventType.replace('.', '_')}_001`,
    event_type: eventType,
    occurred_at: '2026-12-11T12:00:00.000Z',
    data: {
      id: 'sub_01j8paddle001',
      status: 'active',
      customer_id: 'ctm_01j8paddle001',
      currency_code: 'USD',
      current_billing_period: {
        starts_at: '2026-12-11T12:00:00.000Z',
        ends_at: '2027-01-11T12:00:00.000Z',
      },
      items: [
        {
          price: {
            id: 'pri_01j8pro_monthly',
            product_id: 'pro_01j8pro',
            unit_price: { amount: '2900', currency_code: 'USD' },
          },
        },
      ],
      custom_data: { user_id: 'usr_42', email: 'founder@acme.dev' },
      ...overrides,
    },
  };
}

describe('Paddle Billing Adapter', () => {
  describe('Checkout Session & Overlay Config', () => {
    it('creates a Paddle Billing transaction checkout session', async () => {
      const fetchMock = vi.fn<FetchLike>().mockResolvedValue({
        ok: true,
        status: 201,
        text: async () => '',
        json: async () => ({
          data: {
            id: 'txn_01j8checkout',
            status: 'ready',
            checkout: {
              url: 'https://sandbox-buy.paddle.com/checkout/txn_01j8checkout',
            },
          },
        }),
      });

      const result = await paddle.createPaddleCheckoutSession(
        {
          productOrPriceId: 'pri_01j8pro_monthly',
          externalCustomerId: 'usr_42',
          successUrl: 'https://acme.dev/billing/success',
        },
        { apiKey: 'pdl_sdbx_apikey_test', sandbox: true, fetchImpl: fetchMock }
      );

      expect(result.provider).toBe('paddle');
      expect(result.checkoutId).toBe('txn_01j8checkout');
      expect(result.checkoutUrl).toContain('txn_01j8checkout');
      expect(fetchMock).toHaveBeenCalledWith(
        'https://sandbox-api.paddle.com/transactions',
        expect.objectContaining({ method: 'POST' })
      );
    });

    it('builds Paddle.js overlay config as a lemon.js drop-in replacement', () => {
      const cfg = paddle.buildPaddleOverlayConfig({
        productOrPriceId: 'pri_01j8pro_monthly',
        customerEmail: 'founder@acme.dev',
        externalCustomerId: 'usr_42',
        successUrl: 'https://acme.dev/thanks',
      });

      expect(cfg.items).toEqual([{ priceId: 'pri_01j8pro_monthly', quantity: 1 }]);
      expect(cfg.customer?.email).toBe('founder@acme.dev');
      expect(cfg.customData?.['user_id']).toBe('usr_42');
    });
  });

  describe('Cryptographic Paddle-Signature Verification', () => {
    it('verifies valid ts/h1 signatures and rotated multi-h1 headers', () => {
      const rawBody = JSON.stringify(makePaddleSubscriptionPayload('subscription.created'));
      const sigHeader = paddle.signPaddleWebhookPayload({
        rawBody,
        secret: PADDLE_SECRET,
        timestampSeconds: NOW,
      });

      const res = paddle.verifyPaddleWebhookSignature(
        rawBody,
        { 'Paddle-Signature': sigHeader },
        PADDLE_SECRET,
        { nowSeconds: NOW + 15 }
      );
      expect(res.valid).toBe(true);

      // Multi-h1 during webhook secret rotation
      const rotatedHeader = `${sigHeader.split(';')[0]};h1=deadbeef00;${sigHeader.split(';')[1]}`;
      const rotatedRes = paddle.verifyPaddleWebhookSignature(
        rawBody,
        rotatedHeader,
        PADDLE_SECRET,
        { nowSeconds: NOW + 15 }
      );
      expect(rotatedRes.valid).toBe(true);
    });

    it('rejects tampered payloads, replayed timestamps, and malformed headers', () => {
      const rawBody = JSON.stringify(makePaddleSubscriptionPayload('subscription.created'));
      const sigHeader = paddle.signPaddleWebhookPayload({
        rawBody,
        secret: PADDLE_SECRET,
        timestampSeconds: NOW,
      });

      expect(
        paddle.verifyPaddleWebhookSignature(
          rawBody.replace('2900', '100'),
          { 'paddle-signature': sigHeader },
          PADDLE_SECRET,
          { nowSeconds: NOW + 5 }
        ).valid
      ).toBe(false);

      expect(
        paddle.verifyPaddleWebhookSignature(
          rawBody,
          { 'paddle-signature': sigHeader },
          PADDLE_SECRET,
          { nowSeconds: NOW + 600, toleranceSeconds: 300 }
        ).valid
      ).toBe(false);

      expect(
        paddle.verifyPaddleWebhookSignature(rawBody, 'ts=abc;h1=nothex', PADDLE_SECRET, {
          nowSeconds: NOW,
        }).valid
      ).toBe(false);
    });
  });

  describe('Event Normalization & Edge-Case States', () => {
    it('normalizes created, canceled, past_due, paused, and transaction.completed events', () => {
      const created = paddle.normalizePaddleWebhookEvent(
        makePaddleSubscriptionPayload('subscription.activated')
      );
      expect(created?.eventType).toBe('subscription_created');
      expect(created?.status).toBe('active');
      expect(created?.amountMinor).toBe(2900);

      const scheduledCancel = paddle.normalizePaddleWebhookEvent(
        makePaddleSubscriptionPayload('subscription.updated', {
          status: 'active',
          scheduled_change: { action: 'cancel', effective_at: '2027-01-11T12:00:00.000Z' },
        })
      );
      expect(scheduledCancel?.eventType).toBe('subscription_updated');
      expect(scheduledCancel?.cancelAtPeriodEnd).toBe(true);

      const canceled = paddle.normalizePaddleWebhookEvent(
        makePaddleSubscriptionPayload('subscription.canceled', {
          status: 'canceled',
          canceled_at: '2026-12-11T12:30:00.000Z',
        })
      );
      expect(canceled?.eventType).toBe('subscription_cancelled');
      expect(canceled?.status).toBe('cancelled');

      const pastDue = paddle.normalizePaddleWebhookEvent(
        makePaddleSubscriptionPayload('subscription.past_due', { status: 'past_due' })
      );
      expect(pastDue?.eventType).toBe('subscription_payment_failed');
      expect(pastDue?.status).toBe('past_due');

      const paused = paddle.normalizePaddleWebhookEvent(
        makePaddleSubscriptionPayload('subscription.paused', {
          status: 'paused',
          paused_at: '2026-12-11T12:45:00.000Z',
        })
      );
      expect(paused?.eventType).toBe('subscription_updated');
      expect(paused?.status).toBe('paused');
      expect(paused?.pausedAt).toBe('2026-12-11T12:45:00.000Z');

      const order = paddle.normalizePaddleWebhookEvent({
        event_id: 'evt_txn_completed_1',
        event_type: 'transaction.completed',
        occurred_at: '2026-12-11T13:00:00.000Z',
        data: {
          id: 'txn_01j8done',
          status: 'completed',
          customer_id: 'ctm_01j8paddle001',
          subscription_id: 'sub_01j8paddle001',
          currency_code: 'USD',
          details: { totals: { total: '4900', currency_code: 'USD' } },
        },
      });
      expect(order?.eventType).toBe('order_created');
      expect(order?.orderId).toBe('txn_01j8done');
      expect(order?.amountMinor).toBe(4900);
    });
  });

  describe('Idempotency & Self-Hosted License-Key Compatibility Layer', () => {
    it('enforces idempotent handling on duplicate Paddle deliveries', async () => {
      const store = new InMemoryIdempotencyStore();
      const seen: CanonicalBillingEvent[] = [];
      const rawBody = JSON.stringify(makePaddleSubscriptionPayload('subscription.created'));
      const sig = paddle.signPaddleWebhookPayload({
        rawBody,
        secret: PADDLE_SECRET,
        timestampSeconds: NOW,
      });

      const first = await paddle.handlePaddleWebhook({
        rawBody,
        headers: { 'paddle-signature': sig },
        secret: PADDLE_SECRET,
        idempotencyStore: store,
        verifyOptions: { nowSeconds: NOW },
        onEvent: async (e) => {
          seen.push(e);
          return e.idempotencyKey;
        },
      });
      const second = await paddle.handlePaddleWebhook({
        rawBody,
        headers: { 'paddle-signature': sig },
        secret: PADDLE_SECRET,
        idempotencyStore: store,
        verifyOptions: { nowSeconds: NOW },
        onEvent: async (e) => {
          seen.push(e);
          return e.idempotencyKey;
        },
      });

      expect(first.status).toBe('processed');
      expect(second.status).toBe('duplicate');
      expect(seen).toHaveLength(1);
    });

    it('preserves legacy Lemon Squeezy license keys, enforces limits, and revokes on cancel', async () => {
      const repo = new paddle.InMemoryLicenseKeyRepository();
      const service = new paddle.PaddleLicenseKeyService(repo);

      const issued = await service.issueKey({
        customerId: 'ctm_01j8paddle001',
        productId: 'pro_01j8pro',
        subscriptionId: 'sub_01j8paddle001',
        activationLimit: 2,
        existingKey: '38B1460A-510D-4067-A91D-77B872934D51',
      });
      expect(issued.key).toBe('38B1460A-510D-4067-A91D-77B872934D51');

      const act1 = await service.activate({
        licenseKey: issued.key,
        instanceName: 'work-laptop',
      });
      expect(act1.activated).toBe(true);
      expect(act1.license_key?.activation_usage).toBe(1);

      const act2 = await service.activate({
        licenseKey: issued.key,
        instanceName: 'home-desktop',
      });
      expect(act2.activated).toBe(true);

      // 3rd activation exceeds limit of 2
      const act3 = await service.activate({
        licenseKey: issued.key,
        instanceName: 'extra-machine',
      });
      expect(act3.activated).toBe(false);
      expect(act3.error).toContain('Activation limit reached');

      // Validate active instance
      const valid = await service.validate({
        licenseKey: issued.key,
        instanceId: act1.instance?.id,
      });
      expect(valid.valid).toBe(true);
      expect(valid.instance?.name).toBe('work-laptop');

      // Deactivate 1st instance frees a slot
      const deact = await service.deactivate({
        licenseKey: issued.key,
        instanceId: act1.instance!.id,
      });
      expect(deact.deactivated).toBe(true);
      expect(deact.license_key?.activation_usage).toBe(1);

      // Revoke on subscription_cancelled
      const revokedCount = await service.revokeBySubscriptionId('sub_01j8paddle001');
      expect(revokedCount).toBe(1);

      const afterRevoke = await service.validate({ licenseKey: issued.key });
      expect(afterRevoke.valid).toBe(false);
      expect(afterRevoke.license_key?.status).toBe('disabled');
    });
  });
});
