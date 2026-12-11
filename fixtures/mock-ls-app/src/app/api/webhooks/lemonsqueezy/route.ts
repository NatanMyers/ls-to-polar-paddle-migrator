import crypto from 'node:crypto';

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  const signature = request.headers.get('x-signature') ?? '';
  const eventName = request.headers.get('x-event-name') ?? '';
  const secret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET ?? '';

  const hmac = crypto.createHmac('sha256', secret);
  const digest = Buffer.from(hmac.update(rawBody).digest('hex'), 'utf8');
  const provided = Buffer.from(signature, 'utf8');

  if (digest.length !== provided.length || !crypto.timingSafeEqual(digest, provided)) {
    return new Response('Invalid signature', { status: 401 });
  }

  const payload = JSON.parse(rawBody) as {
    meta: { event_name: string; custom_data?: { user_id?: string } };
    data: { id: string; attributes: { customer_id: number; variant_id: number; status: string } };
  };

  const lemonSqueezyCustomerId = String(payload.data.attributes.customer_id);
  const lemonSqueezySubscriptionId = payload.data.id;

  switch (eventName || payload.meta.event_name) {
    case 'subscription_created':
      console.log('Activate plan', { lemonSqueezyCustomerId, lemonSqueezySubscriptionId });
      break;
    case 'subscription_updated':
      console.log('Sync plan status', payload.data.attributes.status);
      break;
    case 'subscription_cancelled':
      console.log('Mark cancelling at period end', lemonSqueezySubscriptionId);
      break;
    case 'subscription_payment_failed':
      console.log('Trigger dunning banner', lemonSqueezyCustomerId);
      break;
    case 'order_created':
      console.log('Grant one-time order access');
      break;
    default:
      break;
  }

  return new Response('OK', { status: 200 });
}
