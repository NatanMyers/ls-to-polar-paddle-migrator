# Pre-Migration Checklist — Lemon Squeezy → Polar.sh / Paddle Billing

> **CRITICAL SHUTDOWN TIMELINE**
> Lemon Squeezy closed to new sellers on **November 16, 2026**, and permanently shuts down on **March 31, 2027**. Plan your cutover at least **3–4 weeks** before shutdown so card-token transfers and PayPal re-billing windows complete cleanly without churn spikes.

---

## 1. CRITICAL EDGE CASE: PayPal Subscriptions CANNOT Auto-Migrate

> **WARNING — READ BEFORE STARTING MIGRATION**
> Lemon Squeezy's payment-method migration pipeline transfers **card tokens only** (Visa, Mastercard, Amex, etc.). **PayPal billing agreements are tied to Lemon Squeezy's merchant account and CANNOT be transferred** to Polar.sh, Paddle Billing, or Stripe.
>
> If you do not explicitly segment PayPal subscribers before cutover, they will silently churn when Lemon Squeezy shuts down or be mistakenly excluded from your DB mapping script.

### Step 1A: Identify & Export PayPal Subscribers
1. Export all active subscriptions from Lemon Squeezy (CSV or API JSON).
2. Run `parseLemonSqueezyCsv` + `buildMigrationPlan` from `src/adapters/shared/db-mapper.ts`.
3. Every PayPal subscription is automatically quarantined into `plan.paypalManualRebill` (and excluded from the card auto-migration SQL/Prisma updates).
4. Record the count and MRR share of PayPal subscribers so you can schedule their grace-period campaign.

### Step 1B: PayPal Grace-Period Re-Billing & Anti-Double-Bill Webhook Flow

Do **not** ask PayPal users to cancel first (that creates anxiety and involuntary churn). Instead, keep their workspace active during a **14-day grace window**, generate a pre-filled Polar/Paddle checkout link with their `app_user_id` and `ls_subscription_id` in metadata, and **automatically cancel their old Lemon Squeezy PayPal subscription inside your new provider's `subscription_created` webhook** so they are never double-billed.

```
[1] Flag PayPal user in DB:
    billing_migration_status = 'paypal_rebill_required'
    grace_period_ends_at     = current_period_end + 14 days

[2] Send Day -14 / Day -5 / Day +1 (Grace) emails with direct Polar/Paddle checkout URL
    (customData: { user_id, legacy_ls_subscription_id, migration_flow: 'paypal_rebill' })

[3] User completes new Polar/Paddle checkout
    └─> Normalized webhook receives `subscription_created`
        ├─> Save polar_subscription_id / paddle_subscription_id
        ├─> Clear billing_migration_status = 'migrated'
        ├─> Call Lemon Squeezy API: DELETE /v1/subscriptions/{legacy_ls_subscription_id}
        │   (prevents double-billing on next PayPal cycle!)
        └─> Send "All set — billing migrated" confirmation email

[4] If grace_period_ends_at passes without re-billing:
    └─> Downgrade workspace to read-only / free tier (do NOT delete user data)
```

#### Drop-In PayPal Anti-Double-Bill Webhook Snippet

```ts
// Inside your normalized onEvent(event: CanonicalBillingEvent) handler:
if (
  event.eventType === 'subscription_created' &&
  event.customData.migration_flow === 'paypal_rebill' &&
  event.customData.legacy_ls_subscription_id
) {
  // 1. Activate new Polar/Paddle subscription in your DB first (idempotent)
  await activateNewProviderSubscription(event);

  // 2. Immediately cancel legacy Lemon Squeezy PayPal subscription so they aren't double-billed
  await cancelLegacyLemonSqueezySubscription(event.customData.legacy_ls_subscription_id);
}
```

### Step 1C: PayPal Subscriber Re-Billing Email Templates

#### Email 1 — 14 Days Before Next Renewal (Primary Notice)
> **Subject:** Quick 60-second action needed to keep your {{AppName}} subscription active
>
> Hi {{FirstName}},
>
> Our billing provider (Lemon Squeezy) is shutting down, so we are moving billing to **{{Polar / Paddle}}**.
>
> Credit card subscriptions transfer automatically, but because your plan is billed via **PayPal**, PayPal requires you to authorize your subscription on our new billing portal.
>
> - **Your price and plan stay identical** (${{Amount}}/{{Interval}})
> - **No double charges:** as soon as you confirm, we automatically cancel your old Lemon Squeezy PayPal billing agreement
> - **14-day grace period:** your workspace stays 100% uninterrupted while you switch
>
> **[Confirm my subscription on {{Polar / Paddle}} →]({{PreFilledCheckoutUrl}})**
>
> Reply directly to this email if you hit any snag.
> — {{FounderName}}

#### Email 2 — 3 Days Before Renewal (Reminder)
> **Subject:** Reminder: confirm your {{AppName}} billing switch (no double charge)
>
> Hi {{FirstName}},
>
> Quick reminder to move your PayPal-billed {{AppName}} plan over to {{Polar / Paddle}} before {{RenewalDate}}. It takes under a minute, keeps your current pricing locked in, and automatically cancels the old Lemon Squeezy subscription the moment you confirm.
>
> **[Switch billing now →]({{PreFilledCheckoutUrl}})**
>
> — {{FounderName}}

