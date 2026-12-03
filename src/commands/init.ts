import { execFileSync, execSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKSPACE_CONFIG } from '../config/load.ts';
import type { PrimitiveResult } from '../core/result.ts';
import { APP_DIRS, HARNESS_ROOT } from '../core/paths.ts';

// Re-exported for existing importers.
export { APP_DIRS, HARNESS_ROOT };
import { LOCK, recordLock } from '../upgrade/upgrade.ts';

const SCAFFOLD = join(HARNESS_ROOT, 'scaffold');
const FALLBACK_PLAYWRIGHT = '1.65.2';
export const DEFAULT_URL = 'https://demo.playwright.dev/todomvc/';

const WORKSPACE_DIRS = ['.claude/agents', '.claude/skills', '.claude/commands', 'templates', 'knowledge', 'ci/github', 'ci/gitlab', 'ci/jenkins', 'reports'];

export interface InitOptions {
  app: string;
  url: string;
  envName: string;
  envClass: 'local' | 'non-prod' | 'production';
  style: 'playwright' | 'gherkin' | 'both';
  playwrightVersion?: string;
  install: boolean;
  force: boolean;
  core?: string; // npm spec for the workspace's @qeh/core dependency
}

// Installed from a tarball (npm run pack:local, then npx --package <tgz>): the workspace depends on the
// same tarball, since @qeh/core is not on the npm registry.
function localTarball(version: string): string | undefined {
  const tgz = join(process.env.QEH_HOME ?? join(homedir(), '.qeh'), `qeh-core-${version}.tgz`);
  return existsSync(tgz) ? `file:${tgz.replace(/\\/g, '/')}` : undefined;
}

function harnessVersion(): string {
  return JSON.parse(readFileSync(join(HARNESS_ROOT, 'package.json'), 'utf8')).version;
}

// Resolve the live Playwright version at install time (section 9), falling back to the last verified one.
export function resolvePlaywrightVersion(): { version: string; warning?: string } {
  try {
    const out = process.platform === 'win32'
      ? execSync('npm view @playwright/test version', { encoding: 'utf8', timeout: 30_000 })
      : execFileSync('npm', ['view', '@playwright/test', 'version'], { encoding: 'utf8', timeout: 30_000 });
    const version = out.trim().split(/\s+/).pop()!;
    if (/^\d+\.\d+\.\d+$/.test(version)) return { version };
  } catch {
    /* offline */
  }
  return { version: FALLBACK_PLAYWRIGHT, warning: `could not reach the npm registry; pinned @playwright/test ${FALLBACK_PLAYWRIGHT}` };
}

// Scaffold paths use a leading "_" for dot-files so they survive npm packing.
function outName(segment: string): string {
  return segment.startsWith('_') ? '.' + segment.slice(1) : segment;
}

function render(text: string, tokens: Record<string, string>): string {
  return text.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => tokens[k] ?? m);
}

function copyTree(src: string, dest: string, tokens: Record<string, string>, written: string[], force: boolean): void {
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const from = join(src, entry.name);
    const to = join(dest, outName(entry.name));
    if (entry.isDirectory()) {
      copyTree(from, to, tokens, written, force);
    } else if (force || !existsSync(to)) {
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, render(readFileSync(from, 'utf8'), tokens));
      written.push(to);
    }
  }
}

function makeDirs(root: string, dirs: string[], written: string[]): void {
  for (const d of dirs) {
    const keep = join(root, d, '.gitkeep');
    if (!existsSync(keep)) {
      mkdirSync(join(root, d), { recursive: true });
      writeFileSync(keep, '');
      written.push(keep);
    }
  }
}

export function scaffoldApp(root: string, opts: Pick<InitOptions, 'app' | 'url' | 'envName' | 'envClass' | 'style' | 'force'>): string[] {
  if (!/^[a-z][a-z0-9-]*$/.test(opts.app)) throw new Error(`app name "${opts.app}" must use lower-case letters, digits and dashes`);
  const appDir = join(root, 'apps', opts.app);
  if (existsSync(join(appDir, 'app.config.ts')) && !opts.force) throw new Error(`app "${opts.app}" already exists`);
  const url = new URL(opts.url);
  const tokens = {
    APP: opts.app,
    APP_UPPER: opts.app.toUpperCase().replace(/-/g, '_'),
    BASE_URL: url.href,
    ENV_NAME: opts.envName,
    ENV_CLASS: opts.envClass,
    MUTABLE: String(opts.envClass === 'local'), // non-prod must opt in to data changes explicitly
    STYLE: opts.style,
  };
  const written: string[] = [];
  copyTree(join(SCAFFOLD, 'app'), appDir, tokens, written, opts.force);
  makeDirs(appDir, APP_DIRS, written);
  if (opts.style !== 'playwright') makeDirs(appDir, ['tests/features'], written);
  return written;
}

