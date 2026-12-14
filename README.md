# `ls-to-polar-paddle-migrator`

**Open-source TypeScript migration toolkit for moving production SaaS apps off Lemon Squeezy to Polar.sh or Paddle Billing with zero downtime.**

> **Timeline Context:** Lemon Squeezy closed to new sellers on **November 16, 2026**, and permanently shuts down on **March 31, 2027**. This kit gives indie SaaS teams a fast, auditable path off Lemon Squeezy without rewriting core billing logic or losing active subscribers.

---

## What's Inside

| Module | Purpose |
| --- | --- |
| [`src/scanner/`](./src/scanner/) | CLI code auditor (`ls-audit`) that scans Next.js / Node / Express repos and outputs `MIGRATION_AUDIT.md` with exact file/line references for SDK calls, `lemon.js` / checkout URLs, webhooks, HMAC checks, DB IDs, and license keys. |
| [`src/adapters/polar/`](./src/adapters/polar/) | Strictly typed **Polar.sh** drop-in adapter: checkout sessions, Standard Webhooks cryptographic verification, idempotent event normalizer, native Polar License Key compatibility wrapper, and SQL/Prisma ID mapper. |
| [`src/adapters/paddle/`](./src/adapters/paddle/) | Strictly typed **Paddle Billing (v2)** drop-in adapter: transaction checkout + Paddle.js overlay config, `Paddle-Signature` (`ts;h1`) verification, idempotent event normalizer, self-hosted License Key compatibility engine, and SQL/Prisma ID mapper. |
| [`PRE_MIGRATION_CHECKLIST.md`](./PRE_MIGRATION_CHECKLIST.md) | Operational runbook covering the **`Settings > Migration`** card-transfer workflow and the **PayPal non-auto-migration** grace-period + anti-double-bill flow. |
| [`tests/`](./tests/) | Vitest suite testing signature verification, secret rotation, replay rejection, idempotency, edge-case states (`canceled`, `past_due`, `paused`), DB mapping, and license-key limits/revocation. |

---

## Quick Start

```bash
npm install
npm test
```

### 1. Audit Any Repo in 5 Seconds

```bash
# Scan a target Next.js / Node / Express repository
npm run scan -- /path/to/your-saas-repo

# Or test against the bundled synthetic Lemon Squeezy fixture app
npm run scan:fixture
```

This generates `MIGRATION_AUDIT.md` categorizing every reference to:
- `@lemonsqueezy/lemonsqueezy.js` and `api.lemonsqueezy.com`
- `lemonsqueezy.com/checkout`, `lemonsqueezy.com/buy`, and `lemon.js` overlay embeds
- Webhook endpoints and Lemon Squeezy event names
- `X-Signature` HMAC-SHA256 verification routines
- Customer, subscription, variant, and order ID columns (including Prisma schemas)
- `/v1/licenses/*` activation/validation calls

---

## Canonical Event Mapping

Both adapters verify cryptographic signatures, reject stale replays, enforce idempotency, and normalize incoming webhooks into the **exact Lemon Squeezy event names** your app already handles:

| Lemon Squeezy Event | Polar.sh Source Event(s) | Paddle Billing Source Event(s) |
| --- | --- | --- |
| `subscription_created` | `subscription.created`, `subscription.active` | `subscription.created`, `subscription.activated` |
| `subscription_updated` | `subscription.updated`, `subscription.uncanceled` | `subscription.updated`, `subscription.paused`, `subscription.resumed` |
| `subscription_cancelled` | `subscription.canceled`, `subscription.revoked` | `subscription.canceled` |
| `subscription_payment_failed` | `subscription.past_due`, `order.payment_failed`, `subscription.updated` (`past_due`/`unpaid`) | `subscription.past_due`, `transaction.payment_failed` |
| `order_created` | `order.created`, `order.paid` | `transaction.completed`, `transaction.paid` |

### Drop-In Webhook Example (Next.js App Router)

