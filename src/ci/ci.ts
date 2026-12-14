import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import YAML from 'yaml';
import { installedPlaywright } from '../commands/doctor.ts';
import { scanSecrets } from '../commands/guard.ts';
import { HARNESS_ROOT } from '../commands/init.ts';
import { listApps, loadAppConfig } from '../config/load.ts';
import type { AppConfig } from '../config/schema.ts';
import { writeIfChanged } from '../core/fsutil.ts';
import { CORE_PACKAGE, LEGACY_CORE_PACKAGE } from '../core/paths.ts';
import { type Check, type PrimitiveResult, worst } from '../core/result.ts';
import { collectSecretRefs } from '../core/secrets.ts';
import { isPristine, withHash } from '../render/render.ts';
import { renderTemplate } from '../render/template.ts';

// CI generators and validation (FR-CI-01..11): one set of rules rendered for GitHub Actions, GitLab CI and
// Jenkins. Pipelines only call qeh, so the same command works locally and in every provider.

export type Provider = 'github' | 'gitlab' | 'jenkins';
const HASH = '__QEH_HASH__';

function template(root: string, provider: Provider, name: string): string {
  const local = join(root, 'ci', provider, name);
  return readFileSync(existsSync(local) ? local : join(HARNESS_ROOT, 'ci-templates', provider, name), 'utf8');
}

// GitHub expressions use "${{ }}"; set them aside so the template engine leaves them alone.
function renderCi(src: string, view: object): string {
  const stash: string[] = [];
  const hidden = src.replace(/\$\{\{[\s\S]*?\}\}/g, (m) => `\u0000${stash.push(m) - 1}\u0000`);
  return renderTemplate(hidden, view).replace(/\u0000(\d+)\u0000/g, (_m, i: string) => stash[Number(i)]!);
}

function secretNames(cfg: AppConfig): string[] {
  return [...new Set(collectSecretRefs({ roles: cfg.roles, trackers: cfg.trackers }).filter((r) => r.startsWith('env:')).map((r) => r.slice(4)))].sort();
}

// A workspace may live in a subfolder of its Git repository; pipelines then run from that folder, and a
// local harness (file: dependency inside the repository) is built first.
export interface Layout { gitRoot: string; wd: string; prefix: string; harnessDir?: string; error?: string }

export function layout(root: string): Layout {
  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' });
  // Canonical paths: Windows may report 8.3 short names (HSURAW~1) for one side and long names for the other.
  const gitRoot = realpathSync.native(top.status === 0 ? resolve(top.stdout.trim()) : root);
  const rel = relative(gitRoot, realpathSync.native(root)).replace(/\\/g, '/');
  const out: Layout = { gitRoot, wd: rel || '.', prefix: rel ? `${rel}/` : '' };
  const deps = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).devDependencies ?? {};
  const spec: string | undefined = deps[CORE_PACKAGE] ?? deps[LEGACY_CORE_PACKAGE];
  if (spec?.startsWith('file:')) {
    const dir = relative(gitRoot, resolve(root, spec.slice(5))).replace(/\\/g, '/');
    if (dir.startsWith('..')) out.error = `${CORE_PACKAGE} is a local path outside the repository (${spec}); CI cannot install it`;
    else out.harnessDir = dir || '.';
  }
  return out;
}