#### Email 3 — Grace Period Active (Post-Expiry Fallback)
> **Subject:** Your {{AppName}} access is in a 14-day grace period
>
> Hi {{FirstName}},
>
> Your old Lemon Squeezy PayPal subscription ended as part of Lemon Squeezy's shutdown. We've kept your {{AppName}} account **fully active until {{GraceEndDate}}** so nothing breaks for you.
>
> To keep your workspace active past {{GraceEndDate}}, reconnect your subscription here:
> **[Reconnect {{AppName}} billing →]({{PreFilledCheckoutUrl}})**
>
> — {{FounderName}}

---

## 2. Lemon Squeezy Card-Migration Intake Workflow (`Settings > Migration`)

Card-backed active subscriptions can be migrated without forcing customers to re-enter payment details by coordinating a token export/import between Lemon Squeezy and your destination MoR.

### Phase 1 — Codebase Audit & Target Setup (Day 1)
- [ ] Run `npx ls-audit ./your-repo` (from [`NatanMyers/ls-to-polar-paddle-migrator`](https://github.com/NatanMyers/ls-to-polar-paddle-migrator)) to generate `MIGRATION_AUDIT.md` and inventory every SDK call, webhook, DB column, and license-key call.
- [ ] Decide destination provider:
  - **Polar.sh**: Best if you want developer-first MoR + native License Keys (`/v1/customer-portal/license-keys/*`).
  - **Paddle Billing**: Best if you want mature B2B invoicing/VAT handling + self-hosted license compatibility via `PaddleLicenseKeyService`.
- [ ] Recreate every active Lemon Squeezy Product / Variant as a Product / Price in Polar or Paddle (matching currency, interval, and grandfathered tiers).
- [ ] Document your exact `variantId -> targetPriceId` map in version control.

### Phase 2 — Lemon Squeezy Intake Request (Day 1–2)
- [ ] In Lemon Squeezy Dashboard, navigate to **`Settings > Migration`**.
- [ ] Submit the official card-token migration intake request specifying your destination provider (Polar.sh / Paddle Billing) and destination account/merchant ID.
- [ ] Coordinate with your destination provider's migrations team (Paddle Migrations / Polar Support) to authorize the PCI-compliant token import and confirm the expected import mapping CSV (`ls_customer_id`, `ls_subscription_id` -> `target_customer_id`, `target_subscription_id`).
- [ ] Freeze new plan/variant structural edits in Lemon Squeezy during the migration window.

### Phase 3 — Dual-Webhook Deployment & Sandbox Verification (Day 2)
- [ ] Add `polar_*` or `paddle_*` columns alongside existing `lemon_squeezy_*` columns (**never drop Lemon Squeezy columns before cutover**).
- [ ] Deploy the new webhook route (`/api/webhooks/polar` or `/api/webhooks/paddle`) **in parallel** with `/api/webhooks/lemonsqueezy`.
- [ ] Back `IdempotencyStore` with a unique DB constraint (`billing_webhook_events.idempotency_key`) so retries from either provider cannot double-provision or double-revoke access.
- [ ] Verify all 5 canonical events (`subscription_created`, `subscription_updated`, `subscription_cancelled`, `subscription_payment_failed`, `order_created`) + `paused`/`past_due` states in sandbox.
- [ ] If your app uses **License Keys**:
  - Import all active Lemon Squeezy license keys into Polar (or your `license_keys` table via `PaddleLicenseKeyService.issueKey({ existingKey })`) so existing users keep their exact key strings.

### Phase 4 — Cutover, DB Mapping & Cleanup (Day 3+)
- [ ] Swap new checkout buttons / pricing page links from `lemon.js` / `lemonsqueezy.com` to Polar / Paddle checkout sessions so all **new** customers land directly on the new provider.
- [ ] Once the card-token import completes, feed the Lemon Squeezy export + provider mapping CSV into `generatePolarDbMigration` or `generatePaddleDbMigration`.
- [ ] Run the generated Prisma script with `DRY_RUN=1` first, review counts, then execute inside a transaction on staging → production.
- [ ] Launch the PayPal re-billing email sequence (Section 1 above) for all rows in `plan.paypalManualRebill`.
- [ ] Keep `/api/webhooks/lemonsqueezy` online in read-only/legacy mode until all remaining PayPal grace periods finish and Lemon Squeezy shuts down on March 31, 2027.

---

## 3. Rollback Plan
- Because new provider columns (`polar_*` / `paddle_*`) and `billing_migration_map` are additive, you can revert checkout links via a single feature flag (`BILLING_PROVIDER=lemonsqueezy`) at any point prior to finalizing card-token transfer.
- Never delete `@lemonsqueezy/lemonsqueezy.js` webhook verification until 100% of active subscriptions show a non-null `polar_subscription_id` or `paddle_subscription_id`.
