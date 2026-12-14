#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Command, Option } from 'commander';
import { findWorkspaceRoot, listApps, loadAppConfig } from './config/load.ts';
import { doctor } from './commands/doctor.ts';
import { guardScan, guardTarget, type Action } from './commands/guard.ts';
import { installedPlaywright } from './commands/doctor.ts';
import { compileGate } from './commands/gate.ts';
import { postEditHook, preBashHook, preEditHook, preNavigateHook } from './commands/hook.ts';
import { addLesson, lessonsContext, loadLessons } from './commands/lessons.ts';
import { allGates, isolationGate, recordReview, reviewGate, stabilityGate, staticGate } from './commands/gates.ts';
import { DEFAULT_URL, HARNESS_ROOT, init, scaffoldApp } from './commands/init.ts';
import { run } from './commands/run.ts';
import { authLogin } from './commands/auth.ts';
import { emit, type PrimitiveResult } from './core/result.ts';
import { approve, ask, canAsk, record } from './core/needs.ts';
import { syncAgents } from './kb/agents.ts';
import { buildAgents } from './agents/build.ts';
import { refresh } from './kb/refresh.ts';
import { search } from './kb/search.ts';
import { kbStatus } from './kb/status.ts';
import { verifyPatterns } from './kb/verify.ts';
import { serveMcp } from './mcp/server.ts';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { acceptIntoBaseline } from './scopes/accessibility.ts';
import { ciGenerate, ciValidate } from './ci/ci.ts';
import { mergeShards } from './commands/run.ts';
import { healBundle, healCheck, healPr } from './heal/heal.ts';
import { fileDefect, syncTestRail } from './sync/sync.ts';
import { triage } from './triage/triage.ts';
import { logPrimitive, logToolCall } from './core/log.ts';
import { recordLock, upgrade } from './upgrade/upgrade.ts';
import { catalog, seed, sweep } from './data/data.ts';
import { diffResults, listResults, pruneResults } from './results/results.ts';
import { AUDIT_SCOPES, audit, type AuditScope } from './scopes/audit.ts';
import { join } from 'node:path';
import { planFromSpec } from './api/generate.ts';
import { stopFile } from './discover/crawl.ts';
import { discover, loadRules, setRuleStatus } from './discover/discover.ts';
import { plan } from './plan/plan.ts';
import { loadCases } from './cases/schema.ts';
import { importCases } from './importer/import.ts';
import { render } from './render/render.ts';

const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const program = new Command('qeh').version(version).description('AI QE Harness core primitives');
program.option('--json', 'print the structured result as JSON');
program.option('--approve <id...>', 'approvals a person has already given (ids from a BLOCKED result)');

const asJson = () => !!program.opts().json;

function workspace(): string {
  const root = findWorkspaceRoot();
  if (!root) throw new Error('not inside a QE workspace (no qe.config.ts found); run "qeh init" first');
  return root;
}

async function action(fn: () => Promise<PrimitiveResult> | PrimitiveResult, name: string): Promise<void> {
  const t0 = Date.now();
  let result: PrimitiveResult;
  const root0 = findWorkspaceRoot();
  const given: string[] = program.opts().approve ?? [];
  approve(given);
  for (const id of given) record(root0, id, name, process.env.QEH_VIA ?? 'flag');
  // A BLOCKED command changed nothing yet: ask for what it needs and run it again (core/needs.ts).
  for (let attempt = 0; ; attempt++) {
    try {
      result = await fn();
    } catch (e) {
      result = { primitive: name, status: 'fail', errors: [(e as Error).message] };
    }
    if (!result.needs?.length || attempt >= 5 || !canAsk(asJson())) break;
    if (!(await ask(root0, result))) {
      result = { ...result, errors: [...(result.errors ?? []), 'stopped: a required input or approval was not given'] };
      break;
    }
  }
  emit(result, asJson());
  // Every primitive run leaves one structured, redacted log line in the workspace (NFR-OBS-01).
  const root = findWorkspaceRoot();
  if (root) logPrimitive(root, result, Date.now() - t0, process.argv.slice(2));
}

