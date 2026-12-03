import { copyFileSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CASE_SCHEMA_VERSION, type Case, casePath, loadCases, serializeCase, sourceHash } from '../cases/schema.ts';
import { HARNESS_ROOT } from '../commands/init.ts';
import { readJson, writeIfChanged } from '../core/fsutil.ts';
import type { PrimitiveResult } from '../core/result.ts';
import { loadRules, type Rule } from '../discover/discover.ts';
import { approvalNeed, blocked } from '../core/needs.ts';
import { loadAppConfig } from '../config/load.ts';
import type { AppModel, Risk } from '../discover/infer.ts';

// Risk-ranked coverage plan (section 3, step 2) and canonical cases drafted from business rules.

export interface PlanOptions {
  app: string;
  draftCases?: boolean;
  characterization?: boolean; // also draft cases for rules not yet approved; they render tagged @characterization
}

const q = (s: string) => `"${s}"`;
const DRAFTABLE = new Set(['page-available', 'access-login', 'access-role', 'field-required', 'field-range', 'field-length', 'field-format', 'field-pattern', 'field-options']);

function priorityFor(score: number | undefined, max: number): Case['priority'] {
  if (!score || !max) return 'medium';
  const r = score / max;
  return r > 0.75 ? 'critical' : r > 0.5 ? 'high' : r > 0.25 ? 'medium' : 'low';
}

export function draftCase(rule: Rule, model: AppModel, priority: Case['priority']): Case | undefined {
  const page = model.pages[rule.page];
  if (!page || !DRAFTABLE.has(rule.kind)) return undefined;
  // Least privilege: act as the role that can open the fewest pages, unless the rule is about anonymous access.
  const reach = (r: string) => Object.values(model.access).filter((a) => a[r] === 'ok').length;
  const named = rule.roles.filter((r) => r !== 'anonymous').sort((a, b) => reach(a) - reach(b) || a.localeCompare(b));
  const actor = rule.kind === 'access-login' ? 'anonymous' : named[0] ?? rule.roles[0] ?? 'anonymous';
  const pre = actor === 'anonymous' ? [] : [`I am signed in as ${q(actor)}`];
  const open = `I open the ${q(page.sample)} page`;
  const f = rule.probe?.field ?? '';
  let steps: Case['steps'] = [];
  let technique: Case['technique'];
  switch (rule.kind) {
    case 'page-available':
      if (!page.h1) return undefined;
      steps = [{ action: open, expected: `The page shows the heading ${q(page.h1)}` }];
      break;
    case 'access-login':
      steps = [{ action: open, expected: 'I am asked to sign in' }];
      technique = 'decision-table';
      break;
    case 'access-role':
      steps = [{ action: open, expected: 'Access is denied' }];
      technique = 'decision-table';
      break;
    case 'field-required':
      steps = [{ action: open }, { action: `I clear the ${q(f)} field`, expected: `The ${q(f)} field is rejected` }];
      technique = 'error-guessing';
      break;
    case 'field-range': {
      const p = rule.probe!;
      const vals: [string, boolean][] = [];
      if (p.min !== undefined) vals.push([String(Number(p.min) - 1), false], [p.min, true]);
      if (p.max !== undefined) vals.push([p.max, true], [String(Number(p.max) + 1), false]);
      steps = [{ action: open }, ...vals.map(([v, ok]) => ({ action: `I enter ${q(v)} in the ${q(f)} field`, expected: `The ${q(f)} field is ${ok ? 'accepted' : 'rejected'}` }))];
      technique = 'boundary';
      break;
    }
    case 'field-length':
      steps = [{ action: open }, { action: `I enter ${q('x'.repeat(rule.probe!.maxLength! + 1))} in the ${q(f)} field`, expected: `The ${q(f)} field holds at most ${rule.probe!.maxLength} characters` }];
      technique = 'boundary';
      break;
    case 'field-format':
    case 'field-pattern':
      if (!rule.probe?.values?.length) return undefined;
      steps = [{ action: open }, ...rule.probe.values.map((v) => ({ action: `I enter ${q(v.value)} in the ${q(f)} field`, expected: `The ${q(f)} field is ${v.valid ? 'accepted' : 'rejected'}` }))];
      technique = 'equivalence';
      break;
    case 'field-options':
      steps = [{ action: open, expected: `The ${q(f)} field offers ${q(rule.probe!.options!.join(', '))}` }];
      technique = 'equivalence';
      break;
  }
  const n = rule.id.slice(3);
  const c: Case = {
    schemaVersion: CASE_SCHEMA_VERSION,
    id: `TC-BR${n}`,
    title: rule.statement.replace(/\.$/, '').slice(0, 120),
    source: { kind: 'discovery', ref: rule.id },
    section: [page.h1 || page.title || page.path],
    scope: 'functional',
    priority,
    tags: ['discovery', rule.kind],
    preconditions: pre,
    data: { route: rule.page, role: actor },
    steps,
    ...(technique ? { technique } : {}),
    rules: [rule.id],
    refs: [],
    status: 'approved', // derived from a rule a person approved, or rendered as @characterization
    extra: {},
    sourceHash: '',
  };
  c.sourceHash = sourceHash(c);
  return c;
}

