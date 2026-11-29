/**
 * Worker bindings are trusted but can be missing in local/dev setups. Fail with
 * a clear message instead of producing a confusing crypto/fetch error later.
 */
export function requireEnvValue(value: string | undefined, name: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Missing environment variable: ${name}`);
  }
  return value;
}

export function optionalEnvValue(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