const envClass = new Option('--env-class <class>', 'environment class').choices(['local', 'non-prod', 'production']).default('non-prod');
const style = new Option('--style <style>', 'output style').choices(['playwright', 'gherkin', 'both']).default('playwright');

program
  .command('init [dir]')
  .description('scaffold a QE workspace in an empty folder')
  .option('--app <name>', 'first application name', 'app')
  .option('--url <url>', 'base URL of the application under test', DEFAULT_URL)
  .option('--env <name>', 'environment name', 'staging')
  .addOption(envClass)
  .addOption(style)
  .option('--playwright-version <version>', 'pin a specific @playwright/test version')
  .option('--skip-install', 'do not run npm install or download browsers')
  .option('--force', 'scaffold into a non-empty folder without overwriting user files')
  .option('--no-kb', 'do not build the knowledge base')
  .option('--core <spec>', 'npm spec for the harness package in the workspace (default: this checkout, the ~/.qeh tarball, or the published version)')
  .action((dir: string | undefined, o) =>
    action(async () => {
      const result = init(dir ?? '.', {
        app: o.app, url: o.url, envName: o.env, envClass: o.envClass, style: o.style,
        playwrightVersion: o.playwrightVersion, install: !o.skipInstall, force: !!o.force, ...(o.core ? { core: o.core } : {}),
      });
      if (result.status === 'fail') return result;
      if (o.skipInstall || !o.kb) {
        const built = await buildAgents(result.data!.workspace);
        return { ...result, warnings: [...(result.warnings ?? []), ...(built.warnings ?? [])] };
      }
      const kbResult = await refresh(result.data!.workspace);
      const warnings = [...(result.warnings ?? []), ...(kbResult.warnings ?? []), ...(kbResult.errors ?? [])];
      return { ...result, status: kbResult.status === 'fail' ? 'warn' : warnings.length ? 'warn' : result.status, warnings, data: { ...result.data!, kb: kbResult.data } };
    }, 'init'));

const app = program.command('app').description('manage applications in the workspace');
app
  .command('add <name>')
  .requiredOption('--url <url>', 'base URL of the application under test')
  .option('--env <name>', 'environment name', 'staging')
  .addOption(envClass)
  .addOption(style)
  .action((name: string, o) =>
    action(() => {
      const root = workspace();
      const files = scaffoldApp(root, { app: name, url: o.url, envName: o.env, envClass: o.envClass, style: o.style, force: false });
      recordLock(root);
      return { primitive: 'app add', status: 'ok', artifacts: files.map((f) => f.slice(root.length + 1)) };
    }, 'app add'));
app.command('list').action(() => action(() => ({ primitive: 'app list', status: 'ok', data: listApps(workspace()) }), 'app list'));

program.command('doctor').description('validate tools, config, layout and secrets').action(() => action(() => doctor(workspace()), 'doctor'));

const guard = program.command('guard').description('safety checks that run before anything touches a target');
guard
  .command('scan')
  .description('scan the workspace, or staged files, for literal secrets')
  .option('--staged', 'only scan files staged for commit')
  .action((o) => action(() => guardScan(workspace(), !!o.staged), 'guard scan'));
guard
  .command('target <app> <url>')
  .description('check a URL and action against the allowlist and environment class')
  .option('--env <name>', 'environment name')
  .addOption(new Option('--action <action>', 'intended action').choices(['navigate', 'submit', 'discover', 'security-passive', 'security-active', 'load']).default('navigate'))
  .action((appName: string, url: string, o) =>
    action(async () => {
      const cfg = await loadAppConfig(workspace(), appName, { env: o.env });
      return guardTarget(cfg, cfg.defaultEnvironment, url, o.action as Action);
    }, 'guard target'));

