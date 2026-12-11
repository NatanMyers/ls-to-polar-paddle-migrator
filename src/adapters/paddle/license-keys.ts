import crypto from 'node:crypto';
import type {
  LemonSqueezyCompatLicenseResponse,
  LicenseKeyActivateInput,
  LicenseKeyDeactivateInput,
  LicenseKeyValidateInput,
} from '../../types/billing.js';

export interface StoredLicenseInstance {
  id: string;
  name: string;
  createdAt: string;
}

export interface StoredLicenseKey {
  id: string;
  key: string;
  status: 'inactive' | 'active' | 'expired' | 'disabled';
  activationLimit: number;
  customerId: string;
  productId: string;
  subscriptionId: string | null;
  createdAt: string;
  expiresAt: string | null;
  instances: StoredLicenseInstance[];
}

export interface LicenseKeyRepository {
  findByKey(key: string): Promise<StoredLicenseKey | null>;
  findBySubscriptionId(subscriptionId: string): Promise<StoredLicenseKey[]>;
  save(record: StoredLicenseKey): Promise<void>;
}

/**
 * In-memory reference repository for unit tests and local sandboxes.
 * In production, back `LicenseKeyRepository` with Postgres using `PADDLE_LICENSE_KEY_SCHEMA_SQL`.
 */
export class InMemoryLicenseKeyRepository implements LicenseKeyRepository {
  private readonly byKey = new Map<string, StoredLicenseKey>();

  async findByKey(key: string): Promise<StoredLicenseKey | null> {
    const found = this.byKey.get(key);
    return found ? structuredClone(found) : null;
  }

  async findBySubscriptionId(subscriptionId: string): Promise<StoredLicenseKey[]> {
    const matches: StoredLicenseKey[] = [];
    for (const rec of this.byKey.values()) {
      if (rec.subscriptionId === subscriptionId) {
        matches.push(structuredClone(rec));
      }
    }
    return matches;
  }

  async save(record: StoredLicenseKey): Promise<void> {
    this.byKey.set(record.key, structuredClone(record));
  }
}

export interface IssueLicenseKeyInput {
  customerId: string;
  productId: string;
  subscriptionId?: string | null;
  activationLimit?: number;
  expiresAt?: string | null;
  /** Optional legacy Lemon Squeezy key string to preserve existing customer keys seamlessly. */
  existingKey?: string;
}

function generateFormattedLicenseKey(prefix = 'PDL'): string {
  const bytes = crypto.randomBytes(12).toString('hex').toUpperCase();
  return `${prefix}-${bytes.slice(0, 6)}-${bytes.slice(6, 12)}-${bytes.slice(12, 18)}-${bytes.slice(18, 24)}`;
}

/**
 * Self-hosted Lemon Squeezy `/v1/licenses/*` compatibility layer for Paddle Billing
 * (and Stripe Managed Payments, which drop native license keys).
 *
 * Supports importing existing Lemon Squeezy license keys verbatim so end-users
 * never need to re-enter keys in desktop/CLI/plugin apps.
 */
export class PaddleLicenseKeyService {
  constructor(private readonly repo: LicenseKeyRepository) {}

  async issueKey(input: IssueLicenseKeyInput): Promise<StoredLicenseKey> {
    const record: StoredLicenseKey = {
      id: `lic_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`,
      key: input.existingKey ?? generateFormattedLicenseKey(),
      status: 'inactive',
      activationLimit: input.activationLimit ?? 3,
      customerId: input.customerId,
      productId: input.productId,
      subscriptionId: input.subscriptionId ?? null,
      createdAt: new Date().toISOString(),
      expiresAt: input.expiresAt ?? null,
      instances: [],
    };
    await this.repo.save(record);
    return record;
  }

