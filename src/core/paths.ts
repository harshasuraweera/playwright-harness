import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Shared constants with no imports of their own, so any module can use them without an import cycle.
export const HARNESS_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const APP_DIRS = [
  'inputs', 'model', 'model/rules', 'evidence', 'cases', 'specs',
  'tests/e2e', 'tests/api', 'tests/a11y', 'tests/perf', 'tests/compat', 'tests/security', 'tests/visual',
  'tests/pages', 'tests/fixtures', 'tests/helpers', 'tests/steps',
  'data/static', 'data/factories', 'data/seeds', 'data/environments',
  'auth', 'baselines', 'results/history',
];