program
  .command('run')
  .description('run tests for an application (wraps Playwright Test)')
  .requiredOption('--app <name>', 'application to run')
  .option('--env <name>', 'environment (defaults to the app default)')
  .option('--profile <name>', 'named profile: smoke, pr, regression, nightly, audit or user-defined')
  .addOption(new Option('--style <style>', 'override the configured style for this run').choices(['playwright', 'gherkin', 'both']))
  .option('--project <name...>', 'Playwright projects (browsers or devices)')
  .option('--grep <regex>', 'only tests whose title matches')
  .option('--shard <i/n>', 'run one shard, for example 1/4')
  .option('--repeat-each <n>', 'repeat each test n times', (v) => Number(v))
  .option('--shuffle [seed]', 'run in a random order; pass the printed seed to reproduce it')
  .option('--impact [base]', 'also run the cases affected by changes since the base ref (default origin/main)')
  .option('--interactive', 'sign in by hand when a role has no working session (push/SMS MFA, SSO)')
  .allowExcessArguments(true)
  .action((o, cmd: Command) =>
    action(() => run(workspace(), {
      app: o.app, env: o.env, style: o.style, profile: o.profile, project: o.project, grep: o.grep, shard: o.shard,
      repeatEach: o.repeatEach, impact: o.impact ? (typeof o.impact === 'string' ? o.impact : 'origin/main') : undefined, shuffle: o.shuffle, interactive: !!o.interactive, extra: cmd.args,
    }), 'run'));

program
  .command('import <file>')
  .description('import test cases (TestRail CSV/XLSX/XML, generic CSV/XLSX, JSON) as canonical cases; dry run by default')
  .requiredOption('--app <name>', 'application')
  .option('--mapping <file>', 'mapping file (default: inputs/<file>.mapping.yaml)')
  .option('--suite <name>', 'suite folder under cases/ (default: file name)')
  .option('--apply', 'write the cases (needs an approved mapping)')
  .option('--approve-mapping', 'record approval of the proposed mapping and apply')
  .option('--section <prefix...>', 'only cases whose section path starts with this')
  .option('--priority <p...>', 'only these priorities: critical, high, medium, low')
  .option('--ids <id...>', 'only these source or canonical IDs')
  .option('--tag <tag...>', 'only cases with one of these tags')
  .action((file: string, o) =>
    action(() => {
      const select = o.section || o.priority || o.ids || o.tag ? { sections: o.section, priorities: o.priority, ids: o.ids, tags: o.tag } : undefined;
      return importCases(workspace(), { app: o.app, file, mapping: o.mapping, suite: o.suite, apply: !!(o.apply || o.approveMapping), approveMapping: !!o.approveMapping, select });
    }, 'import'));

program
  .command('render')
  .description('render canonical cases as Playwright specs and/or Gherkin features')
  .requiredOption('--app <name>', 'application')
  .addOption(new Option('--style <style>', 'override the configured style').choices(['playwright', 'gherkin', 'both']))
  .option('--suite <name>', 'only this suite')
  .option('--check', 'report what would change without writing (exit 1 if anything would change)')
  .action((o) =>
    action(async () => {
      const r = await render(workspace(), { app: o.app, style: o.style, suite: o.suite, check: !!o.check });
      if (o.check && r.data && (r.data.written.length || r.data.removed.length)) return { ...r, status: 'fail', errors: ['rendered tests are out of date with the cases; run "qeh render"'] };
      return r;
    }, 'render'));

const cases = program.command('cases').description('canonical test cases');
cases
  .command('list')
  .requiredOption('--app <name>', 'application')
  .option('--status <status>', 'filter by status')
  .action((o) =>
    action(() => {
      const { cases: all, errors } = loadCases(join(workspace(), 'apps', o.app, 'cases'));
      const rows = all.filter((f) => !o.status || f.case.status === o.status).map((f) => ({ id: f.case.id, status: f.case.status, priority: f.case.priority, title: f.case.title, path: f.path }));
      if (!asJson()) for (const r of rows) process.stdout.write(`${r.id.padEnd(12)} ${r.status.padEnd(20)} ${r.priority.padEnd(9)} ${r.title}\n`);
      return { primitive: 'cases list', status: errors.length ? 'fail' : 'ok', data: asJson() ? rows : { count: rows.length }, errors };
    }, 'cases list'));
cases
  .command('validate')
  .requiredOption('--app <name>', 'application')
  .action((o) =>
    action(() => {
      const { cases: all, errors } = loadCases(join(workspace(), 'apps', o.app, 'cases'));
      return { primitive: 'cases validate', status: errors.length ? 'fail' : 'ok', data: { valid: all.length }, errors };
    }, 'cases validate'));

