import type { BillingProvider } from '../../types/billing.js';

export type LemonSqueezyPaymentMethod =
  | 'card'
  | 'paypal'
  | 'apple_pay'
  | 'google_pay'
  | 'unknown';

export interface LemonSqueezyExportRecord {
  lsCustomerId: string;
  lsSubscriptionId: string;
  lsVariantId: string;
  email: string;
  status: string;
  paymentMethod: LemonSqueezyPaymentMethod;
  renewsAt?: string | null;
  endsAt?: string | null;
  appUserId?: string | null;
}

export interface TargetIdMappingRecord {
  lsCustomerId: string;
  lsSubscriptionId: string;
  targetCustomerId: string;
  targetSubscriptionId: string;
  targetPriceId?: string;
}

export interface MigratedSubscriptionRow {
  email: string;
  appUserId: string | null;
  lsCustomerId: string;
  lsSubscriptionId: string;
  lsVariantId: string;
  targetCustomerId: string;
  targetSubscriptionId: string;
  targetPriceId: string;
  status: string;
}

export interface PayPalRebillRecord {
  email: string;
  appUserId: string | null;
  lsCustomerId: string;
  lsSubscriptionId: string;
  lsVariantId: string;
  targetPriceId: string | null;
  renewsAt: string | null;
  reason: 'paypal_cannot_auto_migrate';
}

export interface MigrationPlan {
  provider: BillingProvider;
  generatedAt: string;
  totals: {
    inputRecords: number;
    autoMigratable: number;
    paypalManualRebill: number;
    unmappedMissingTargetIds: number;
  };
  migratable: MigratedSubscriptionRow[];
  paypalManualRebill: PayPalRebillRecord[];
  unmapped: LemonSqueezyExportRecord[];
}

export interface SqlGenerationOptions {
  usersTable?: string;
  subscriptionsTable?: string;
  lsCustomerIdColumn?: string;
  lsSubscriptionIdColumn?: string;
  targetCustomerIdColumn?: string;
  targetSubscriptionIdColumn?: string;
  targetPriceIdColumn?: string;
}

function normalizePaymentMethod(raw: string | undefined): LemonSqueezyPaymentMethod {
  const val = (raw ?? '').trim().toLowerCase();
  if (val.includes('paypal')) return 'paypal';
  if (val.includes('apple')) return 'apple_pay';
  if (val.includes('google')) return 'google_pay';
  if (val === 'card' || val.includes('visa') || val.includes('master') || val.includes('amex') || val.includes('stripe')) {
    return 'card';
  }
  return 'unknown';
}

/**
 * RFC-4180 compliant minimal CSV parser (supports quoted fields and escaped double quotes).
 */
export function parseCsvRows(csvText: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const char = csvText[i] ?? '';
    const next = csvText[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        currentField += '"';
        i += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        currentField += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (char === '\r' && next === '\n') {
      currentRow.push(currentField.trim());
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      i += 1;
    } else if (char === '\n' || char === '\r') {
      currentRow.push(currentField.trim());
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += char;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    rows.push(currentRow);
  }

  const nonEmptyRows = rows.filter((r) => r.some((cell) => cell.length > 0));
  if (nonEmptyRows.length < 2) {
    return [];
  }

  const headers = (nonEmptyRows[0] ?? []).map((h) => h.trim().toLowerCase());
  const records: Array<Record<string, string>> = [];

  for (let r = 1; r < nonEmptyRows.length; r += 1) {
    const row = nonEmptyRows[r] ?? [];
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c += 1) {
      const header = headers[c];
      if (header) {
        obj[header] = row[c] ?? '';
      }
    }
    records.push(obj);
  }

  return records;
}

export function parseLemonSqueezyCsv(csvText: string): LemonSqueezyExportRecord[] {
  const rows = parseCsvRows(csvText);
  return rows.map((row) => ({
    lsCustomerId:
      row['customer_id'] ?? row['ls_customer_id'] ?? row['lemon_squeezy_customer_id'] ?? '',
    lsSubscriptionId:
      row['subscription_id'] ??
      row['id'] ??
      row['ls_subscription_id'] ??
      row['lemon_squeezy_subscription_id'] ??
      '',
    lsVariantId: row['variant_id'] ?? row['ls_variant_id'] ?? '',
    email: row['user_email'] ?? row['email'] ?? row['customer_email'] ?? '',
    status: row['status'] ?? 'active',
    paymentMethod: normalizePaymentMethod(
      row['payment_method'] ?? row['card_brand'] ?? row['payment_processor']
    ),
    renewsAt: row['renews_at'] || null,
    endsAt: row['ends_at'] || null,
    appUserId: row['app_user_id'] ?? row['user_id'] ?? null,
  }));
}

