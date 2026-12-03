import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { registerSecret } from './redact.ts';

// Secrets appear in config only as references (FR-CFG-04). v1 resolves env: references;
// other providers are reserved so configs can name them without a schema change.
export const SECRET_REF = /^(env|vault|aws-sm|azure-kv|gcp-sm):[A-Za-z0-9_./-]+$/;

export function loadDotEnv(workspace: string): void {
  const file = join(workspace, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
}

export function resolveSecret(ref: string): string | undefined {
  const [kind, name] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
  if (kind !== 'env') throw new Error(`Secret provider "${kind}" is not supported yet; use env:NAME`);
  const value = process.env[name];
  registerSecret(value);
  return value;
}

export function collectSecretRefs(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string' && SECRET_REF.test(value)) out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectSecretRefs(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => collectSecretRefs(v, out));
  return out;
}