program
  .command('discover')
  .description('crawl an application as each role and build the app model, API inventory, rule hypotheses and risk map')
  .requiredOption('--app <name>', 'application')
  .option('--env <name>', 'environment')
  .option('--role <role...>', 'roles to sign in as (default: discovery.roles or all roles)')
  .option('--max-pages <n>', 'page budget per role', (v) => Number(v))
  .option('--depth <n>', 'link depth', (v) => Number(v))
  .option('--minutes <n>', 'time budget per role', (v) => Number(v))
  .option('--interactive', 'sign in by hand once in a visible browser (SSO, MFA without a TOTP secret)')
  .option('--headed', 'show the browser while crawling')
  .action((o) => action(() => discover(workspace(), { app: o.app, env: o.env, roles: o.role, maxPages: o.maxPages, depth: o.depth, minutes: o.minutes, interactive: !!o.interactive, headed: !!o.headed }), 'discover'));

const auth = program.command('auth').description('stored sign-in sessions per role');
auth
  .command('login')
  .description('sign in by hand in a visible browser and save the session (push/SMS MFA, SSO)')
  .requiredOption('--app <name>', 'application')
  .option('--env <name>', 'environment')
  .requiredOption('--role <role...>', 'roles to sign in as')
  .action((o) => action(() => authLogin(workspace(), { app: o.app, env: o.env, roles: o.role }), 'auth login'));

program
  .command('stop')
  .description('kill switch: running discovery stops at the next step (NFR-SAF-03)')
  .action(() => action(() => {
    const root = workspace();
    mkdirSync(join(root, '.qeh'), { recursive: true });
    writeFileSync(stopFile(root), new Date().toISOString());
    return { primitive: 'stop', status: 'ok', data: { file: '.qeh/stop' } };
  }, 'stop'));

const rules = program.command('rules').description('business-rule hypotheses');
rules
  .command('list')
  .requiredOption('--app <name>', 'application')
  .option('--status <status>', 'proposed, approved, rejected or defect-suspected')
  .action((o) => action(() => {
    const list = loadRules(workspace(), o.app).filter((r) => !o.status || r.status === o.status);
    if (!asJson()) for (const r of list) process.stdout.write(`${r.id}  ${r.status.padEnd(16)} ${r.confidence.padEnd(6)} ${r.statement}\n`);
    return { primitive: 'rules list', status: 'ok', data: asJson() ? list : { count: list.length } };
  }, 'rules list'));
rules
  .command('set <ids...>')
  .description('record a decision on rule hypotheses (the human gate for inferred rules)')
  .requiredOption('--app <name>', 'application')
  .addOption(new Option('--status <status>', 'decision').choices(['approved', 'rejected', 'defect-suspected', 'proposed']).makeOptionMandatory())
  .requiredOption('--by <who>', 'human:<name> (agent:qe-analyst may only mark defect-suspected or proposed)')
  .action((ids: string[], o) => action(() => setRuleStatus(workspace(), o.app, ids, o.status, o.by), 'rules set'));

program
  .command('plan')
  .description('risk-ranked coverage plan; draft cases from approved rules or generate API cases from an OpenAPI spec')
  .requiredOption('--app <name>', 'application')
  .option('--draft-cases', 'draft canonical cases from approved business rules')
  .option('--characterization', 'with --draft-cases, also draft cases for rules not yet approved (tagged @characterization)')
  .option('--from-spec [spec]', 'generate API cases from OpenAPI (default: inputs.api.openapi or the inferred spec)')
  .action((o) => action(async () => {
    const root = workspace();
    if (o.fromSpec) return planFromSpec(root, o.app, typeof o.fromSpec === 'string' ? o.fromSpec : undefined);
    return plan(root, { app: o.app, draftCases: !!o.draftCases, characterization: !!o.characterization });
  }, 'plan'));

