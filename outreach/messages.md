# Outreach Templates — Lemon Squeezy → Polar.sh / Paddle Billing Migration

> **Core Positioning:** Lead with genuine developer value (the free MIT open-source auditor + adapter repo), flag the real PayPal non-auto-migration trap before the **March 31, 2027** shutdown, and offer a low-risk fixed-price PR (**$650**, **50% due only after sandbox webhook tests pass**).
>
> Replace `{{FirstName}}`, `{{ProductName}}`, and `{{ObservedSignal}}` (e.g., "`lemon.js` on your pricing page") before sending.

---

## 1. X (Twitter) DM Template

Hey {{FirstName}} — noticed {{ProductName}} is still loading {{ObservedSignal}} ahead of the March 31, 2027 Lemon Squeezy shutdown.

I open-sourced a TypeScript migration kit (MIT) that audits LS SDK/webhook/license-key touchpoints and ships drop-in Polar.sh + Paddle Billing webhook adapters + a PayPal grace-period checklist (since LS PayPal subs can't auto-migrate):
https://github.com/nossontzvi/ls-to-polar-paddle-migrator

Totally free to use in-house. If you'd rather not pull dev time off roadmap, I also execute fixed-price **$650 72-hour migration PRs** — **50% due only after sandbox webhook tests pass**, remainder on merge.

Either way, hope the auditor saves your team a couple days.

---

## 2. IndieHackers DM / Comment-to-DM Template

Hey {{FirstName}},

Saw {{ProductName}} is running on Lemon Squeezy (`{{ObservedSignal}}`). With LS closed to new sellers (Nov 16) and shutting down March 31, 2027, I built an open-source TS migration kit for indie SaaS founders moving to Polar.sh or Paddle Billing:
https://github.com/nossontzvi/ls-to-polar-paddle-migrator

It includes:
- A CLI scanner that outputs a line-by-line `MIGRATION_AUDIT.md`
- Drop-in cryptographic webhook verification + idempotent event normalizers (`subscription_created`, `past_due`, `paused`, `cancelled`, etc.)
- A CSV/JSON -> SQL/Prisma ID mapper that quarantines **PayPal subscribers** (since PayPal can't auto-migrate off LS)

Free to clone and run yourself. If you want it knocked out cleanly without touching your sprint, I do a **$650 fixed-price 72-hour PR** with **50% due only after sandbox webhook tests pass**. Happy to share a sample audit report if useful.

---

## 3. Direct Email Template

**Subject:** Quick heads-up on {{ProductName}}'s Lemon Squeezy migration (+ free TS audit kit)

Hi {{FirstName}},

I noticed {{ProductName}}'s public pricing page still points to {{ObservedSignal}}. With Lemon Squeezy closed to new sellers and shutting down on **March 31, 2027**, I put together a clean, MIT-licensed TypeScript toolkit to make moving to **Polar.sh** or **Paddle Billing** boring:

**Repo:** https://github.com/nossontzvi/ls-to-polar-paddle-migrator

In ~5 seconds, `ls-audit` generates a `MIGRATION_AUDIT.md` of every SDK call, webhook handler, HMAC check, DB ID column, and license-key call in your repo. It also includes drop-in Polar/Paddle adapters, a license-key compatibility layer, and a runbook for the biggest gotcha most teams miss: **PayPal subscriptions cannot auto-migrate off Lemon Squeezy** and need a grace-period re-billing + anti-double-bill webhook flow.

Feel free to use the repo directly with zero strings attached. If you'd prefer to hand it off, I execute **fixed-price ($650) 72-hour migration PRs** — **50% due only after sandbox webhook tests pass** in your repo, and 50% on final PR delivery.

Would a quick 5-minute audit of your checkout/webhook setup be helpful?

Best,  
Nathan Myers  
nossontzvim@gmail.com | https://x.com/MyersTzvi | https://github.com/nossontzvi/ls-to-polar-paddle-migrator