function techniquesFor(rules: Rule[], page: AppModel['pages'][string]): string[] {
  const t = new Set<string>();
  for (const r of rules) {
    if (r.kind === 'field-range' || r.kind === 'field-length') t.add('boundary');
    if (r.kind === 'field-format' || r.kind === 'field-pattern' || r.kind === 'field-options') t.add('equivalence');
    if (r.kind.startsWith('access')) t.add('decision-table');
  }
  if (page.forms.length) t.add('error-guessing');
  if (page.dialogs.length || page.tabs.length || page.forms.length > 1) t.add('state-transition');
  return [...t].sort();
}

export async function plan(root: string, opts: PlanOptions): Promise<PrimitiveResult> {
  const appDir = join(root, 'apps', opts.app);
  const model = readJson<AppModel>(join(appDir, 'model', 'app-model.json'));
  const rules = loadRules(root, opts.app);
  const risks = readJson<Risk[]>(join(appDir, 'model', 'risk-map.json')) ?? [];
  const warnings: string[] = [];
  const written: string[] = [];

  if (opts.draftCases) {
    if (!model) return { primitive: 'plan', status: 'fail', errors: ['no app model; run "qeh discover" first'] };
    const cfg = await loadAppConfig(root, opts.app);
    const planText = existsSync(join(appDir, 'specs', 'coverage-plan.md')) ? readFileSync(join(appDir, 'specs', 'coverage-plan.md'), 'utf8') : '';
    if (cfg.approvals.plan === 'required' && !/^status: approved$/m.test(planText)) {
      const b = blocked('plan', [approvalNeed('plan', 'The coverage plan (specs/coverage-plan.md) is not approved. Draft cases from it anyway?', 'review the plan first, or set status: approved in its front matter')]);
      if (b) return b;
    }
    const max = Math.max(0, ...risks.map((r) => r.score));
    const statuses = opts.characterization ? ['approved', 'proposed'] : ['approved'];
    const existing = new Map(loadCases(join(appDir, 'cases'), 'discovery').cases.map((f) => [f.case.id, f]));
    for (const r of rules.filter((x) => statuses.includes(x.status) && !x.stale)) {
      const c = draftCase(r, model, priorityFor(risks.find((x) => x.path === r.page)?.score, max));
      if (!c) continue;
      const prev = existing.get(c.id);
      const target = casePath(c, 'discovery').replace(/\\/g, '/');
      if (prev && prev.case.sourceHash === c.sourceHash && prev.path === target) continue;
      if (prev && prev.path !== target) rmSync(join(appDir, 'cases', prev.path), { force: true });
      if (writeIfChanged(join(appDir, 'cases', target), serializeCase(c))) written.push(c.id);
    }
    // Cases whose rule was rejected or flagged as a defect are withdrawn, never silently kept.
    for (const [id, f] of existing) {
      const rule = rules.find((r) => r.id === f.case.source.ref);
      if (f.case.status !== 'removed' && (!rule || rule.stale || rule.status === 'rejected' || rule.status === 'defect-suspected' || (!opts.characterization && rule.status === 'proposed'))) {
        writeIfChanged(join(appDir, 'cases', f.path), serializeCase({ ...f.case, status: 'removed' }));
        written.push(`${id} (removed)`);
      }
    }
    const steps = join(appDir, 'tests', 'steps', 'qeh-web.steps.ts');
    if (!existsSync(steps)) copyFileSync(join(HARNESS_ROOT, 'templates', 'steps', 'qeh-web.steps.ts'), steps);
  }

  // Coverage plan for human approval.
  const { cases } = loadCases(join(appDir, 'cases'));
  const live = cases.filter((f) => !['removed', 'needs-clarification'].includes(f.case.status));
  const routes = model ? Object.values(model.pages).filter((p) => p.type !== 'error') : [];
  const caseRoute = (c: Case) => (c.data as { route?: string } | undefined)?.route;
  const rows = routes
    .map((p) => ({ p, risk: risks.find((r) => r.path === p.path), rules: rules.filter((r) => r.page === p.path && !r.stale), cases: live.filter((f) => caseRoute(f.case) === p.path).map((f) => f.case.id) }))
    .sort((a, b) => (b.risk?.score ?? 0) - (a.risk?.score ?? 0) || a.p.path.localeCompare(b.p.path));
  const covered = rows.filter((r) => r.cases.length).length;
  const pct = routes.length ? Math.round((covered / routes.length) * 100) : 0;
  const unmapped = live.filter((f) => !caseRoute(f.case)).map((f) => f.case.id);
  const body = [
    `# Coverage plan: ${opts.app}`,
    '',
    `Routes discovered: ${routes.length}; covered by at least one case: ${covered} (${pct}%). Rules: ${rules.filter((r) => r.status === 'approved').length} approved, ${rules.filter((r) => r.status === 'proposed').length} proposed. Cases: ${live.length} active (${unmapped.length} not yet linked to a route).`,
    '',
    '## Risk-ranked routes',
    '',
    '| Rank | Route | Type | Risk | Impact | Rules (approved / proposed) | Cases | Techniques |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((r, i) => `| ${i + 1} | \`${r.p.path}\` | ${r.p.type} | ${r.risk?.score ?? '-'} | ${r.risk?.impact.join(', ') || '-'} | ${r.rules.filter((x) => x.status === 'approved').length} / ${r.rules.filter((x) => x.status === 'proposed').length} | ${r.cases.join(', ') || '**gap**'} | ${techniquesFor(r.rules, r.p).join(', ') || '-'} |`),
    '',
    '## Gaps and decisions needed',
    '',
    ...rows.filter((r) => !r.cases.length).map((r) => `- No case covers \`${r.p.path}\`.`),
    ...(rules.some((r) => r.status === 'proposed') ? [`- ${rules.filter((r) => r.status === 'proposed').length} rule hypotheses wait for a decision in \`model/business-rules.md\`.`] : []),
    ...(rules.some((r) => r.kind === 'ui-copy' && r.status === 'proposed') ? ['- UI-copy hypotheses need the analyst to turn them into testable rules or reject them.'] : []),
    ...(unmapped.length ? [`- Link imported cases to routes by setting \`data.route\` in the case files: ${unmapped.slice(0, 20).join(', ')}${unmapped.length > 20 ? ', …' : ''}`] : []),
    ...(model?.pages && Object.values(model.pages).some((p) => p.denied.length) ? ['- Destructive actions were seen but not exercised (delete, pay, log out); cover them in a mutable environment with synthetic data.'] : []),
    '',
  ].join('\n');
  const planFile = join(appDir, 'specs', 'coverage-plan.md');
  const prev = existsSync(planFile) ? readFileSync(planFile, 'utf8') : '';
  const prevBody = prev.replace(/^---[\s\S]*?---\n\n?/, '');
  // Approval survives only while the plan's content is unchanged.
  const status = prevBody === body && /^status: approved$/m.test(prev) ? 'approved' : 'proposed';
  writeIfChanged(planFile, `---\nstatus: ${status}\ngeneratedBy: qeh plan\n---\n\n${body}`);
  if (!model) warnings.push('no app model yet; the plan lists only cases (run "qeh discover" for routes and risks)');
  return {
    primitive: 'plan',
    status: warnings.length || status === 'proposed' ? 'warn' : 'ok',
    data: { routes: routes.length, covered, coveragePct: pct, drafted: written, planStatus: status },
    checks: [{ id: 'coverage', status: pct >= 80 ? 'ok' : 'warn', message: `${covered}/${routes.length} routes covered (${pct}%)` }, { id: 'plan', status: status === 'approved' ? 'ok' : 'warn', message: `specs/coverage-plan.md is ${status}${status === 'proposed' ? '; a person sets status: approved' : ''}` }],
    warnings,
    artifacts: [`apps/${opts.app}/specs/coverage-plan.md`],
  };
}