program
  .command('audit')
  .description('read-only audit: performance, accessibility, compatibility, visual and security verdicts with evidence')
  .requiredOption('--app <name>', 'application')
  .option('--env <name>', 'environment')
  .option('--scopes <scopes>', `comma-separated: ${AUDIT_SCOPES.join(', ')} (default: enabled scopes)`)
  .option('--grep <regex>', 'compatibility: only these functional tests')
  .option('--update-baselines', 'visual: write new baselines (review them in a pull request)')
  .action((o) => action(() => {
    const scopes = o.scopes ? String(o.scopes).split(',').map((s) => s.trim()) : undefined;
    const bad = scopes?.filter((s) => !(AUDIT_SCOPES as readonly string[]).includes(s));
    if (bad?.length) throw new Error(`unknown scope(s): ${bad.join(', ')}`);
    return audit(workspace(), { app: o.app, env: o.env, scopes: scopes as AuditScope[] | undefined, updateBaselines: !!o.updateBaselines, grep: o.grep });
  }, 'audit'));

program
  .command('a11y-accept')
  .description('accept the current accessibility violations of a run into the baseline, with an owner and an expiry date')
  .requiredOption('--app <name>', 'application')
  .requiredOption('--run <runId>', 'audit run whose accessibility findings to accept')
  .option('--env <name>', 'environment of the run')
  .requiredOption('--owner <who>', 'person responsible for fixing them')
  .requiredOption('--expires <date>', 'YYYY-MM-DD after which they count again')
  .requiredOption('--reason <text>', 'why they are accepted for now')
  .action((o) => action(async () => {
    const root = workspace();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.expires)) throw new Error('--expires must be YYYY-MM-DD');
    const cfg = await loadAppConfig(root, o.app, { env: o.env });
    const file = join(root, 'apps', o.app, 'results', cfg.defaultEnvironment, o.run, 'accessibility', 'findings.json');
    if (!existsSync(file)) throw new Error(`no accessibility findings for run ${o.run}`);
    const added = acceptIntoBaseline(join(root, 'apps', o.app, cfg.scopes.accessibility.baseline), JSON.parse(readFileSync(file, 'utf8')), o.owner, o.expires, o.reason);
    return { primitive: 'a11y-accept', status: 'ok', data: { added }, warnings: ['commit the baseline change through a pull request so the acceptance is reviewed'] };
  }, 'a11y-accept'));

program
  .command('upgrade')
  .description('move the workspace to the installed harness version (migrations, unedited scaffold files, settings)')
  .option('--dry-run', 'only report what would change')
  .action((o) => action(() => upgrade(workspace(), !!o.dryRun), 'upgrade'));

const data = program.command('data').description('test data: sweep leftovers, seed and reset, catalog');
data.command('sweep').description('remove qeh-named leftovers older than data.olderThanHours through the API')
  .requiredOption('--app <name>', 'application').option('--older-than <hours>', 'age in hours', (v) => Number(v)).option('--dry-run', 'only report what would be removed')
  .action((o) => action(() => sweep(workspace(), o.app, { olderThanHours: o.olderThan, dryRun: !!o.dryRun }), 'data sweep'));
data.command('seed <name>').description('run data/seeds/<name>.json|yaml (use "reset" for a reset)').requiredOption('--app <name>', 'application')
  .action((name: string, o) => action(() => seed(workspace(), o.app, name), 'data seed'));
data.command('catalog').description('list datasets, owners, expiry and the tests that use them').requiredOption('--app <name>', 'application')
  .action((o) => action(() => catalog(workspace(), o.app), 'data catalog'));

const tri = program.command('triage').description('classify failures, group root causes, draft defects, track flakes');
tri
  .option('--app <name>', 'application')
  .option('--env <name>', 'environment whose results to read (default: the app default)')
  .option('--run <runId>', 'run to triage (default: latest)')
  .option('--flake-window <n>', 'runs to compute flake rates over', (v) => Number(v), 20)
  .option('--flake-threshold <ratio>', 'flake rate that proposes quarantine', (v) => Number(v), 0.1)
  .action((o) => action(() => {
    if (!o.app) throw new Error('--app is required');
    return triage(workspace(), { app: o.app, env: o.env, run: o.run, flakeWindow: o.flakeWindow, flakeThreshold: o.flakeThreshold });
  }, 'triage'));