// npm and npx are .cmd shims on Windows and need a shell; arguments here are fixed constants.
function run(cmd: string, args: string[], cwd: string): boolean {
  const shell = process.platform === 'win32' && cmd !== 'git';
  const res = shell
    ? spawnSync([cmd, ...args].join(' '), { cwd, stdio: 'inherit', shell: true })
    : spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  return res.status === 0;
}

export function init(dir: string, opts: InitOptions): PrimitiveResult<{ workspace: string; playwright: string }> {
  const root = resolve(dir);
  mkdirSync(root, { recursive: true });
  const warnings: string[] = [];
  const present = readdirSync(root).filter((f) => !['.git', '.gitignore', 'README.md', 'docs'].includes(f));
  if (existsSync(join(root, WORKSPACE_CONFIG)) && !opts.force) {
    return { primitive: 'init', status: 'fail', errors: [`${root} already holds a workspace; use "qeh app add" to add an application`] };
  }
  if (present.length > 0 && !opts.force) {
    return { primitive: 'init', status: 'fail', errors: [`${root} is not empty (${present.slice(0, 5).join(', ')}); pass --force to scaffold anyway`] };
  }

  let pw = opts.playwrightVersion;
  if (!pw) {
    const resolved = resolvePlaywrightVersion();
    pw = resolved.version;
    if (resolved.warning) warnings.push(resolved.warning);
  }
  const version = harnessVersion();
  const fromCheckout = !HARNESS_ROOT.split(/[\\/]/).includes('node_modules');
  const coreSpec = opts.core ?? (fromCheckout ? `file:${relative(root, HARNESS_ROOT).replace(/\\/g, '/') || '.'}` : localTarball(version) ?? version);

  const tokens = { PW_VERSION: pw, QEH_VERSION: version, APP: opts.app };
  const written: string[] = [];
  copyTree(join(SCAFFOLD, 'workspace'), root, tokens, written, opts.force);
  makeDirs(root, WORKSPACE_DIRS, written);

  const pkg = {
    name: `${opts.app}-qe-workspace`,
    private: true,
    type: 'module',
    engines: { node: '>=22' },
    scripts: { qeh: 'qeh', doctor: 'qeh doctor', test: 'qeh run' },
    devDependencies: {
      '@playwright/test': pw,
      '@qeh/core': coreSpec,
      // Always installed so switching style to gherkin is a config change, not a setup step (FR-TD-02).
      'playwright-bdd': '9.2.1',
      // Companion tools for the audit scopes, pinned (NFR-DET-01).
      lighthouse: '13.6.0',
      '@axe-core/playwright': '4.14.1',
      '@types/node': '24.19.4',
      typescript: '6.0.3',
    },
  };
  writeFileSync(join(root, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  written.push(join(root, 'package.json'));
  written.push(...scaffoldApp(root, opts));
  // The lock records the harness version and the generated files' hashes, so "qeh upgrade" can tell edits apart.
  recordLock(root);
  written.push(join(root, LOCK));

  if (opts.install) {
    if (!run('npm', ['install', '--no-audit', '--no-fund'], root)) {
      return { primitive: 'init', status: 'fail', errors: ['npm install failed'], warnings };
    }
    // Locally only the default browser is installed; CI takes browsers from the Playwright image (FR-CI-03).
    if (!run('npx', ['playwright', 'install', 'chromium'], root)) warnings.push('browser download failed; run "npx playwright install chromium"');
  } else {
    warnings.push('dependencies not installed; run "npm install" and "npx playwright install chromium"');
  }
  // A workspace inside an existing repository (a monorepo or a subfolder) must not get a nested repository.
  const inRepo = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: root, encoding: 'utf8' }).stdout?.trim() === 'true';
  if (!inRepo && !existsSync(join(root, '.git'))) {
    if (!run('git', ['init', '--quiet'], root)) warnings.push('git init failed; approvals rely on Git history (NFR-OBS-02)');
  }

  return {
    primitive: 'init',
    status: warnings.length ? 'warn' : 'ok',
    data: { workspace: root, playwright: pw },
    artifacts: written.map((f) => relative(root, f)),
    warnings,
  };
}