export function parseLemonSqueezyJson(jsonText: string): LemonSqueezyExportRecord[] {
  const parsed = JSON.parse(jsonText) as unknown;
  const items = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { data?: unknown }).data)
      ? (parsed as { data: unknown[] }).data
      : [];

  return items.map((item) => {
    const obj = item as Record<string, unknown>;
    const attrs = (obj['attributes'] as Record<string, unknown> | undefined) ?? obj;
    return {
      lsCustomerId: String(
        attrs['customer_id'] ?? attrs['lsCustomerId'] ?? obj['lsCustomerId'] ?? ''
      ),
      lsSubscriptionId: String(
        obj['id'] ?? attrs['subscription_id'] ?? attrs['lsSubscriptionId'] ?? ''
      ),
      lsVariantId: String(attrs['variant_id'] ?? attrs['lsVariantId'] ?? ''),
      email: String(attrs['user_email'] ?? attrs['email'] ?? ''),
      status: String(attrs['status'] ?? 'active'),
      paymentMethod: normalizePaymentMethod(
        String(attrs['payment_method'] ?? attrs['card_brand'] ?? attrs['paymentMethod'] ?? '')
      ),
      renewsAt: attrs['renews_at'] ? String(attrs['renews_at']) : null,
      endsAt: attrs['ends_at'] ? String(attrs['ends_at']) : null,
      appUserId: attrs['app_user_id']
        ? String(attrs['app_user_id'])
        : attrs['appUserId']
          ? String(attrs['appUserId'])
          : null,
    };
  });
}

export function buildMigrationPlan(params: {
  provider: BillingProvider;
  lsRecords: LemonSqueezyExportRecord[];
  targetMappings: TargetIdMappingRecord[];
  variantToTargetPriceMap: Record<string, string>;
}): MigrationPlan {
  const targetBySubId = new Map<string, TargetIdMappingRecord>();
  for (const mapping of params.targetMappings) {
    targetBySubId.set(mapping.lsSubscriptionId, mapping);
  }

  const migratable: MigratedSubscriptionRow[] = [];
  const paypalManualRebill: PayPalRebillRecord[] = [];
  const unmapped: LemonSqueezyExportRecord[] = [];

  for (const rec of params.lsRecords) {
    const mappedPrice = params.variantToTargetPriceMap[rec.lsVariantId] ?? null;

    // Critical real-world edge case: PayPal subscriptions cannot auto-migrate off Lemon Squeezy.
    if (rec.paymentMethod === 'paypal') {
      paypalManualRebill.push({
        email: rec.email,
        appUserId: rec.appUserId ?? null,
        lsCustomerId: rec.lsCustomerId,
        lsSubscriptionId: rec.lsSubscriptionId,
        lsVariantId: rec.lsVariantId,
        targetPriceId: mappedPrice,
        renewsAt: rec.renewsAt ?? null,
        reason: 'paypal_cannot_auto_migrate',
      });
      continue;
    }

    const target = targetBySubId.get(rec.lsSubscriptionId);
    const resolvedPriceId = target?.targetPriceId ?? mappedPrice;

    if (!target || !resolvedPriceId) {
      unmapped.push(rec);
      continue;
    }

    migratable.push({
      email: rec.email,
      appUserId: rec.appUserId ?? null,
      lsCustomerId: rec.lsCustomerId,
      lsSubscriptionId: rec.lsSubscriptionId,
      lsVariantId: rec.lsVariantId,
      targetCustomerId: target.targetCustomerId,
      targetSubscriptionId: target.targetSubscriptionId,
      targetPriceId: resolvedPriceId,
      status: rec.status,
    });
  }

  return {
    provider: params.provider,
    generatedAt: new Date().toISOString(),
    totals: {
      inputRecords: params.lsRecords.length,
      autoMigratable: migratable.length,
      paypalManualRebill: paypalManualRebill.length,
      unmappedMissingTargetIds: unmapped.length,
    },
    migratable,
    paypalManualRebill,
    unmapped,
  };
}

function escapeSqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function validateSqlIdentifier(identifier: string): string {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(identifier)) {
    throw new Error(`Invalid SQL identifier: "${identifier}"`);
  }
  return identifier;
}

