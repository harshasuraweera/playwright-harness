import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadCases } from '../cases/schema.ts';
import { loadAppConfig } from '../config/load.ts';
import { json, readJson, writeIfChanged } from '../core/fsutil.ts';
import type { PrimitiveResult } from '../core/result.ts';
import { loadDotEnv, resolveSecret } from '../core/secrets.ts';
import type { DefectDraft } from '../triage/triage.ts';
import { blocked, secretNeed } from '../core/needs.ts';

// Tracker sync (FR-IMP-11, FR-TRI-04). Dry run by default: the payload is written for review and nothing is
// sent until --send, which is the explicit human approval. Tokens come from secret references only.

interface JsonSuite { specs?: { title: string; tests: { status: string; annotations?: { type: string; description?: string }[]; results: { error?: { message?: string }; duration?: number }[] }[] }[]; suites?: JsonSuite[] }

const basic = (user: string, token: string) => `Basic ${Buffer.from(`${user}:${token}`).toString('base64')}`;

function latestRun(envDir: string): string | undefined {
  return existsSync(envDir) ? readdirSync(envDir).filter((d) => existsSync(join(envDir, d, 'functional', 'results.json'))).sort().at(-1) : undefined;
}

// TestRail: one result per case linked to a TestRail case ID (status 1 passed, 5 failed, 4 retest for flaky).
export async function syncTestRail(root: string, app: string, opts: { env?: string; run?: string; testrailRun: number; send: boolean }): Promise<PrimitiveResult> {
  loadDotEnv(root);
  const cfg = await loadAppConfig(root, app, { env: opts.env });
  const tr = cfg.trackers.testrail;
  if (!tr) return { primitive: 'sync testrail', status: 'fail', errors: ['trackers.testrail is not configured in app.config.ts'] };
  const appDir = join(root, 'apps', app);
  const envDir = join(appDir, 'results', cfg.defaultEnvironment);
  const runId = opts.run ?? latestRun(envDir);
  if (!runId) return { primitive: 'sync testrail', status: 'fail', errors: ['no functional run with results'] };
  const report = readJson<{ suites: JsonSuite[] }>(join(envDir, runId, 'functional', 'results.json'));
  const triage = readJson<{ groups: { id: string; tests: string[]; defect?: unknown }[] }>(join(envDir, runId, 'triage.json'));
  const source = new Map(loadCases(join(appDir, 'cases')).cases.filter((f) => f.case.source.kind === 'testrail').map((f) => [f.case.id, f.case.source.ref]));
  const byCase = new Map<number, { status_id: number; comment: string; elapsed?: string }>();
  let unmapped = 0;
  const walk = (suites: JsonSuite[] = []) => {
    for (const s of suites) {
      for (const sp of s.specs ?? []) for (const t of sp.tests) {
        const caseId = t.annotations?.find((a) => a.type === 'case')?.description;
        const ref = caseId ? source.get(caseId) : undefined;
        const num = ref ? Number(ref.replace(/^C/i, '')) : NaN;
        if (!Number.isFinite(num)) { unmapped++; continue; }
        const status = t.status === 'expected' ? 1 : t.status === 'flaky' ? 4 : t.status === 'skipped' ? 0 : 5;
        if (!status) continue;
        const prev = byCase.get(num);
        if (prev && prev.status_id === 5) continue; // any failing browser makes the case fail
        const err = t.results.at(-1)?.error?.message?.replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0] ?? '';
        const secs = Math.max(1, Math.round((t.results.reduce((n, r) => n + (r.duration ?? 0), 0)) / 1000));
        byCase.set(num, { status_id: status, comment: `qeh run ${runId}: ${sp.title}${err ? `\n${err}` : ''}${t.status === 'flaky' ? '\nPassed only on retry (flaky).' : ''}`, elapsed: `${secs}s` });
      }
      walk(s.suites);
    }
  };
  walk(report?.suites);
  const defects = triage?.groups.filter((g) => g.defect).map((g) => g.id) ?? [];
  const results = [...byCase].sort(([a], [b]) => a - b).map(([case_id, r]) => ({ case_id, ...r, ...(r.status_id === 5 && defects.length ? { defects: defects.join(',') } : {}) }));
  const payload = { results };
  const out = join(envDir, runId, 'testrail-payload.json');
  writeIfChanged(out, json(payload));
  // Credentials and unmapped tests are reported in the dry run, so the review sees them before --send.
  const creds = [secretNeed(tr.user, 'TestRail user'), secretNeed(tr.token, 'TestRail API token')].filter((n) => !process.env[n.env!]);
  const notes = [...(unmapped ? [`${unmapped} test result(s) have no TestRail case reference and are not reported`] : []), ...(results.length ? [] : ['no results map to TestRail cases'])];
  if (!opts.send) {
    return { primitive: 'sync testrail (dry run)', status: results.length && !creds.length ? 'ok' : 'warn', data: { cases: results.length, unmapped, run: opts.testrailRun }, artifacts: [relative(root, out)], warnings: ['nothing sent; review the payload and pass --send', ...notes, ...creds.map((n) => `${n.env} is not set; --send will ask for it`)] };
  }
  if (!results.length) return { primitive: 'sync testrail', status: 'fail', errors: notes };
  const b = blocked('sync testrail', creds);
  if (b) return b;
  const user = resolveSecret(tr.user)!;
  const token = resolveSecret(tr.token)!;
  const res = await fetch(`${tr.url.replace(/\/$/, '')}/index.php?/api/v2/add_results_for_cases/${opts.testrailRun}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: basic(user, token) }, body: JSON.stringify(payload) });
  return res.ok
    ? { primitive: 'sync testrail', status: 'ok', data: { sent: results.length, run: opts.testrailRun } }
    : { primitive: 'sync testrail', status: 'fail', errors: [`TestRail returned ${res.status}: ${(await res.text()).slice(0, 300)}`] };
}

function defectBody(groupId: string, d: DefectDraft): string {
  return [
    `**Severity (suggested):** ${d.severity}`, '', `**Environment:** ${d.environment}`, '',
    '**Steps to reproduce**', ...d.steps.map((s, i) => `${i + 1}. ${s}`), '',
    `**Expected:** ${d.expected}`, '', '**Actual**', '```', d.actual, '```', '',
    `**Cases:** ${d.cases.join(', ') || '-'}  **Rules:** ${d.rules.join(', ') || '-'}`, '',
    '**Evidence** (in the run artifacts)', ...d.links.map((l) => `- ${l}`), '',
    `<!-- qeh-signature: ${groupId} -->`,
  ].join('\n');
}

// File a triaged defect after review, de-duplicated against open issues by the group's signature ID.
export async function fileDefect(root: string, app: string, opts: { env?: string; run?: string; group: string; to: 'github' | 'jira'; send: boolean }): Promise<PrimitiveResult> {
  loadDotEnv(root);
  const cfg = await loadAppConfig(root, app, { env: opts.env });
  const envDir = join(root, 'apps', app, 'results', cfg.defaultEnvironment);
  const runId = opts.run ?? latestRun(envDir);
  const triage = runId ? readJson<{ groups: { id: string; category: string; defect?: DefectDraft }[] }>(join(envDir, runId, 'triage.json')) : undefined;
  const g = triage?.groups.find((x) => x.id === opts.group);
  if (!g?.defect) return { primitive: 'triage file', status: 'fail', errors: [`group ${opts.group} has no draft defect in run ${runId ?? '?'}; run "qeh triage" first`] };
  const body = defectBody(g.id, g.defect);
  const draft = join(envDir, runId!, `defect-${g.id}.md`);
  writeIfChanged(draft, `# ${g.defect.title}\n\n${body}\n`);
  if (!opts.send) return { primitive: 'triage file (dry run)', status: 'ok', data: { group: g.id, to: opts.to }, artifacts: [relative(root, draft)], warnings: ['nothing filed; review the draft and pass --send'] };

  if (opts.to === 'github') {
    const repo = cfg.trackers.github?.repo;
    const repoArgs = repo ? ['--repo', repo] : [];
    const dup = spawnSync('gh', ['issue', 'list', ...repoArgs, '--state', 'open', '--search', `"qeh-signature: ${g.id}" in:body`, '--json', 'number,url'], { cwd: root, encoding: 'utf8' });
    if (dup.status !== 0) return { primitive: 'triage file', status: 'fail', errors: [`gh issue list failed: ${dup.stderr.trim()}`] };
    const existing = JSON.parse(dup.stdout || '[]') as { number: number; url: string }[];
    if (existing.length) return { primitive: 'triage file', status: 'ok', data: { duplicateOf: existing[0]!.url }, warnings: ['an open issue already tracks this signature; not filed again'] };
    const labels = (cfg.trackers.github?.labels ?? ['qeh', 'defect']).flatMap((l) => ['--label', l]);
    const r = spawnSync('gh', ['issue', 'create', ...repoArgs, '--title', g.defect.title, '--body-file', draft, ...labels], { cwd: root, encoding: 'utf8' });
    return r.status === 0 ? { primitive: 'triage file', status: 'ok', data: { issue: r.stdout.trim() } } : { primitive: 'triage file', status: 'fail', errors: [`gh issue create failed: ${r.stderr.trim()}`] };
  }
  const jira = cfg.trackers.jira;
  if (!jira) return { primitive: 'triage file', status: 'fail', errors: ['trackers.jira is not configured in app.config.ts'] };
  const user = resolveSecret(jira.user);
  const token = resolveSecret(jira.token);
  if (!user || !token) return { primitive: 'triage file', status: 'fail', errors: [`${jira.user} or ${jira.token} is not set`] };
  const base = jira.url.replace(/\/$/, '');
  const auth = { authorization: basic(user, token), 'content-type': 'application/json', accept: 'application/json' };
  const jql = `project = "${jira.project}" AND text ~ "\\"qeh-signature: ${g.id}\\"" AND statusCategory != Done`;
  const search = await fetch(`${base}/rest/api/2/search?jql=${encodeURIComponent(jql)}&maxResults=1&fields=key`, { headers: auth });
  if (search.ok) {
    const found = (await search.json()) as { issues?: { key: string }[] };
    if (found.issues?.length) return { primitive: 'triage file', status: 'ok', data: { duplicateOf: found.issues[0]!.key }, warnings: ['an open issue already tracks this signature; not filed again'] };
  }
  const res = await fetch(`${base}/rest/api/2/issue`, { method: 'POST', headers: auth, body: JSON.stringify({ fields: { project: { key: jira.project }, summary: g.defect.title.slice(0, 250), description: readFileSync(draft, 'utf8'), issuetype: { name: jira.issueType } } }) });
  return res.ok
    ? { primitive: 'triage file', status: 'ok', data: { issue: ((await res.json()) as { key: string }).key } }
    : { primitive: 'triage file', status: 'fail', errors: [`Jira returned ${res.status}: ${(await res.text()).slice(0, 300)}`] };
}
