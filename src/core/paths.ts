import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Shared constants with no imports of their own, so any module can use them without an import cycle.
export const HARNESS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const harnessPackage = JSON.parse(readFileSync(join(HARNESS_ROOT, 'package.json'), 'utf8')) as { name: string; version: string };
// The npm package workspaces depend on and import from (config, steps, api and data runtimes).
export const CORE_PACKAGE = harnessPackage.name;
// The name before the harness was published to npm; "qeh upgrade" migrates workspaces off it.
export const LEGACY_CORE_PACKAGE = '@qeh/core';

// "npm run pack:local" writes ~/.qeh/<package>-<version>.tgz (npm pack naming: no "@", "/" becomes "-").
export function localTarball(version = harnessPackage.version): string | undefined {
  const tgz = join(process.env.QEH_HOME ?? join(homedir(), '.qeh'), `${CORE_PACKAGE.replace(/^@/, '').replace('/', '-')}-${version}.tgz`);
  return existsSync(tgz) ? `file:${tgz.replace(/\\/g, '/')}` : undefined;
}

// The dependency spec a workspace at `root` should use for the running harness: a source checkout by path, a
// packed tarball in ~/.qeh, or the published version from the npm registry.
export function defaultCoreSpec(root: string): string {
  if (!HARNESS_ROOT.split(/[\\/]/).includes('node_modules')) return `file:${relative(root, HARNESS_ROOT).replace(/\\/g, '/') || '.'}`;
  return localTarball() ?? harnessPackage.version;
}

export const APP_DIRS = [
  'inputs', 'model', 'model/rules', 'evidence', 'cases', 'specs',
  'tests/e2e', 'tests/api', 'tests/a11y', 'tests/perf', 'tests/compat', 'tests/security', 'tests/visual',
  'tests/pages', 'tests/fixtures', 'tests/helpers', 'tests/steps',
  'data/static', 'data/factories', 'data/seeds', 'data/environments',
  'auth', 'baselines', 'results/history',
];