function view(cfg: AppConfig, pw: string, provider: Provider, l: Layout) {
  const secrets = secretNames(cfg);
  const shards = Array.from({ length: cfg.ci.shards }, (_, i) => i + 1);
  const h = l.harnessDir;
  return {
    // The load scope's pinned k6 image tag doubles as the binary version CI installs.
    k6Version: cfg.scopes.load.enabled ? /:(\d+\.\d+\.\d+)$/.exec(cfg.scopes.load.image)?.[1] ?? '' : '',
    wd: l.wd,
    prefix: l.prefix,
    harnessBuildGithub: h ? `      - name: Build the local harness\n        working-directory: ${h}\n        run: npm ci && npm run build` : '',
    harnessBuildGitlab: h ? `    - (cd "$CI_PROJECT_DIR/${h}" && npm ci && npm run build)` : '',
    harnessBuildJenkins: h ? `        sh 'cd ${h} && npm ci && npm run build'` : '',
    cd: l.prefix ? `cd ${l.wd} && ` : '',
    app: cfg.name,
    env: cfg.defaultEnvironment,
    branch: cfg.ci.branch,
    image: `mcr.microsoft.com/playwright:v${pw}-noble`,
    shards: cfg.ci.shards,
    shardList: JSON.stringify(shards),
    shardValues: shards.map((s) => `'${s}'`).join(', '),
    retentionDays: cfg.ci.retentionDays,
    secretNames: secrets.join(', ') || 'none',
    secretsEnv: provider === 'jenkins'
      ? secrets.map((s) => `    ${s} = credentials('${s}')`).join('\n')
      : secrets.map((s) => `      ${s}: \${{ secrets.${s} }}`).join('\n'),
    hash: HASH,
  };
}

export interface CiFile { path: string; content: string }

export async function ciFiles(root: string, provider: Provider): Promise<CiFile[]> {
  const pw = installedPlaywright(root);
  if (!pw) throw new Error('@playwright/test is not installed; the CI image tag must match it');
  const apps = listApps(root);
  if (!apps.length) throw new Error('no applications under apps/');
  // An unreachable local harness is reported by "ci validate"; generation still succeeds.
  const l = layout(root);
  const out: CiFile[] = [];
  // Provider entry points (.github, .gitlab-ci.yml, Jenkinsfile) sit at the repository root.
  const atRepo = (p: string) => relative(realpathSync.native(root), join(l.gitRoot, p)).replace(/\\/g, '/');
  const add = (path: string, src: string, v: object) => out.push({ path, content: withHash(renderCi(src, { ...v, hash: HASH })) });
  const cfgs = await Promise.all(apps.map((a) => loadAppConfig(root, a)));
  if (provider === 'github') {
    for (const cfg of cfgs) {
      const v = view(cfg, pw, provider, l);
      add(atRepo(`.github/workflows/qeh-${cfg.name}-tests.yml`), template(root, 'github', 'tests.yml.tpl'), v);
      add(atRepo(`.github/workflows/qeh-${cfg.name}-audit.yml`), template(root, 'github', 'audit.yml.tpl'), v);
      add(atRepo(`.github/workflows/qeh-${cfg.name}-agents.yml`), template(root, 'github', 'agents.yml.tpl'), v);
    }
    add(atRepo('.github/workflows/qeh-kb.yml'), template(root, 'github', 'kb.yml.tpl'), view(cfgs[0]!, pw, provider, l));
  } else if (provider === 'gitlab') {
    for (const cfg of cfgs) add(`ci/gitlab/qeh-${cfg.name}.yml`, template(root, 'gitlab', 'qeh.yml.tpl'), view(cfg, pw, provider, l));
    add(atRepo('.gitlab-ci.yml'), template(root, 'gitlab', 'root.yml.tpl'), { includes: cfgs.map((c) => ({ path: `${l.prefix}ci/gitlab/qeh-${c.name}.yml` })) });
  } else {
    for (const cfg of cfgs) add(`ci/jenkins/${cfg.name}.Jenkinsfile`, template(root, 'jenkins', 'Jenkinsfile.tpl'), view(cfg, pw, provider, l));
    // The root Jenkinsfile serves the first app; point further multibranch jobs at ci/jenkins/<app>.Jenkinsfile.
    add(atRepo('Jenkinsfile'), template(root, 'jenkins', 'Jenkinsfile.tpl'), view(cfgs[0]!, pw, provider, l));
  }
  return out;
}