program
  .command('triage-file')
  .description('file a triaged defect to GitHub Issues or Jira after review (dry run without --send)')
  .requiredOption('--app <name>', 'application')
  .option('--env <name>', 'environment whose results to read')
  .requiredOption('--group <id>', 'triage group ID, e.g. G-1a2b3c4d')
  .addOption(new Option('--to <tracker>', 'tracker').choices(['github', 'jira']).makeOptionMandatory())
  .option('--run <runId>', 'run (default: latest)')
  .option('--send', 'actually file it (the approval)')
  .action((o) => action(() => fileDefect(workspace(), o.app, { env: o.env, run: o.run, group: o.group, to: o.to, send: !!o.send }), 'triage file'));

const heal = program.command('heal').description('healing primitives for the healer agent');
heal
  .command('bundle')
  .description('gather the evidence for healing one failing case')
  .requiredOption('--app <name>', 'application')
  .requiredOption('--case <id>', 'failing case ID')
  .option('--env <name>', 'environment whose results to read')
  .option('--run <runId>', 'run (default: latest)')
  .action((o) => action(() => healBundle(workspace(), o.app, o.run, o.case, o.env), 'heal bundle'));
heal
  .command('check')
  .description('verify a patch stays within the allowed changes (no weakened assertions, retries, timeouts or skips)')
  .requiredOption('--app <name>', 'application')
  .option('--base <ref>', 'git ref to compare with', 'HEAD')
  .action((o) => action(() => healCheck(workspace(), o.app, o.base), 'heal check'));
heal
  .command('pr')
  .description('deliver a checked heal on a branch and open a pull request (at most three attempts per case)')
  .requiredOption('--app <name>', 'application')
  .requiredOption('--case <id>', 'case ID')
  .requiredOption('--reason <text>', 'root cause in one sentence')
  .action((o) => action(() => healPr(workspace(), o.app, o.case, o.reason), 'heal pr'));

const results = program.command('results').description('results across runs');
results.command('list').requiredOption('--app <name>', 'application').option('--limit <n>', 'entries', (v) => Number(v), 20)
  .action((o) => action(() => listResults(workspace(), o.app, o.limit), 'results list'));
results.command('prune').description('remove raw artifacts beyond the retention (history is kept)').requiredOption('--app <name>', 'application').option('--keep <n>', 'runs to keep (default: results.keepRuns)', (v) => Number(v))
  .action((o) => action(() => pruneResults(workspace(), o.app, o.keep), 'results prune'));
results.command('diff [base] [head]').description('compare two functional runs (default: the last two)').requiredOption('--app <name>', 'application')
  .action((base: string | undefined, head: string | undefined, o) => action(() => diffResults(workspace(), o.app, base, head), 'results diff'));
results
  .command('merge')
  .description('merge sharded blob reports into one report and summary')
  .requiredOption('--app <name>', 'application')
  .requiredOption('--from <dir>', 'folder with the shards\' blob zip files')
  .action((o) => action(() => mergeShards(workspace(), o.app, o.from), 'results merge'));

const ci = program.command('ci').description('CI pipelines');
const providers = new Option('--provider <provider...>', 'github, gitlab and/or jenkins (default: ci.providers)').choices(['github', 'gitlab', 'jenkins']);
ci.command('generate').addOption(providers).action((o) => action(async () => ciGenerate(workspace(), o.provider ?? (await ciProviders())), 'ci generate'));
ci.command('validate').addOption(providers).action((o) => action(async () => ciValidate(workspace(), o.provider ?? (await ciProviders())), 'ci validate'));

const sync = program.command('sync').description('exchange results with trackers (dry run without --send)');
sync
  .command('testrail')
  .requiredOption('--app <name>', 'application')
  .requiredOption('--testrail-run <id>', 'TestRail run ID', (v) => Number(v))
  .option('--env <name>', 'environment whose results to send')
  .option('--run <runId>', 'qeh run (default: latest)')
  .option('--send', 'actually send (the approval)')
  .action((o) => action(() => syncTestRail(workspace(), o.app, { env: o.env, run: o.run, testrailRun: o.testrailRun, send: !!o.send }), 'sync testrail'));