export function generateSqlMigration(
  plan: MigrationPlan,
  options: SqlGenerationOptions = {}
): string {
  const prefix = plan.provider;
  const usersTable = validateSqlIdentifier(options.usersTable ?? 'users');
  const subscriptionsTable = validateSqlIdentifier(options.subscriptionsTable ?? 'subscriptions');
  const lsCustomerCol = validateSqlIdentifier(
    options.lsCustomerIdColumn ?? 'lemon_squeezy_customer_id'
  );
  const lsSubCol = validateSqlIdentifier(
    options.lsSubscriptionIdColumn ?? 'lemon_squeezy_subscription_id'
  );
  const targetCustomerCol = validateSqlIdentifier(
    options.targetCustomerIdColumn ?? `${prefix}_customer_id`
  );
  const targetSubCol = validateSqlIdentifier(
    options.targetSubscriptionIdColumn ?? `${prefix}_subscription_id`
  );
  const targetPriceCol = validateSqlIdentifier(
    options.targetPriceIdColumn ?? `${prefix}_price_id`
  );

  const lines: string[] = [
    `-- Lemon Squeezy -> ${plan.provider.toUpperCase()} Database ID Migration`,
    `-- Generated at: ${plan.generatedAt}`,
    `-- Auto-migratable rows: ${plan.totals.autoMigratable}`,
    `-- PayPal manual re-bill rows (EXCLUDED from auto-migration): ${plan.totals.paypalManualRebill}`,
    `-- Unmapped rows: ${plan.totals.unmappedMissingTargetIds}`,
    '',
    'BEGIN;',
    '',
    `-- 1. Add ${plan.provider} columns alongside Lemon Squeezy columns (zero-downtime dual-write ready)`,
    `ALTER TABLE ${usersTable} ADD COLUMN IF NOT EXISTS ${targetCustomerCol} TEXT UNIQUE;`,
    `ALTER TABLE ${subscriptionsTable} ADD COLUMN IF NOT EXISTS ${targetSubCol} TEXT UNIQUE;`,
    `ALTER TABLE ${subscriptionsTable} ADD COLUMN IF NOT EXISTS ${targetPriceCol} TEXT;`,
    '',
    '-- 2. Audit mapping table for rollback & dual-webhook correlation',
    `CREATE TABLE IF NOT EXISTS billing_migration_map (`,
    `  ls_subscription_id TEXT PRIMARY KEY,`,
    `  ls_customer_id TEXT NOT NULL,`,
    `  provider TEXT NOT NULL,`,
    `  target_customer_id TEXT NOT NULL,`,
    `  target_subscription_id TEXT NOT NULL,`,
    `  target_price_id TEXT NOT NULL,`,
    `  migrated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
    `);`,
    '',
  ];

  for (const row of plan.migratable) {
    lines.push(
      `INSERT INTO billing_migration_map (ls_subscription_id, ls_customer_id, provider, target_customer_id, target_subscription_id, target_price_id) VALUES (${escapeSqlLiteral(row.lsSubscriptionId)}, ${escapeSqlLiteral(row.lsCustomerId)}, ${escapeSqlLiteral(plan.provider)}, ${escapeSqlLiteral(row.targetCustomerId)}, ${escapeSqlLiteral(row.targetSubscriptionId)}, ${escapeSqlLiteral(row.targetPriceId)}) ON CONFLICT (ls_subscription_id) DO NOTHING;`
    );
    lines.push(
      `UPDATE ${usersTable} SET ${targetCustomerCol} = ${escapeSqlLiteral(row.targetCustomerId)} WHERE ${lsCustomerCol} = ${escapeSqlLiteral(row.lsCustomerId)} AND ${targetCustomerCol} IS NULL;`
    );
    lines.push(
      `UPDATE ${subscriptionsTable} SET ${targetSubCol} = ${escapeSqlLiteral(row.targetSubscriptionId)}, ${targetPriceCol} = ${escapeSqlLiteral(row.targetPriceId)} WHERE ${lsSubCol} = ${escapeSqlLiteral(row.lsSubscriptionId)} AND ${targetSubCol} IS NULL;`
    );
  }

  lines.push('');
  lines.push('COMMIT;');
  return lines.join('\n');
}

export function generatePrismaMigrationScript(plan: MigrationPlan): string {
  const customerField = plan.provider === 'polar' ? 'polarCustomerId' : 'paddleCustomerId';
  const subField = plan.provider === 'polar' ? 'polarSubscriptionId' : 'paddleSubscriptionId';
  const priceField = plan.provider === 'polar' ? 'polarPriceId' : 'paddlePriceId';

  const serializedRows = JSON.stringify(plan.migratable, null, 2);

  return `/**
 * Auto-generated Prisma migration script: Lemon Squeezy -> ${plan.provider}
 * PayPal rows excluded for manual re-billing: ${plan.totals.paypalManualRebill}
 * Run with: DRY_RUN=1 npx tsx scripts/migrate-billing-ids.ts
 */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const DRY_RUN = process.env.DRY_RUN === '1';

const MIGRATION_ROWS = ${serializedRows} as const;

async function main() {
  console.log(\`Migrating \${MIGRATION_ROWS.length} records to ${plan.provider} (dryRun=\${DRY_RUN})\`);

  for (const row of MIGRATION_ROWS) {
    if (DRY_RUN) {
      console.log('[DRY_RUN] Would map', row.lsSubscriptionId, '->', row.targetSubscriptionId);
      continue;
    }

    await prisma.$transaction([
      prisma.user.updateMany({
        where: { lemonSqueezyCustomerId: row.lsCustomerId, ${customerField}: null },
        data: { ${customerField}: row.targetCustomerId },
      }),
      prisma.subscription.updateMany({
        where: { lemonSqueezySubscriptionId: row.lsSubscriptionId, ${subField}: null },
        data: {
          ${subField}: row.targetSubscriptionId,
          ${priceField}: row.targetPriceId,
        },
      }),
    ]);
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
`;
}
