export interface LicenseValidationResult {
  valid: boolean;
  error: string | null;
}

export async function verifyDesktopLicense(
  licenseKey: string,
  instanceId?: string
): Promise<LicenseValidationResult> {
  const res = await fetch('https://api.lemonsqueezy.com/v1/licenses/validate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ license_key: licenseKey, instance_id: instanceId }),
  });
  return (await res.json()) as LicenseValidationResult;
}

export async function activateDesktopLicense(licenseKey: string, instanceName: string) {
  const res = await fetch('https://api.lemonsqueezy.com/v1/licenses/activate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ license_key: licenseKey, instance_name: instanceName }),
  });
  return res.json();
}