// Workspace-level commands combine every app's settings: CI providers are unioned, the knowledge base
// takes the strictest policy (the shortest age limit, strict if any app is strict).
async function allAppConfigs() {
  const root = workspace();
  const apps = listApps(root);
  if (!apps.length) throw new Error('no applications under apps/');
  return Promise.all(apps.map((a) => loadAppConfig(root, a)));
}
const ciProviders = async () => [...new Set((await allAppConfigs()).flatMap((c) => c.ci.providers))];

const kb = program.command('kb').description('version-matched Playwright knowledge base');
kb
  .command('refresh')
  .description('build or refresh the knowledge base for the installed Playwright version')
  .option('--offline', 'rebuild from local sources only (types, patterns, cached docs)')
  .option('--pr', 'commit the refresh on a branch and open a pull request')
  .option('--no-agents', 'skip the Playwright agent-definition sync')
  .action((o) => action(() => refresh(workspace(), { offline: !!o.offline, pr: !!o.pr, agents: o.agents }), 'kb refresh'));
kb
  .command('search <query...>')
  .description('search docs, API surface, release notes and verified patterns')
  .option('--limit <n>', 'maximum hits', (v) => Number(v), 5)
  .option('--kind <kind>', 'docs, types, release-notes, pattern or cheatsheet')
  .action((query: string[], o) =>
    action(() => {
      const res = search(workspace(), query.join(' '), { limit: o.limit, kind: o.kind });
      if (!asJson()) {
        for (const h of res.hits) process.stdout.write(`\n## ${h.heading}  [${h.kind}, trust ${h.trust}, score ${h.score}]\n${h.url}\n\n${h.snippet}\n`);
      }
      return { primitive: 'kb search', status: res.hits.length ? 'ok' : 'warn', data: asJson() ? res : undefined, warnings: res.hits.length ? [] : ['no hits'] };
    }, 'kb search'));
kb
  .command('status')
  .description('report knowledge base version and age; fails in strict mode when stale or mismatched')
  .option('--strict', 'treat a stale or mismatched knowledge base as a failure')
  .option('--max-age-days <n>', 'age limit (default: kb.maxAgeDays, 14)', (v) => Number(v))
  .action((o) =>
    action(async () => {
      const kbs = (await allAppConfigs().catch(() => [])).map((c) => c.kb);
      const s = kbStatus(workspace(), { maxAgeDays: o.maxAgeDays ?? (kbs.length ? Math.min(...kbs.map((k) => k.maxAgeDays)) : 14), strict: !!o.strict || kbs.some((k) => k.strict) });
      return { primitive: 'kb status', status: s.status, data: s, checks: [{ id: 'kb', status: s.status, message: s.message }] };
    }, 'kb status'));
kb.command('verify').description('type-check and run every verified pattern').action(() => action(() => verifyPatterns(workspace()), 'kb verify'));
kb
  .command('sync-agents')
  .description('regenerate Playwright agent definitions and merge them')
  .action(() =>
    action(() => {
      const root = workspace();
      const version = installedPlaywright(root);
      if (!version) throw new Error('@playwright/test is not installed');
      const data = syncAgents(root, version);
      return { primitive: 'kb sync-agents', status: 'ok', data };
    }, 'kb sync-agents'));

program.command('agents').description('install harness agents, skills and slash commands into .claude/')
  .command('build').description('compose qe-* agents from Playwright upstream copies and overlays; apply the model policy')
  .action(() => action(() => buildAgents(workspace()), 'agents build'));

const gate = program.command('gate').description('quality gates for generated tests');
gate
  .command('compile')
  .description('G1 and G9: type-check against installed Playwright declarations and reject deprecated APIs')
  .option('--app <name>', 'limit to one application')
  .option('--files <files...>', 'limit to these files')
  .action((o) => action(() => compileGate(workspace(), { app: o.app, files: o.files }), 'gate compile'));
gate
  .command('static')
  .description('G2 assertions, G3 forbidden patterns, G7 traceability')
  .requiredOption('--app <name>', 'application')
  .action((o) => action(() => staticGate(workspace(), o.app), 'gate static'));
