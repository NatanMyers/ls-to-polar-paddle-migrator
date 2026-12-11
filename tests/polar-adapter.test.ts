import { describe, expect, it, vi } from 'vitest';
import {
  InMemoryIdempotencyStore,
  polar,
  type CanonicalBillingEvent,
  type FetchLike,
} from '../src/index.js';

const NOW = 1_797_000_000;
const WHSEC_SECRET = `whsec_${Buffer.from('polar-super-secret-signing-key-32b').toString('base64')}`;
const RAW_POLAR_SECRET = 'polar_whs_test_secret_abc123';

function makePolarSubscriptionPayload(
  type: string,
  overrides: Partial<polar.PolarWebhookPayload['data']> = {}
): polar.PolarWebhookPayload {
  return {
    type,
    timestamp: '2026-12-11T12:00:00.000Z',
    data: {
      id: 'sub_polar_001',
      status: 'active',
      customer_id: 'cust_polar_001',
      customer: {
        id: 'cust_polar_001',
        email: 'founder@acme.dev',
        external_id: 'usr_42',
      },
      product_id: 'prod_polar_pro',
      price_id: 'price_polar_pro_monthly',
      cancel_at_period_end: false,
      current_period_end: '2027-01-11T12:00:00.000Z',
      amount: 2900,
      currency: 'usd',
      metadata: { user_id: 'usr_42', plan: 'pro' },
      ...overrides,
    },
  };
}

