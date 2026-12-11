import type {
  FetchLike,
  LemonSqueezyCompatLicenseResponse,
  LicenseKeyActivateInput,
  LicenseKeyDeactivateInput,
  LicenseKeyValidateInput,
} from '../../types/billing.js';

export interface PolarLicenseAdapterConfig {
  organizationId: string;
  sandbox?: boolean;
  fetchImpl?: FetchLike;
}

interface PolarLicenseKeyObject {
  id: string;
  status: 'granted' | 'revoked' | 'disabled';
  key: string;
  limit_activations: number | null;
  usage: number;
  customer_id: string | null;
  benefit_id?: string | null;
  created_at: string;
  expires_at: string | null;
  activation?: {
    id: string;
    label: string;
    created_at: string;
  } | null;
}

const POLAR_API_BASE = 'https://api.polar.sh/v1';
const POLAR_SANDBOX_API_BASE = 'https://sandbox-api.polar.sh/v1';

function mapPolarLicenseStatus(
  status: PolarLicenseKeyObject['status'],
  expiresAt: string | null
): 'inactive' | 'active' | 'expired' | 'disabled' {
  if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
    return 'expired';
  }
  if (status === 'granted') return 'active';
  if (status === 'revoked' || status === 'disabled') return 'disabled';
  return 'inactive';
}

function toCompatResponse(
  data: PolarLicenseKeyObject,
  flags: { valid?: boolean; activated?: boolean; deactivated?: boolean }
): LemonSqueezyCompatLicenseResponse {
  const mappedStatus = mapPolarLicenseStatus(data.status, data.expires_at);
  return {
    ...flags,
    error: mappedStatus === 'disabled' ? 'License key is disabled or revoked' : null,
    license_key: {
      id: data.id,
      status: mappedStatus,
      key: data.key,
      activation_limit: data.limit_activations ?? 0,
      activation_usage: data.usage,
      created_at: data.created_at,
      expires_at: data.expires_at,
    },
    instance: data.activation
      ? {
          id: data.activation.id,
          name: data.activation.label,
          created_at: data.activation.created_at,
        }
      : null,
    meta: {
      provider: 'polar',
      customer_id: data.customer_id,
      product_id: data.benefit_id ?? null,
    },
  };
}

/**
 * Drop-in Lemon Squeezy `/v1/licenses/*` compatibility adapter backed by Polar.sh's
 * native Customer Portal License Keys API (no API secret required for public validation).
 */
export class PolarLicenseKeyAdapter {
  private readonly baseUrl: string;
  private readonly organizationId: string;
  private readonly fetchFn: FetchLike;

  constructor(config: PolarLicenseAdapterConfig) {
    if (!config.organizationId) {
      throw new Error('Polar organizationId is required for license key operations');
    }
    this.organizationId = config.organizationId;
    this.baseUrl = config.sandbox ? POLAR_SANDBOX_API_BASE : POLAR_API_BASE;
    this.fetchFn = config.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  }

  async validate(input: LicenseKeyValidateInput): Promise<LemonSqueezyCompatLicenseResponse> {
    const res = await this.fetchFn(`${this.baseUrl}/customer-portal/license-keys/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        key: input.licenseKey,
        organization_id: this.organizationId,
        activation_id: input.instanceId,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        valid: false,
        error: errText || `Polar license validation failed (${res.status})`,
        license_key: null,
        instance: null,
        meta: { provider: 'polar', customer_id: null, product_id: null },
      };
    }

    const data = (await res.json()) as PolarLicenseKeyObject;
    const isActive = mapPolarLicenseStatus(data.status, data.expires_at) === 'active';
    return toCompatResponse(data, { valid: isActive });
  }

  async activate(input: LicenseKeyActivateInput): Promise<LemonSqueezyCompatLicenseResponse> {
    const res = await this.fetchFn(`${this.baseUrl}/customer-portal/license-keys/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        key: input.licenseKey,
        organization_id: this.organizationId,
        label: input.instanceName,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        activated: false,
        error: errText || `Polar license activation failed (${res.status})`,
        license_key: null,
        instance: null,
        meta: { provider: 'polar', customer_id: null, product_id: null },
      };
    }

    const data = (await res.json()) as {
      id: string;
      label: string;
      created_at: string;
      license_key: PolarLicenseKeyObject;
    };

    return toCompatResponse(
      {
        ...data.license_key,
        activation: {
          id: data.id,
          label: data.label,
          created_at: data.created_at,
        },
      },
      { activated: true }
    );
  }

  async deactivate(input: LicenseKeyDeactivateInput): Promise<LemonSqueezyCompatLicenseResponse> {
    const res = await this.fetchFn(`${this.baseUrl}/customer-portal/license-keys/deactivate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        key: input.licenseKey,
        organization_id: this.organizationId,
        activation_id: input.instanceId,
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      return {
        deactivated: false,
        error: errText || `Polar license deactivation failed (${res.status})`,
        license_key: null,
        instance: null,
        meta: { provider: 'polar', customer_id: null, product_id: null },
      };
    }

    return {
      deactivated: true,
      error: null,
      license_key: null,
      instance: null,
      meta: { provider: 'polar', customer_id: null, product_id: null },
    };
  }
}