  async activate(input: LicenseKeyActivateInput): Promise<LemonSqueezyCompatLicenseResponse> {
    const rec = await this.repo.findByKey(input.licenseKey);
    if (!rec) {
      return this.errorResponse({ activated: false }, 'License key not found');
    }

    const effectiveStatus = this.computeEffectiveStatus(rec);
    if (effectiveStatus === 'disabled') {
      return this.formatResponse(rec, effectiveStatus, null, { activated: false }, 'License key is disabled');
    }
    if (effectiveStatus === 'expired') {
      return this.formatResponse(rec, effectiveStatus, null, { activated: false }, 'License key has expired');
    }

    if (rec.activationLimit > 0 && rec.instances.length >= rec.activationLimit) {
      return this.formatResponse(
        rec,
        effectiveStatus,
        null,
        { activated: false },
        `Activation limit reached (${rec.activationLimit})`
      );
    }

    const instance: StoredLicenseInstance = {
      id: `inst_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
      name: input.instanceName,
      createdAt: new Date().toISOString(),
    };
    rec.instances.push(instance);
    rec.status = 'active';
    await this.repo.save(rec);

    return this.formatResponse(rec, 'active', instance, { activated: true }, null);
  }

  async validate(input: LicenseKeyValidateInput): Promise<LemonSqueezyCompatLicenseResponse> {
    const rec = await this.repo.findByKey(input.licenseKey);
    if (!rec) {
      return this.errorResponse({ valid: false }, 'License key not found');
    }

    const effectiveStatus = this.computeEffectiveStatus(rec);
    if (effectiveStatus === 'disabled' || effectiveStatus === 'expired') {
      return this.formatResponse(
        rec,
        effectiveStatus,
        null,
        { valid: false },
        effectiveStatus === 'expired' ? 'License key has expired' : 'License key is disabled'
      );
    }

    let matchedInstance: StoredLicenseInstance | null = null;
    if (input.instanceId) {
      matchedInstance = rec.instances.find((inst) => inst.id === input.instanceId) ?? null;
      if (!matchedInstance) {
        return this.formatResponse(
          rec,
          effectiveStatus,
          null,
          { valid: false },
          'Instance ID not found for this license key'
        );
      }
    }

    return this.formatResponse(rec, effectiveStatus, matchedInstance, { valid: true }, null);
  }

  async deactivate(input: LicenseKeyDeactivateInput): Promise<LemonSqueezyCompatLicenseResponse> {
    const rec = await this.repo.findByKey(input.licenseKey);
    if (!rec) {
      return this.errorResponse({ deactivated: false }, 'License key not found');
    }

    const prevCount = rec.instances.length;
    rec.instances = rec.instances.filter((inst) => inst.id !== input.instanceId);
    if (rec.instances.length === prevCount) {
      return this.formatResponse(
        rec,
        this.computeEffectiveStatus(rec),
        null,
        { deactivated: false },
        'Instance ID not found'
      );
    }

    if (rec.instances.length === 0 && rec.status === 'active') {
      rec.status = 'inactive';
    }
    await this.repo.save(rec);

    return this.formatResponse(
      rec,
      this.computeEffectiveStatus(rec),
      null,
      { deactivated: true },
      null
    );
  }

  /**
   * Call from your normalized `subscription_cancelled` webhook handler to revoke license keys.
   */
  async revokeBySubscriptionId(subscriptionId: string): Promise<number> {
    const keys = await this.repo.findBySubscriptionId(subscriptionId);
    for (const rec of keys) {
      rec.status = 'disabled';
      await this.repo.save(rec);
    }
    return keys.length;
  }

  private computeEffectiveStatus(
    rec: StoredLicenseKey
  ): 'inactive' | 'active' | 'expired' | 'disabled' {
    if (rec.status === 'disabled') return 'disabled';
    if (rec.expiresAt && new Date(rec.expiresAt).getTime() <= Date.now()) {
      return 'expired';
    }
    return rec.instances.length > 0 ? 'active' : rec.status;
  }

  private errorResponse(
    flags: { valid?: boolean; activated?: boolean; deactivated?: boolean },
    error: string
  ): LemonSqueezyCompatLicenseResponse {
    return {
      ...flags,
      error,
      license_key: null,
      instance: null,
      meta: {
        provider: 'paddle',
        customer_id: null,
        product_id: null,
        subscription_id: null,
      },
    };
  }

  private formatResponse(
    rec: StoredLicenseKey,
    status: 'inactive' | 'active' | 'expired' | 'disabled',
    instance: StoredLicenseInstance | null,
    flags: { valid?: boolean; activated?: boolean; deactivated?: boolean },
    error: string | null
  ): LemonSqueezyCompatLicenseResponse {
    return {
      ...flags,
      error,
      license_key: {
        id: rec.id,
        status,
        key: rec.key,
        activation_limit: rec.activationLimit,
        activation_usage: rec.instances.length,
        created_at: rec.createdAt,
        expires_at: rec.expiresAt,
      },
      instance: instance
        ? {
            id: instance.id,
            name: instance.name,
            created_at: instance.createdAt,
          }
        : null,
      meta: {
        provider: 'paddle',
        customer_id: rec.customerId,
        product_id: rec.productId,
        subscription_id: rec.subscriptionId,
      },
    };
  }
}

export const PADDLE_LICENSE_KEY_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS license_keys (
  id TEXT PRIMARY KEY,
  key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'inactive',
  activation_limit INTEGER NOT NULL DEFAULT 3,
  paddle_customer_id TEXT NOT NULL,
  paddle_product_id TEXT NOT NULL,
  paddle_subscription_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS license_key_instances (
  id TEXT PRIMARY KEY,
  license_key_id TEXT NOT NULL REFERENCES license_keys(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_license_keys_subscription ON license_keys (paddle_subscription_id);
`.trim();
