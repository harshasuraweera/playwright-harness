import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { buildAgents } from '../agents/build.ts';
import { APP_DIRS, CORE_PACKAGE, defaultCoreSpec, HARNESS_ROOT, LEGACY_CORE_PACKAGE } from '../core/paths.ts';
import { listApps } from '../config/load.ts';
import { json, readJson, sha256, writeIfChanged } from '../core/fsutil.ts';
import type { Check, PrimitiveResult } from '../core/result.ts';
import { isPristine, rehash } from '../render/render.ts';

// "qeh upgrade" (NFR-MNT-01, FR-CFG-07): moves a workspace to the installed harness version. Harness-owned files
// nobody edited are replaced; edited ones get a proposal in .qeh/upgrade/; settings are merged, never pruned.
// User overrides in templates/ and .claude/agent-overlays/ are never touched.

export const LOCK = 'qeh.lock.json';

export interface Lock { harness: string; configSchema: number; files: Record<string, string> }

export const harnessVersion = () => JSON.parse(readFileSync(join(HARNESS_ROOT, 'package.json'), 'utf8')).version as string;

// Scaffold files the harness owns and may replace when unedited (workspace-relative path -> scaffold source).
export function managedFiles(root: string): Record<string, string> {
  const out: Record<string, string> = { 'tsconfig.json': join(HARNESS_ROOT, 'scaffold', 'workspace', 'tsconfig.json') };
  for (const app of listApps(root)) out[`apps/${app}/playwright.config.ts`] = join(HARNESS_ROOT, 'scaffold', 'app', 'playwright.config.ts');
  return out;
}

// Only files whose content is exactly what the harness generates are recorded; an edited or older file keeps its
// previous entry (or none), so a later upgrade never mistakes someone's edits for generated content.
export function recordLock(root: string): void {
  const previous = readJson<Lock>(join(root, LOCK))?.files ?? {};
  const files: Record<string, string> = {};
  for (const [rel, src] of Object.entries(managedFiles(root))) {
    if (!existsSync(join(root, rel))) continue;
    const current = readFileSync(join(root, rel), 'utf8').replace(/\r\n/g, '\n');
    if (current === readFileSync(src, 'utf8')) files[rel] = sha256(current);
    else if (previous[rel]) files[rel] = previous[rel]!;
  }
  writeIfChanged(join(root, LOCK), json({ harness: harnessVersion(), configSchema: 1, files } satisfies Lock));
}

const GITIGNORE = ['node_modules/', '.env', '.env.local', 'auth/', '**/results/*', '!**/results/history/', 'test-results/', 'playwright-report/', 'knowledge/.state.json', '.features-gen/', '.qeh/'];
const DEV_DEPS: Record<string, string> = { 'playwright-bdd': '9.2.1', lighthouse: '13.6.0', '@axe-core/playwright': '4.14.1' };

type Json = Record<string, any>;

// Folders the package rename never touches: dependencies, run output, sessions and files the harness regenerates.
const RENAME_SKIP = new Set(['node_modules', '.git', 'results', 'test-results', 'playwright-report', '.features-gen', 'auth', 'knowledge', 'reports', '.qeh']);
const REBUILT = new Set(['.claude/agents', '.claude/skills', '.claude/commands']);
const RENAME_EXT = /\.(ts|mts|cts|js|mjs|cjs|json|md|feature|tpl|ya?ml)$/;

function filesNaming(root: string, needle: string, dir = root, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!RENAME_SKIP.has(e.name) && !REBUILT.has(relative(root, p).replace(/\\/g, '/'))) filesNaming(root, needle, p, out); continue; }
    if (!RENAME_EXT.test(e.name) || e.name === LOCK || e.name === 'package.json' || e.name.endsWith('-lock.json')) continue;
    if (readFileSync(p, 'utf8').includes(needle)) out.push(p);
  }
  return out;
}