export async function ciGenerate(root: string, providers: Provider[]): Promise<PrimitiveResult> {
  const written: string[] = [];
  const kept: string[] = [];
  let unchanged = 0;
  for (const p of providers) {
    for (const f of await ciFiles(root, p)) {
      const dest = join(root, f.path);
      if (existsSync(dest)) {
        const current = readFileSync(dest, 'utf8');
        if (current === f.content) { unchanged++; continue; }
        // Hand-edited or not generated by qeh: keep it and park the new version for review.
        if (!current.includes('qeh:generated') || !isPristine(current)) {
          writeIfChanged(join(root, '.qeh', 'ci-proposals', f.path), f.content);
          kept.push(f.path);
          continue;
        }
      }
      writeIfChanged(dest, f.content);
      written.push(f.path);
    }
  }
  return {
    primitive: 'ci generate',
    status: kept.length ? 'warn' : 'ok',
    data: { written, unchanged, kept },
    artifacts: written,
    warnings: kept.length ? [`kept as is (edited by hand or not generated by qeh), new versions in .qeh/ci-proposals/: ${kept.join(', ')}`] : [],
  };
}

function which(cmd: string): boolean {
  return spawnSync(cmd, ['--version'], { encoding: 'utf8' }).status === 0;
}

export async function ciValidate(root: string, providers: Provider[]): Promise<PrimitiveResult> {
  const checks: Check[] = [];
  const pw = installedPlaywright(root);
  const l = layout(root);
  if (l.error) checks.push({ id: 'ci:harness', status: 'fail', message: l.error, hint: 'commit the harness into the repository, depend on the published ' + CORE_PACKAGE + ', or use a git dependency' });
  for (const p of providers) {
    const expected = await ciFiles(root, p);
    for (const f of expected) {
      const file = join(root, f.path);
      if (!existsSync(file)) { checks.push({ id: `${p}:missing`, status: 'fail', message: `${f.path} does not exist`, hint: `run "qeh ci generate --provider ${p}"` }); continue; }
      const text = readFileSync(file, 'utf8');
      if (text !== f.content) checks.push({ id: `${p}:drift`, status: 'warn', message: `${f.path} differs from what the current config generates`, hint: 'run "qeh ci generate" (hand edits are kept and reported)' });
      // Structure.
      if (p !== 'jenkins') {
        try {
          const doc = YAML.parse(text);
          if (p === 'github' && (!doc?.on || !doc?.jobs)) checks.push({ id: 'github:structure', status: 'fail', message: `${f.path}: a workflow needs "on" and "jobs"` });
        } catch (e) {
          checks.push({ id: `${p}:yaml`, status: 'fail', message: `${f.path}: ${(e as Error).message.split('\n')[0]}` });
        }
      } else {
        const open = (text.match(/\{/g) ?? []).length;
        const close = (text.match(/\}/g) ?? []).length;
        if (!/^\s*pipeline\s*\{/m.test(text) || !/\bagent\b/.test(text) || !/\bstages\s*\{/.test(text) || open !== close) checks.push({ id: 'jenkins:structure', status: 'fail', message: `${f.path}: declarative pipeline needs pipeline, agent and stages blocks with balanced braces` });
      }
      // Pinned runtime (FR-CI-03): every image is the Playwright image for the installed version.
      for (const m of text.matchAll(/mcr\.microsoft\.com\/playwright:v([\d.]+)/g)) {
        if (m[1] !== pw) checks.push({ id: `${p}:image`, status: 'fail', message: `${f.path}: image v${m[1]} does not match installed Playwright ${pw}` });
      }
      // No test logic in CI (FR-CI-01).
      for (const [i, line] of text.split('\n').entries()) {
        if (/\bplaywright\s+test\b|npx\s+playwright\s+test/.test(line) && !line.trim().startsWith('#') && !line.trim().startsWith('//')) checks.push({ id: `${p}:test-logic`, status: 'fail', message: `${f.path}:${i + 1} runs Playwright directly; call "qeh run" instead` });
      }
    }
    // Secrets: referenced by name, never literal (FR-CI-07).
    const findings = scanSecrets(root, expected.map((f) => f.path).filter((f) => existsSync(join(root, f))));
    for (const s of findings) checks.push({ id: `${p}:secret`, status: 'fail', message: `${s.file}:${s.line} looks like a literal secret (${s.rule})` });
    // Provider linters where available (FR-CI-02).
    const files = expected.map((f) => join(root, f.path)).filter(existsSync);
    if (p === 'github') {
      if (which('actionlint')) {
        const r = spawnSync('actionlint', files.filter((f) => f.endsWith('.yml')), { cwd: root, encoding: 'utf8' });
        checks.push({ id: 'github:actionlint', status: r.status === 0 ? 'ok' : 'fail', message: r.status === 0 ? 'actionlint passed' : r.stdout.trim().split('\n').slice(0, 10).join(' | ') });
      } else checks.push({ id: 'github:actionlint', status: 'warn', message: 'actionlint not installed; structural checks only', hint: 'install actionlint (https://github.com/rhysd/actionlint) for full validation' });
    }
    if (p === 'gitlab') {
      if (which('glab')) {
        const r = spawnSync('glab', ['ci', 'lint', '.gitlab-ci.yml'], { cwd: root, encoding: 'utf8' });
        checks.push({ id: 'gitlab:ci-lint', status: r.status === 0 ? 'ok' : 'warn', message: r.status === 0 ? 'GitLab CI Lint passed' : `glab ci lint could not validate: ${(r.stderr || r.stdout).trim().split('\n')[0]}` });
      } else checks.push({ id: 'gitlab:ci-lint', status: 'warn', message: 'glab not installed; structural checks only', hint: 'validate with "glab ci lint" or the project CI Lint page' });
    }
    if (p === 'jenkins') {
      const url = process.env.JENKINS_URL;
      if (url && process.env.JENKINS_USER && process.env.JENKINS_TOKEN) {
        const form = new FormData();
        form.set('jenkinsfile', readFileSync(join(layout(root).gitRoot, 'Jenkinsfile'), 'utf8'));
        const res = await fetch(new URL('pipeline-model-converter/validate', url.endsWith('/') ? url : `${url}/`), { method: 'POST', body: form, headers: { authorization: `Basic ${Buffer.from(`${process.env.JENKINS_USER}:${process.env.JENKINS_TOKEN}`).toString('base64')}` } }).catch((e: Error) => e);
        const text = res instanceof Error ? res.message : await res.text();
        checks.push({ id: 'jenkins:linter', status: /successfully validated/i.test(text) ? 'ok' : 'fail', message: text.trim().split('\n')[0]!.slice(0, 200) });
      } else checks.push({ id: 'jenkins:linter', status: 'warn', message: 'Jenkins declarative linter not reachable; structural checks only', hint: 'set JENKINS_URL, JENKINS_USER and JENKINS_TOKEN to validate against your Jenkins' });
    }
    // The pinned image must exist in the registry (skipped when offline).
    try {
      const res = await fetch('https://mcr.microsoft.com/v2/playwright/tags/list', { signal: AbortSignal.timeout(15_000) });
      const tags = new Set(((await res.json()) as { tags: string[] }).tags);
      const tag = `v${pw}-noble`;
      checks.push(tags.has(tag) ? { id: `${p}:image-exists`, status: 'ok', message: `mcr.microsoft.com/playwright:${tag} exists` } : { id: `${p}:image-exists`, status: 'fail', message: `mcr.microsoft.com/playwright:${tag} is not published` });
    } catch {
      checks.push({ id: `${p}:image-exists`, status: 'warn', message: 'could not reach the container registry to confirm the image tag' });
    }
    if (!checks.some((c) => c.id.startsWith(`${p}:`) && c.status === 'fail')) checks.push({ id: `${p}:rules`, status: 'ok', message: `${expected.length} file(s): pinned image, qeh-only steps, secrets by reference` });
  }
  return { primitive: 'ci validate', status: worst(checks.map((c) => c.status)), checks, data: { files: (await Promise.all(providers.map((p) => ciFiles(root, p)))).flat().map((f) => relative(root, join(root, f.path)).replace(/\\/g, '/')) } };
}
