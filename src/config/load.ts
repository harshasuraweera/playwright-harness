import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { z } from 'zod';
import { ENVIRONMENT_DEFAULTS, HARNESS_DEFAULTS } from './defaults.ts';
import { CORE_PACKAGE, LEGACY_CORE_PACKAGE } from '../core/paths.ts';
import { type AppConfig, type AppInput, EffectiveAppConfig, type WorkspaceInput } from './schema.ts';

export const WORKSPACE_CONFIG = 'qe.config.ts';
export const APP_CONFIG = 'app.config.ts';

// Config files import the harness package (or its pre-npm name); alias both to this running copy so the workspace
// and CLI never disagree.
const selfIndex = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? '../index.ts' : '../index.js', import.meta.url));
const jiti = createJiti(import.meta.url, { alias: { [CORE_PACKAGE]: selfIndex, [LEGACY_CORE_PACKAGE]: selfIndex }, moduleCache: false });

export class ConfigError extends Error {
  constructor(file: string, detail: string) {
    super(`Invalid configuration in ${file}:\n${detail}`);
  }
}

type Plain = Record<string, unknown>;
const isPlain = (v: unknown): v is Plain => !!v && typeof v === 'object' && !Array.isArray(v);

// Later layers win; arrays are replaced, not concatenated.
export function merge(...layers: unknown[]): Plain {
  const out: Plain = {};
  for (const layer of layers) {
    if (!isPlain(layer)) continue;
    for (const [k, v] of Object.entries(layer)) {
      if (v === undefined) continue;
      out[k] = isPlain(v) && isPlain(out[k]) ? merge(out[k], v) : structuredClone(v);
    }
  }
  return out;
}

export function findWorkspaceRoot(from = process.cwd()): string | undefined {
  let dir = resolve(from);
  for (;;) {
    if (existsSync(join(dir, WORKSPACE_CONFIG))) return dir;
    const parent = resolve(dir, '..');
    if (parent === dir) return undefined;
    dir = parent;
  }
}

async function importConfig<T>(file: string): Promise<T> {
  return (await jiti.import(file, { default: true })) as T;
}

export async function loadWorkspaceConfig(root: string): Promise<WorkspaceInput> {
  return importConfig<WorkspaceInput>(join(root, WORKSPACE_CONFIG));
}

export function listApps(root: string): string[] {
  const appsDir = join(root, 'apps');
  if (!existsSync(appsDir)) return [];
  return readdirSync(appsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(appsDir, d.name, APP_CONFIG)))
    .map((d) => d.name)
    .sort();
}

export interface Overrides {
  env?: string;
  style?: string;
}

// Layers 3 and 4: environment variables, then CLI flags.
function overrideLayer(overrides: Overrides): Plain {
  const style = overrides.style ?? process.env.QEH_STYLE;
  const env = overrides.env ?? process.env.QEH_ENV;
  return { style, defaultEnvironment: env };
}

export function resolveAppConfig(workspace: WorkspaceInput, app: AppInput, overrides: Overrides = {}): AppConfig {
  const environments = Object.fromEntries(
    Object.entries(app.environments ?? {}).map(([k, v]) => [k, merge(ENVIRONMENT_DEFAULTS, v)]),
  );
  const firstEnv = Object.keys(environments)[0];
  const merged = merge(
    HARNESS_DEFAULTS,
    { defaultEnvironment: firstEnv },
    workspace.defaults,
    { ...app, environments },
    overrideLayer(overrides),
  );
  const parsed = EffectiveAppConfig.safeParse(merged);
  if (!parsed.success) throw new ConfigError(`apps/${app.name}/${APP_CONFIG}`, z.prettifyError(parsed.error));
  return parsed.data;
}

export async function loadAppConfig(root: string, appName: string, overrides: Overrides = {}): Promise<AppConfig> {
  const file = join(root, 'apps', appName, APP_CONFIG);
  if (!existsSync(file)) throw new Error(`App "${appName}" not found: ${file} does not exist`);
  const [workspace, app] = await Promise.all([loadWorkspaceConfig(root), importConfig<AppInput>(file)]);
  if (app.name !== appName) {
    throw new ConfigError(`apps/${appName}/${APP_CONFIG}`, `name is "${app.name}" but the folder is "${appName}"`);
  }
  return resolveAppConfig(workspace, app, overrides);
}