// The harness was "@qeh/core" before it was published to npm. Moves the dependency to the new name and rewrites
// imports, hook and MCP paths and docs; generated files keep a valid hash so they still count as untouched.
function renameCorePackage(root: string, dryRun: boolean, did: (id: string, message: string) => void, checks: Check[]): void {
  if (LEGACY_CORE_PACKAGE === CORE_PACKAGE) return;
  const pkgFile = join(root, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  const field = (['devDependencies', 'dependencies'] as const).find((f) => pkg[f]?.[LEGACY_CORE_PACKAGE] !== undefined);
  if (field) {
    const legacy: string = pkg[field][LEGACY_CORE_PACKAGE];
    // A path to a source checkout follows the checkout; an old tarball or registry version moves to this harness.
    const spec = pkg.devDependencies?.[CORE_PACKAGE] ?? pkg.dependencies?.[CORE_PACKAGE] ?? (/^file:/.test(legacy) && !/\.tgz$/.test(legacy) ? legacy : defaultCoreSpec(root));
    if (!dryRun) {
      delete pkg[field][LEGACY_CORE_PACKAGE];
      pkg[field] = Object.fromEntries(Object.entries({ ...pkg[field], [CORE_PACKAGE]: spec }).sort(([a], [b]) => a.localeCompare(b)));
      writeFileSync(pkgFile, json(pkg));
    }
    checks.push({ id: 'package-rename', status: 'warn', message: `${dryRun ? 'would replace' : 'replaced'} ${LEGACY_CORE_PACKAGE} with ${CORE_PACKAGE}@${spec} in package.json; run "npm install"` });
  }
  const files = filesNaming(root, LEGACY_CORE_PACKAGE);
  for (const f of files) {
    if (dryRun) continue;
    const raw = readFileSync(f, 'utf8');
    const next = raw.split(LEGACY_CORE_PACKAGE).join(CORE_PACKAGE);
    // The body hash is over LF content (see isPristine), so a CRLF checkout is normalised before re-stamping.
    writeFileSync(f, isPristine(raw) ? rehash(next.replace(/\r\n/g, '\n')) : next);
  }
  if (files.length) did('package-rename', `point ${files.length} file(s) at ${CORE_PACKAGE}: ${files.map((f) => relative(root, f).replace(/\\/g, '/')).join(', ')}`);
}

function mergeSettings(current: Json, wanted: Json): { merged: Json; added: string[] } {
  const added: string[] = [];
  const merged = structuredClone(current);
  for (const key of ['allow', 'deny'] as const) {
    const have = new Set<string>(merged.permissions?.[key] ?? []);
    for (const rule of wanted.permissions?.[key] ?? []) if (!have.has(rule)) { (merged.permissions ??= {})[key] = [...(merged.permissions[key] ?? []), rule]; added.push(`${key}: ${rule}`); }
  }
  for (const [event, groups] of Object.entries<Json[]>(wanted.hooks ?? {})) {
    const existing: Json[] = (merged.hooks ??= {})[event] ??= [];
    // Hook commands that still name the pre-npm package count as present (a dry run has not renamed them yet).
    const same = (a: string, b: string) => a.split(LEGACY_CORE_PACKAGE).join(CORE_PACKAGE) === b;
    for (const g of groups) {
      const cmd = g.hooks?.[0]?.command;
      if (!existing.some((e) => e.hooks?.some((h: Json) => typeof h.command === 'string' && same(h.command, cmd)))) { existing.push(g); added.push(`hook ${event}: ${cmd}`); }
    }
  }
  return { merged, added };
}

export async function upgrade(root: string, dryRun: boolean): Promise<PrimitiveResult> {
  const checks: Check[] = [];
  const lock = readJson<Lock>(join(root, LOCK));
  const from = lock?.harness ?? '(no lock: created before 0.1.0 locks)';
  const to = harnessVersion();
  const did = (id: string, message: string) => checks.push({ id, status: 'ok', message: `${dryRun ? 'would ' : ''}${message}` });

  // 0. The harness package was renamed for npm; everything below expects the new name.
  renameCorePackage(root, dryRun, did, checks);
  // 1. Playwright's agents moved from .claude/agents to knowledge/agents/playwright (composed qe-* agents use them).
  const agentsDir = join(root, '.claude', 'agents');
  for (const f of existsSync(agentsDir) ? readdirSync(agentsDir).filter((x) => /^playwright-test-.+\.md$/.test(x)) : []) {
    if (!dryRun) { mkdirSync(join(root, 'knowledge', 'agents', 'playwright'), { recursive: true }); renameSync(join(agentsDir, f), join(root, 'knowledge', 'agents', 'playwright', f)); }
    did('agents-moved', `move .claude/agents/${f} to knowledge/agents/playwright/`);
  }
  // 2. Folders every app needs.
  for (const app of listApps(root)) {
    for (const d of APP_DIRS) {
      const keep = join(root, 'apps', app, d, '.gitkeep');
      if (!existsSync(join(root, 'apps', app, d))) { if (!dryRun) { mkdirSync(dirname(keep), { recursive: true }); writeFileSync(keep, ''); } did('app-dirs', `create apps/${app}/${d}/`); }
    }
  }
  // 3. Ignore and line-ending rules.
  const gi = join(root, '.gitignore');
  const lines = existsSync(gi) ? readFileSync(gi, 'utf8').split(/\r?\n/) : [];
  const missing = GITIGNORE.filter((l) => !lines.includes(l));
  if (missing.length) { if (!dryRun) writeFileSync(gi, `${lines.join('\n').trimEnd()}\n${missing.join('\n')}\n`); did('gitignore', `add ${missing.join(', ')} to .gitignore`); }
  if (!existsSync(join(root, '.gitattributes'))) { if (!dryRun) writeFileSync(join(root, '.gitattributes'), readFileSync(join(HARNESS_ROOT, 'scaffold', 'workspace', '_gitattributes'), 'utf8')); did('gitattributes', 'add .gitattributes (LF line endings for hashed generated files)'); }
  // 4. Companion dependencies.
  const pkgFile = join(root, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
  const addDeps = Object.entries(DEV_DEPS).filter(([n]) => !pkg.devDependencies?.[n]);
  if (addDeps.length) {
    if (!dryRun) { pkg.devDependencies = Object.fromEntries(Object.entries({ ...pkg.devDependencies, ...Object.fromEntries(addDeps) }).sort(([a], [b]) => a.localeCompare(b))); writeFileSync(pkgFile, json(pkg)); }
    checks.push({ id: 'dependencies', status: 'warn', message: `${dryRun ? 'would add' : 'added'} ${addDeps.map(([n, v]) => `${n}@${v}`).join(', ')}; run "npm install"` });
  }
  // 5. Claude Code settings and MCP servers: additive merge, user entries kept.
  const settingsFile = join(root, '.claude', 'settings.json');
  const wanted = JSON.parse(readFileSync(join(HARNESS_ROOT, 'scaffold', 'workspace', '_claude', 'settings.json'), 'utf8'));
  const { merged, added } = mergeSettings(readJson<Json>(settingsFile) ?? {}, wanted);
  if (added.length) { if (!dryRun) writeIfChanged(settingsFile, json(merged)); did('settings', `add to .claude/settings.json: ${added.join('; ')}`); }
  const mcpFile = join(root, '.mcp.json');
  const mcp = readJson<Json>(mcpFile) ?? { mcpServers: {} };
  const wantedMcp = JSON.parse(readFileSync(join(HARNESS_ROOT, 'scaffold', 'workspace', '_mcp.json'), 'utf8')).mcpServers as Json;
  const newServers = Object.keys(wantedMcp).filter((k) => !mcp.mcpServers?.[k]);
  if (newServers.length) { if (!dryRun) { for (const k of newServers) (mcp.mcpServers ??= {})[k] = wantedMcp[k]; writeIfChanged(mcpFile, json(mcp)); } did('mcp', `add MCP server(s) ${newServers.join(', ')}`); }
  // 6. Harness-owned scaffold files: replace when unedited since they were generated, else propose.
  for (const [rel, src] of Object.entries(managedFiles(root))) {
    const dest = join(root, rel);
    const next = readFileSync(src, 'utf8');
    if (!existsSync(dest)) continue;
    const current = readFileSync(dest, 'utf8').replace(/\r\n/g, '\n');
    if (current === next) continue;
    if (lock?.files[rel] === sha256(current)) { if (!dryRun) writeFileSync(dest, next); did('scaffold', `update ${rel}`); }
    else {
      if (!dryRun) writeIfChanged(join(root, '.qeh', 'upgrade', rel), next);
      checks.push({ id: 'scaffold', status: 'warn', message: `${rel} differs from the new harness version and was ${lock?.files[rel] ? 'edited' : 'not tracked'}; ${dryRun ? 'a proposal would be written' : 'review .qeh/upgrade/' + rel}` });
    }
  }
  // 7. Recompose agents, skills and commands; record the new version.
  if (!dryRun) {
    const built = await buildAgents(root);
    did('agents', `rebuild agents, skills and commands (${built.data?.written.length ?? 0} file(s) written)`);
    recordLock(root);
  }
  if (!checks.length) checks.push({ id: 'upgrade', status: 'ok', message: 'already current' });
  return { primitive: dryRun ? 'upgrade (dry run)' : 'upgrade', status: checks.some((c) => c.status === 'warn') ? 'warn' : 'ok', data: { from, to }, checks };
}

export function lockStatus(root: string): { status: 'ok' | 'warn'; message: string } {
  const lock = readJson<Lock>(join(root, LOCK));
  if (!lock) return { status: 'warn', message: 'no qeh.lock.json; run "qeh upgrade" to record the harness version' };
  return lock.harness === harnessVersion() ? { status: 'ok', message: `workspace at harness ${lock.harness}` } : { status: 'warn', message: `workspace was set up with harness ${lock.harness}, installed ${harnessVersion()}; run "qeh upgrade"` };
}