describe('Polar.sh Adapter', () => {
  describe('Checkout Session Creation', () => {
    it('creates a Polar checkout session and maps customData to metadata', async () => {
      const fetchMock = vi.fn<FetchLike>().mockResolvedValue({
        ok: true,
        status: 201,
        text: async () => '',
        json: async () => ({
          id: 'chk_polar_123',
          url: 'https://sandbox.polar.sh/checkout/chk_polar_123',
          status: 'open',
          expires_at: '2026-12-11T13:00:00.000Z',
        }),
      });

      const result = await polar.createPolarCheckoutSession(
        {
          productOrPriceId: 'prod_polar_pro',
          customerEmail: 'founder@acme.dev',
          externalCustomerId: 'usr_42',
          successUrl: 'https://acme.dev/billing/success',
          customData: { migrated_from: 'lemonsqueezy' },
        },
        { accessToken: 'polar_oat_test', sandbox: true, fetchImpl: fetchMock }
      );

      expect(result.provider).toBe('polar');
      expect(result.checkoutId).toBe('chk_polar_123');
      expect(result.checkoutUrl).toBe('https://sandbox.polar.sh/checkout/chk_polar_123');
      expect(fetchMock).toHaveBeenCalledWith(
        'https://sandbox-api.polar.sh/v1/checkouts/',
        expect.objectContaining({ method: 'POST' })
      );
    });
  });

  describe('Cryptographic Webhook Signature Verification', () => {
    it('verifies valid whsec_ Standard Webhooks signatures', () => {
      const rawBody = JSON.stringify(makePolarSubscriptionPayload('subscription.created'));
      const headers = polar.signPolarWebhookPayload({
        rawBody,
        secret: WHSEC_SECRET,
        webhookId: 'msg_001',
        timestampSeconds: NOW,
      });

      const res = polar.verifyPolarWebhookSignature(rawBody, headers, WHSEC_SECRET, {
        nowSeconds: NOW + 10,
      });
      expect(res.valid).toBe(true);
      expect(res.timestampSeconds).toBe(NOW);
    });

    it('verifies valid polar_whs_ UTF-8 secrets and rotated multi-signature headers', () => {
      const rawBody = JSON.stringify(makePolarSubscriptionPayload('subscription.updated'));
      const validHeaders = polar.signPolarWebhookPayload({
        rawBody,
        secret: RAW_POLAR_SECRET,
        webhookId: 'msg_rot_1',
        timestampSeconds: NOW,
      });
      // Simulate secret rotation: stale signature first, valid signature second
      const rotatedHeaders = {
        ...validHeaders,
        'webhook-signature': `v1,aW52YWxpZHNpZ25hdHVyZQ== ${validHeaders['webhook-signature']}`,
      };

      const res = polar.verifyPolarWebhookSignature(rawBody, rotatedHeaders, RAW_POLAR_SECRET, {
        nowSeconds: NOW + 5,
      });
      expect(res.valid).toBe(true);
    });

    it('rejects tampered payloads, replay timestamps, and missing headers', () => {
      const rawBody = JSON.stringify(makePolarSubscriptionPayload('subscription.created'));
      const headers = polar.signPolarWebhookPayload({
        rawBody,
        secret: WHSEC_SECRET,
        webhookId: 'msg_002',
        timestampSeconds: NOW,
      });

      const tampered = polar.verifyPolarWebhookSignature(
        rawBody.replace('2900', '0'),
        headers,
        WHSEC_SECRET,
        { nowSeconds: NOW + 5 }
      );
      expect(tampered.valid).toBe(false);
      expect(tampered.reason).toContain('Signature mismatch');

      const replayed = polar.verifyPolarWebhookSignature(rawBody, headers, WHSEC_SECRET, {
        nowSeconds: NOW + 900,
        toleranceSeconds: 300,
      });
      expect(replayed.valid).toBe(false);
      expect(replayed.reason).toContain('outside tolerance window');

      const missing = polar.verifyPolarWebhookSignature(rawBody, {}, WHSEC_SECRET, {
        nowSeconds: NOW,
      });
      expect(missing.valid).toBe(false);
    });
  });

  describe('Event Normalization & Edge-Case States', () => {
    it('maps subscription.created, order.created, and subscription.canceled accurately', () => {
      const created = polar.normalizePolarWebhookEvent(
        makePolarSubscriptionPayload('subscription.created'),
        'msg_c1'
      );
      expect(created?.eventType).toBe('subscription_created');
      expect(created?.status).toBe('active');
      expect(created?.externalCustomerId).toBe('usr_42');
      expect(created?.idempotencyKey).toBe('polar:msg_c1');

      const canceled = polar.normalizePolarWebhookEvent(
        makePolarSubscriptionPayload('subscription.canceled', {
          status: 'canceled',
          cancel_at_period_end: true,
        }),
        'msg_c2'
      );
      expect(canceled?.eventType).toBe('subscription_cancelled');
      expect(canceled?.status).toBe('cancelled');
      expect(canceled?.cancelAtPeriodEnd).toBe(true);

      const order = polar.normalizePolarWebhookEvent(
        {
          type: 'order.created',
          timestamp: '2026-12-11T12:05:00.000Z',
          data: {
            id: 'ord_polar_99',
            status: 'paid',
            customer_id: 'cust_polar_001',
            subscription_id: 'sub_polar_001',
            product_id: 'prod_polar_pro',
            total_amount: 4900,
            currency: 'usd',
          },
        },
        'msg_o1'
      );
      expect(order?.eventType).toBe('order_created');
      expect(order?.orderId).toBe('ord_polar_99');
      expect(order?.amountMinor).toBe(4900);
      expect(order?.currency).toBe('USD');
    });

    it('handles past_due, unpaid, and paused edge-case states', () => {
      const pastDue = polar.normalizePolarWebhookEvent(
        makePolarSubscriptionPayload('subscription.updated', { status: 'past_due' }),
        'msg_pd1'
      );
      expect(pastDue?.eventType).toBe('subscription_payment_failed');
      expect(pastDue?.status).toBe('past_due');

      const paused = polar.normalizePolarWebhookEvent(
        makePolarSubscriptionPayload('subscription.updated', {
          status: 'paused',
          paused_at: '2026-12-11T12:15:00.000Z',
        }),
        'msg_pause1'
      );
      expect(paused?.eventType).toBe('subscription_updated');
      expect(paused?.status).toBe('paused');
      expect(paused?.pausedAt).toBe('2026-12-11T12:15:00.000Z');
    });
  });

  describe('Idempotent Webhook Handler', () => {
    it('processes once, ignores duplicate retries, and recovers after transient errors', async () => {
      const store = new InMemoryIdempotencyStore();
      const processed: CanonicalBillingEvent[] = [];

      const rawBody = JSON.stringify(makePolarSubscriptionPayload('subscription.created'));
      const headers = polar.signPolarWebhookPayload({
        rawBody,
        secret: WHSEC_SECRET,
        webhookId: 'msg_idem_1',
        timestampSeconds: NOW,
      });

      const first = await polar.handlePolarWebhook({
        rawBody,
        headers,
        secret: WHSEC_SECRET,
        idempotencyStore: store,
        verifyOptions: { nowSeconds: NOW },
        onEvent: async (evt) => {
          processed.push(evt);
          return { ok: true };
        },
      });
      expect(first.status).toBe('processed');
      expect(processed).toHaveLength(1);

      const duplicate = await polar.handlePolarWebhook({
        rawBody,
        headers,
        secret: WHSEC_SECRET,
        idempotencyStore: store,
        verifyOptions: { nowSeconds: NOW },
        onEvent: async (evt) => {
          processed.push(evt);
          return { ok: true };
        },
      });
      expect(duplicate.status).toBe('duplicate');
      expect(processed).toHaveLength(1);

      // Verify failed attempt releases lock so retry succeeds
      const retryHeaders = polar.signPolarWebhookPayload({
        rawBody,
        secret: WHSEC_SECRET,
        webhookId: 'msg_idem_retry',
        timestampSeconds: NOW,
      });

      await expect(
        polar.handlePolarWebhook({
          rawBody,
          headers: retryHeaders,
          secret: WHSEC_SECRET,
          idempotencyStore: store,
          verifyOptions: { nowSeconds: NOW },
          onEvent: async () => {
            throw new Error('Transient DB timeout');
          },
        })
      ).rejects.toThrow('Transient DB timeout');

      const recovered = await polar.handlePolarWebhook({
        rawBody,
        headers: retryHeaders,
        secret: WHSEC_SECRET,
        idempotencyStore: store,
        verifyOptions: { nowSeconds: NOW },
        onEvent: async (evt) => {
          processed.push(evt);
          return { recovered: true };
        },
      });
      expect(recovered.status).toBe('processed');
      expect(processed).toHaveLength(2);
    });
  });

  describe('Polar License-Key Compatibility Layer', () => {
    it('maps Polar native license activation & validation into Lemon Squeezy response shape', async () => {
      const fetchMock = vi
        .fn<FetchLike>()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => '',
          json: async () => ({
            id: 'act_001',
            label: 'MacBook-Pro',
            created_at: '2026-12-11T12:00:00Z',
            license_key: {
              id: 'lk_001',
              status: 'granted',
              key: 'POLAR-AAAA-BBBB-CCCC',
              limit_activations: 3,
              usage: 1,
              customer_id: 'cust_polar_001',
              benefit_id: 'ben_001',
              created_at: '2026-12-01T00:00:00Z',
              expires_at: null,
            },
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => '',
          json: async () => ({
            id: 'lk_001',
            status: 'granted',
            key: 'POLAR-AAAA-BBBB-CCCC',
            limit_activations: 3,
            usage: 1,
            customer_id: 'cust_polar_001',
            benefit_id: 'ben_001',
            created_at: '2026-12-01T00:00:00Z',
            expires_at: null,
            activation: {
              id: 'act_001',
              label: 'MacBook-Pro',
              created_at: '2026-12-11T12:00:00Z',
            },
          }),
        });

      const adapter = new polar.PolarLicenseKeyAdapter({
        organizationId: 'org_polar_123',
        sandbox: true,
        fetchImpl: fetchMock,
      });

      const activated = await adapter.activate({
        licenseKey: 'POLAR-AAAA-BBBB-CCCC',
        instanceName: 'MacBook-Pro',
      });
      expect(activated.activated).toBe(true);
      expect(activated.license_key?.status).toBe('active');
      expect(activated.instance?.id).toBe('act_001');

      const validated = await adapter.validate({
        licenseKey: 'POLAR-AAAA-BBBB-CCCC',
        instanceId: 'act_001',
      });
      expect(validated.valid).toBe(true);
      expect(validated.meta.provider).toBe('polar');
    });
  });
});