```ts
import { polar, InMemoryIdempotencyStore } from 'ls-to-polar-paddle-migrator';

// Replace InMemoryIdempotencyStore with a Postgres unique-constraint store in production
const store = new InMemoryIdempotencyStore();

export async function POST(req: Request) {
  const rawBody = await req.text();

  const outcome = await polar.handlePolarWebhook({
    rawBody,
    headers: req.headers,
    secret: process.env.POLAR_WEBHOOK_SECRET!,
    idempotencyStore: store,
    onEvent: async (event) => {
      switch (event.eventType) {
        case 'subscription_created':
          // Same domain logic you wrote for Lemon Squeezy
          break;
        case 'subscription_payment_failed':
          // Trigger dunning banner (handles past_due & unpaid cleanly)
          break;
        case 'subscription_cancelled':
          // Revoke access / license keys when period ends
          break;
      }
    },
  });

  if (outcome.status === 'invalid_signature') {
    return new Response(outcome.reason, { status: 401 });
  }
  return new Response('OK', { status: 200 });
}
```

Switching to **Paddle Billing** is identical: swap `polar.handlePolarWebhook` for `paddle.handlePaddleWebhook` with `PADDLE_WEBHOOK_SECRET`.

---

## Critical Real-World Gotchas Handled Out of the Box

1. **PayPal Subscriptions Cannot Auto-Migrate:** Lemon Squeezy card migration (`Settings > Migration`) transfers card tokens only. `buildMigrationPlan()` automatically quarantines PayPal subscribers into `plan.paypalManualRebill` so they are never silently dropped. See [`PRE_MIGRATION_CHECKLIST.md`](./PRE_MIGRATION_CHECKLIST.md) for the full 14-day grace-period email & anti-double-bill webhook flow.
2. **License-Key Compatibility:** Stripe Managed Payments drops native license keys.
   - On **Polar.sh**: use `PolarLicenseKeyAdapter` (backed by Polar's native Customer Portal License Keys API, returning Lemon Squeezy's exact JSON shape).
   - On **Paddle Billing**: use `PaddleLicenseKeyService` (self-hosted Postgres-backed compatibility layer that imports existing Lemon Squeezy key strings verbatim so desktop/CLI users never re-enter keys).
3. **Dual-Webhook Zero-Downtime Cutover:** Generated SQL and Prisma scripts add `polar_*` / `paddle_*` columns alongside `lemon_squeezy_*` columns and populate an audit table (`billing_migration_map`) with `ON CONFLICT DO NOTHING`.

---

## Project Structure

```text
ls-to-polar-paddle-migrator/
├── PRE_MIGRATION_CHECKLIST.md     # PayPal grace-period flow + Settings > Migration runbook
├── src/
│   ├── types/billing.ts           # Canonical event, checkout, and license-key types
│   ├── scanner/                   # CLI code auditor -> MIGRATION_AUDIT.md
│   └── adapters/
│       ├── shared/                # Idempotency guard + CSV/JSON -> SQL/Prisma ID mapper
│       ├── polar/                 # Checkout, Standard Webhooks, License Keys, DB mapper
│       └── paddle/                # Transactions/Overlay, Paddle-Signature, License Keys, DB mapper
├── fixtures/mock-ls-app/          # Synthetic Next.js + Prisma LS app for scanner verification
├── tests/                         # Full Vitest suite (signatures, idempotency, edge states)
└── outreach/                      # Polite public domain checker + outreach templates
```

---

## License

MIT — use freely in commercial and open-source migrations.

---

<sub>**Need this executed for your SaaS without pulling engineers off roadmap?** I execute fixed-price (**$650–$1,200**) 72-hour zero-downtime Lemon Squeezy → Polar.sh / Paddle Billing migration PRs — including full codebase audit, dual-webhook cutover, sandbox verification tests, DB ID mapping, and PayPal re-billing flow (50% due only after sandbox webhook tests pass). Contact Nathan Myers: [nossontzvim@gmail.com](mailto:nossontzvim@gmail.com) | [https://github.com/NatanMyers](https://github.com/NatanMyers) (or open a [GitHub Issue](https://github.com/NatanMyers/ls-to-polar-paddle-migrator/issues)).</sub>
