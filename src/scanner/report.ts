import { CATEGORY_LABELS, type FindingCategory } from './rules.js';
import type { ScanFinding, ScanSummary } from './scanner.js';

function escapeMarkdownCode(text: string): string {
  return text.replace(/`/g, "'").replace(/\|/g, '\\|');
}

function recommendProvider(summary: ScanSummary): string[] {
  const notes: string[] = [];

  if (summary.usesLicenseKeys) {
    notes.push(
      '- **License Keys Detected:** Stripe Managed Payments drops native license keys. **Polar.sh** supports native License Keys (`/v1/customer-portal/license-keys/*`), making it the lowest-friction drop-in. If you choose **Paddle Billing**, use the included `PaddleLicenseKeyService` compatibility layer in `src/adapters/paddle/license-keys.ts`.'
    );
  } else {
    notes.push(
      '- **No License Keys Detected:** Both **Polar.sh** (developer-first MoR, 4% + 40¢, Standard Webhooks) and **Paddle Billing** (mature MoR, 5% + 50¢, strong B2B invoicing/tax handling) are clean fits.'
    );
  }

  if (summary.usesOverlayCheckout) {
    notes.push(
      '- **Checkout / Overlay Detected:** Replace `lemon.js` / `lemonsqueezy.com/buy` links with server-created checkout sessions (`createPolarCheckoutSession` or `createPaddleCheckoutSession` / `Paddle.Checkout.open`).'
    );
  }

  if (summary.hasWebhookHandler) {
    notes.push(
      '- **Webhook Handler Detected:** Run Lemon Squeezy and your target provider webhook endpoints **in parallel** during the migration cutover window using the idempotent normalizer (`src/adapters/polar` or `src/adapters/paddle`) so active subscribers never lose access.'
    );
  }

  return notes;
}

export function generateAuditMarkdown(summary: ScanSummary): string {
  const lines: string[] = [];

  lines.push('# Lemon Squeezy Migration Audit (`MIGRATION_AUDIT.md`)');
  lines.push('');
  lines.push(`- **Scanned Target:** \`${summary.targetDir}\``);
  lines.push(`- **Generated At:** ${summary.scannedAt}`);
  lines.push(`- **Files Scanned:** ${summary.filesScanned}`);
  lines.push(`- **Affected Files:** ${summary.filesWithFindings}`);
  lines.push(`- **Total References Found:** ${summary.totalFindings}`);
  lines.push(
    `- **Estimated Migration Complexity:** **${summary.estimatedComplexity.toUpperCase()}** (High: ${summary.countsBySeverity.high}, Medium: ${summary.countsBySeverity.medium}, Low: ${summary.countsBySeverity.low})`
  );
  lines.push('');
  lines.push(
    '> **Deadline & PayPal Warning:** Lemon Squeezy closed to new sellers on **Nov 16, 2026** and permanently shuts down on **March 31, 2027**. **PayPal subscriptions cannot auto-migrate** off Lemon Squeezy — see `PRE_MIGRATION_CHECKLIST.md` for the PayPal grace-period re-billing workflow and the `Settings > Migration` card-migration intake process.'
  );
  lines.push('');

  // Category summary table
  lines.push('## Summary by Category');
  lines.push('');
  lines.push('| Category | Matches | Migration Surface |');
  lines.push('| --- | ---: | --- |');

  const categoryOrder: FindingCategory[] = [
    'sdk-import',
    'checkout-url',
    'webhook-endpoint',
    'hmac-verification',
    'customer-subscription-ids',
    'license-key-api',
    'env-config',
  ];

  for (const cat of categoryOrder) {
    lines.push(`| ${CATEGORY_LABELS[cat]} | ${summary.countsByCategory[cat]} | \`${cat}\` |`);
  }
  lines.push('');

  // Provider recommendation
  lines.push('## Architecture & Provider Fit Notes');
  lines.push('');
  for (const note of recommendProvider(summary)) {
    lines.push(note);
  }
  lines.push('');

  if (summary.findings.length === 0) {
    lines.push('## Findings');
    lines.push('');
    lines.push('No Lemon Squeezy references were detected in the scanned files.');
    lines.push('');
    return lines.join('\n');
  }

  // Group findings by file
  const byFile = new Map<string, ScanFinding[]>();
  for (const f of summary.findings) {
    const existing = byFile.get(f.file) ?? [];
    existing.push(f);
    byFile.set(f.file, existing);
  }

  lines.push('## Affected Files Breakdown');
  lines.push('');
  lines.push('| File | Matches | Categories |');
  lines.push('| --- | ---: | --- |');
  for (const [file, fileFindings] of byFile.entries()) {
    const cats = Array.from(new Set(fileFindings.map((f) => f.category))).join(', ');
    lines.push(`| \`${file}\` | ${fileFindings.length} | ${cats} |`);
  }
  lines.push('');

  // Detailed findings by category
  lines.push('## Detailed Findings');
  lines.push('');

  for (const cat of categoryOrder) {
    const catFindings = summary.findings.filter((f) => f.category === cat);
    if (catFindings.length === 0) {
      continue;
    }

    lines.push(`### ${CATEGORY_LABELS[cat]} (${catFindings.length})`);
    lines.push('');
    lines.push('| File & Line | Severity | Rule | Snippet |');
    lines.push('| --- | --- | --- | --- |');
    for (const f of catFindings) {
      lines.push(
        `| \`${f.file}:${f.line}\` | ${f.severity} | \`${f.ruleId}\` | \`${escapeMarkdownCode(f.snippet)}\` |`
      );
    }
    lines.push('');
  }

  // Actionable checklist
  lines.push('## Recommended Cutover Steps');
  lines.push('');
  lines.push('1. Review `PRE_MIGRATION_CHECKLIST.md` and export active Lemon Squeezy subscribers to separate **card** vs **PayPal** subscriptions.');
  lines.push('2. Submit card-migration intake via Lemon Squeezy `Settings > Migration` and map product/variant IDs to Polar.sh or Paddle Billing.');
  lines.push('3. Deploy target webhook adapter (`/src/adapters/polar` or `/src/adapters/paddle`) alongside the existing Lemon Squeezy webhook route using idempotent event keys.');
  lines.push('4. Run the DB ID mapper (`generatePolarDbMigration` or `generatePaddleDbMigration`) in staging, verify sandbox webhook tests, then swap checkout links to the new provider.');
  lines.push('5. Trigger the PayPal grace-period re-billing sequence for non-migratable PayPal subscribers.');
  lines.push('');

  return lines.join('\n');
}
