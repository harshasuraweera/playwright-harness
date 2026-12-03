import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import YAML from 'yaml';
import { type Case, loadCases } from '../cases/schema.ts';
import type { AppConfig } from '../config/schema.ts';
import { bind, normalizeStepText, readStepLibrary } from '../render/steps.ts';

// Impact-based selection (FR-EXE-06): map changed files to the cases they affect, through the traceability
// links the harness maintains. When nothing maps, the profile's own selection (the smoke set for "pr") applies.

export interface Impact { base: string; changed: string[]; cases: string[]; tags: string[]; reasons: string[]; broad: boolean }

export function globToRegExp(glob: string): RegExp {
  // "**/" spans any directories, a trailing "**" anything below, "*" one segment, "?" one character.
  const re = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0000').replace(/\*\*$/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '(?:.*/)?').replace(/\u0001/g, '.*');
  return new RegExp(`^${re}$`);
}

function changedFiles(root: string, base: string): { gitRoot: string; files: string[] } {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  if (top.status !== 0) throw new Error('impact selection needs a Git repository');
  // Canonical paths on both sides: Windows may give 8.3 short names (HSURAW~1) for one and long names for the other.
  const gitRoot = realpathSync.native(resolve(top.stdout.trim()));
  const run = (...args: string[]) => { const r = spawnSync('git', args, { cwd: gitRoot, encoding: 'utf8' }); if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`); return r.stdout; };
  const mergeBase = run('merge-base', base, 'HEAD').trim();
  const files = new Set([...run('diff', '--name-only', mergeBase).split('\n'), ...run('ls-files', '--others', '--exclude-standard').split('\n')].map((s) => s.trim()).filter(Boolean));
  return { gitRoot, files: [...files].sort() };
}

function walkTs(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkTs(p, out);
    else if (e.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

export function computeImpact(root: string, cfg: AppConfig, base: string): Impact {
  const app = cfg.name;
  const appDir = join(root, 'apps', app);
  const { gitRoot, files } = changedFiles(root, base);
  const ws = relative(gitRoot, realpathSync.native(root)).replace(/\\/g, '/');
  const inApp = (f: string) => { const r = ws ? (f.startsWith(`${ws}/`) ? f.slice(ws.length + 1) : undefined) : f; return r?.startsWith(`apps/${app}/`) ? r.slice(`apps/${app}/`.length) : undefined; };
  const cases = new Set<string>();
  const tags = new Set<string>();
  const reasons: string[] = [];
  let broad = false;
  const all = loadCases(join(appDir, 'cases')).cases.map((f) => f.case);
  const { defs } = readStepLibrary(root, join(appDir, 'tests', 'steps'));
  const stepFilesOf = (c: Case) => {
    const texts = [...c.preconditions, ...c.steps.flatMap((s) => [s.action, ...(s.expected ? [s.expected] : [])])];
    return new Set(texts.map((t) => bind(normalizeStepText(t), defs).binding?.def.file).filter(Boolean) as string[]);
  };
  // Support code (pages, fixtures, helpers) reaches cases through the step files that import it.
  const stepImports = new Map(walkTs(join(appDir, 'tests', 'steps')).map((f) => [relative(root, f).replace(/\\/g, '/'), readFileSync(f, 'utf8')]));

  for (const f of files) {
    const rel = inApp(f);
    if (rel === undefined) {
      for (const m of cfg.impact.map) {
        if (!m.paths.some((g) => globToRegExp(g).test(f))) continue;
        for (const r of m.routes ?? []) for (const c of all) if ((c.data as { route?: string } | undefined)?.route === r) { cases.add(c.id); reasons.push(`${f} -> route ${r} -> ${c.id}`); }
        for (const t of m.tags ?? []) { tags.add(t.replace(/^@?/, '@')); reasons.push(`${f} -> tag ${t}`); }
      }
      if (/(^|\/)(package(-lock)?\.json|qe\.config\.ts)$/.test(f) && (!ws || f.startsWith(`${ws}/`))) { broad = true; reasons.push(`${f}: workspace-wide change`); }
      continue;
    }
    const abs = join(appDir, rel);
    if (/^cases\/.+\.case\.yaml$/.test(rel)) {
      const id = existsSync(abs) ? YAML.parse(readFileSync(abs, 'utf8'))?.id : /\/(TC-[A-Z0-9-]+?)-[a-z0-9-]+\.case\.yaml$/.exec(rel)?.[1];
      if (id) { cases.add(id); reasons.push(`${rel} -> ${id}`); }
    } else if (/^tests\/(e2e|features|api)\//.test(rel) && existsSync(abs)) {
      const id = /qeh:generated case=(TC-[A-Z0-9-]+)/.exec(readFileSync(abs, 'utf8').slice(0, 300))?.[1];
      if (id) { cases.add(id); reasons.push(`${rel} -> ${id}`); }
    } else if (/^tests\/steps\/.+\.steps\.ts$/.test(rel)) {
      const file = `apps/${app}/${rel}`;
      for (const c of all) if (stepFilesOf(c).has(file)) { cases.add(c.id); reasons.push(`${rel} -> ${c.id}`); }
    } else if (/^tests\/(pages|fixtures|helpers)\//.test(rel)) {
      if (rel === 'tests/fixtures/index.ts') { broad = true; reasons.push(`${rel}: shared fixtures`); continue; }
      const name = basename(rel).replace(/\.ts$/, '');
      for (const [stepFile, text] of stepImports) {
        if (!new RegExp(`from ['"][^'"]*${name}(\\.ts)?['"]`).test(text)) continue;
        for (const c of all) if (stepFilesOf(c).has(stepFile)) { cases.add(c.id); reasons.push(`${rel} -> ${stepFile} -> ${c.id}`); }
      }
    } else if (/^inputs\/.+\.(ya?ml|json)$/.test(rel) && rel === cfg.inputs.api?.openapi?.replace(/^\.\//, '')) {
      for (const c of all) if (c.scope === 'api') cases.add(c.id);
      reasons.push(`${rel}: API description -> all API cases`);
    } else if (/^model\/rules\/(BR-\d+)\.yaml$/.test(rel)) {
      const rule = /(BR-\d+)/.exec(rel)![1]!;
      for (const c of all) if (c.rules.includes(rule)) { cases.add(c.id); reasons.push(`${rel} -> ${c.id}`); }
    } else if (/^(app|playwright)\.config\.ts$/.test(rel)) {
      broad = true;
      reasons.push(`${rel}: app-wide change`);
    }
  }
  // Only cases that are rendered into tests can run.
  const live = new Set(all.filter((c) => c.status === 'imported' || c.status === 'approved').map((c) => c.id));
  return { base, changed: files, cases: [...cases].filter((id) => live.has(id)).sort(), tags: [...tags].sort(), reasons: [...new Set(reasons)].slice(0, 50), broad };
}

// A grep matching the impacted cases and tags; combined with the profile's tags by the caller.
export function impactGrep(i: Impact): string | undefined {
  const parts = [...i.cases.map((id) => `@${id}(?![\\w-])`), ...i.tags.map((t) => `${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`)];
  return parts.length ? parts.join('|') : undefined;
}