gate
  .command('stability')
  .description('G4: repeated runs of the given cases all pass')
  .requiredOption('--app <name>', 'application')
  .requiredOption('--cases <ids...>', 'case IDs, e.g. TC-101')
  .option('--repeat <n>', 'repetitions', (v) => Number(v), 5)
  .action((o) => action(() => stabilityGate(workspace(), o.app, o.cases, o.repeat), 'gate stability'));
gate
  .command('isolation')
  .description('G5: each case alone in a seeded shuffled order, then all in parallel')
  .requiredOption('--app <name>', 'application')
  .requiredOption('--cases <ids...>', 'case IDs')
  .option('--seed <hex>', 'shuffle seed to reproduce an order')
  .action((o) => action(() => isolationGate(workspace(), o.app, o.cases, o.seed), 'gate isolation'));
gate
  .command('review')
  .description('G8: every step library, page object and fixture file has an accepting review of its current content')
  .requiredOption('--app <name>', 'application')
  .action((o) => action(() => reviewGate(workspace(), o.app), 'gate review'));
gate
  .command('all')
  .description('run G1, G2, G3, G7, G8, G9; with --cases also G4 and G5')
  .requiredOption('--app <name>', 'application')
  .option('--cases <ids...>', 'new or changed case IDs for the run-based gates')
  .action((o) => action(() => allGates(workspace(), o.app, o.cases), 'gate all'));

program
  .command('review <target>')
  .description('record a review verdict for a test file (gate G8)')
  .requiredOption('--app <name>', 'application')
  .requiredOption('--verdict <verdict>', 'accept or reject')
  .requiredOption('--reviewer <who>', 'agent:qe-reviewer or human:<name>')
  .option('--notes <text>', 'reasons, required for reject', '')
  .action((target: string, o) => action(() => recordReview(workspace(), o.app, target, o.verdict, o.reviewer, o.notes), 'review'));

program
  .command('mcp')
  .description('serve every qeh command, plus kb_search, kb_status and gate_compile, as MCP tools over stdio (Claude Code, Claude Desktop)')
  .option('--workspace <dir>', 'workspace folder (default: found from the current folder)')
  .action((o) => serveMcp(o.workspace ? (findWorkspaceRoot(o.workspace) ?? workspace()) : workspace(), version, program, fileURLToPath(import.meta.url)));

program
  .command('hook <event>', { hidden: true })
  .action(async (event: string) => {
    const root = findWorkspaceRoot() ?? process.cwd();
    if (event === 'pre-navigate') process.exitCode = await preNavigateHook(root);
    else if (event === 'pre-bash') process.exitCode = preBashHook(root);
    else if (event === 'pre-edit') process.exitCode = preEditHook(root);
    else if (event === 'post-edit') process.exitCode = postEditHook(root);
    else if (event === 'lessons') process.stdout.write(lessonsContext(root));
    else if (event === 'log') {
      try { logToolCall(root, JSON.parse(readFileSync(0, 'utf8'))); } catch { /* never block the agent */ }
    }
    else throw new Error(`unknown hook ${event}`);
  });

const lessons = program.command('lessons').description('corrections from the team that every agent reuses (lessons.md)');
lessons
  .command('add <text...>')
  .description('record a correction the person gave, in their words')
  .option('--scope <agents>', 'agent name(s), comma separated, or "all"', 'all')
  .action((text: string[], o) => action(() => addLesson(workspace(), text.join(' '), o.scope), 'lessons add'));
lessons
  .command('list')
  .option('--agent <name>', 'only lessons that apply to this agent')
  .action((o) => action(() => {
    const list = loadLessons(workspace()).filter((l) => !o.agent || l.scope === 'all' || l.scope.split(/,\s*/).includes(o.agent));
    if (!asJson()) for (const l of list) process.stdout.write(`${l.id}  ${l.date}  ${l.scope.padEnd(14)} ${l.text}
`);
    return { primitive: 'lessons list', status: 'ok', data: asJson() ? list : { count: list.length } };
  }, 'lessons list'));

program.command('where', { hidden: true }).action(() => console.log(HARNESS_ROOT));

await program.parseAsync();
