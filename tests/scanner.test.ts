import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { generateAuditMarkdown, scanRepository } from '../src/scanner/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.resolve(__dirname, '..', 'fixtures', 'mock-ls-app');

describe('Lemon Squeezy CLI Code Auditor (scanner)', () => {
  it('detects all 7 Lemon Squeezy integration categories in fixtures/mock-ls-app', async () => {
    const summary = await scanRepository(FIXTURE_DIR);

    expect(summary.filesScanned).toBeGreaterThanOrEqual(7);
    expect(summary.filesWithFindings).toBeGreaterThanOrEqual(7);
    expect(summary.totalFindings).toBeGreaterThan(15);

    expect(summary.countsByCategory['sdk-import']).toBeGreaterThanOrEqual(2);
    expect(summary.countsByCategory['checkout-url']).toBeGreaterThanOrEqual(3);
    expect(summary.countsByCategory['webhook-endpoint']).toBeGreaterThanOrEqual(6);
    expect(summary.countsByCategory['hmac-verification']).toBeGreaterThanOrEqual(3);
    expect(summary.countsByCategory['customer-subscription-ids']).toBeGreaterThanOrEqual(5);
    expect(summary.countsByCategory['license-key-api']).toBeGreaterThanOrEqual(2);
    expect(summary.countsByCategory['env-config']).toBeGreaterThanOrEqual(4);

    expect(summary.usesLicenseKeys).toBe(true);
    expect(summary.usesOverlayCheckout).toBe(true);
    expect(summary.hasWebhookHandler).toBe(true);
  });

  it('records accurate relative paths and 1-based line numbers', async () => {
    const summary = await scanRepository(FIXTURE_DIR);

    const licenseFinding = summary.findings.find(
      (f) => f.category === 'license-key-api' && f.file === 'src/lib/licenses.ts'
    );
    expect(licenseFinding).toBeDefined();
    expect(licenseFinding?.line).toBeGreaterThan(0);
    expect(licenseFinding?.snippet).toContain('api.lemonsqueezy.com/v1/licenses/validate');

    const prismaFinding = summary.findings.find(
      (f) => f.category === 'customer-subscription-ids' && f.file === 'prisma/schema.prisma'
    );
    expect(prismaFinding).toBeDefined();
    expect(prismaFinding?.snippet).toContain('lemonSqueezyCustomerId');
  });

  it('generates a complete MIGRATION_AUDIT.md with PayPal warning and license guidance', async () => {
    const summary = await scanRepository(FIXTURE_DIR);
    const md = generateAuditMarkdown(summary);

    expect(md).toContain('# Lemon Squeezy Migration Audit (`MIGRATION_AUDIT.md`)');
    expect(md).toContain('Nov 16, 2026');
    expect(md).toContain('March 31, 2027');
    expect(md).toContain('PayPal subscriptions cannot auto-migrate');
    expect(md).toContain('License Keys Detected');
    expect(md).toContain('src/app/api/webhooks/lemonsqueezy/route.ts');
    expect(md).toContain('src/lib/licenses.ts');
  });
});
