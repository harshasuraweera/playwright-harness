# AI QE Harness user guide

<!-- nav -->
[README](../README.md) · **User guide** · [Using with Claude](claude-guide.md) · [Command reference](commands.md) · [Requirements](requirements-specification.md) · [Changelog](../CHANGELOG.md) · [Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md)
<!-- /nav -->

This guide takes you from an empty folder to a maintained, CI-integrated test suite, and explains every `qeh` command on the way. Part 1 is the end-to-end walkthrough; Part 2 is the command reference; Part 3 covers configuration and file formats.

Everything Claude does in a workspace goes through the same `qeh` commands you can run yourself. You can drive the harness from Claude Code with the slash commands, or by hand from a terminal, or mix the two.

## Contents

<!-- toc -->
- [Part 1: End-to-end walkthrough](#part-1-end-to-end-walkthrough)
  - [1. Install the harness](#1-install-the-harness)
  - [2. Create a workspace](#2-create-a-workspace)
  - [3. Configure the application, environments and roles](#3-configure-the-application-environments-and-roles)
  - [4. Get test cases](#4-get-test-cases)
    - [4a. Import existing test cases (UC-1)](#4a-import-existing-test-cases-uc-1)
    - [4b. Discover an undocumented application (UC-2)](#4b-discover-an-undocumented-application-uc-2)
    - [4c. Generate API cases from a specification (UC-3)](#4c-generate-api-cases-from-a-specification-uc-3)
  - [5. Turn cases into tests](#5-turn-cases-into-tests)
    - [The step library](#the-step-library)
    - [Render](#render)
  - [6. Quality gates and reviews](#6-quality-gates-and-reviews)
  - [7. Run tests](#7-run-tests)
  - [8. Non-functional audits](#8-non-functional-audits)
  - [9. Triage, healing and defects](#9-triage-healing-and-defects)
  - [10. CI](#10-ci)
  - [11. Keep the workspace current](#11-keep-the-workspace-current)
- [Part 2: Command reference](#part-2-command-reference)
  - [Workspace](#workspace)
  - [Safety](#safety)
  - [Knowledge base](#knowledge-base)
  - [Intake and cases](#intake-and-cases)
  - [Tests](#tests)
  - [Scopes](#scopes)
  - [Results and data](#results-and-data)
  - [Maintenance and trackers](#maintenance-and-trackers)
  - [CI](#ci)
  - [Claude Code slash commands and agents](#claude-code-slash-commands-and-agents)
- [Part 3: Configuration and file formats](#part-3-configuration-and-file-formats)
  - [Configuration keys](#configuration-keys)
  - [Canonical case (`*.case.yaml`)](#canonical-case-caseyaml)
  - [Import mapping (`inputs/<file>.mapping.yaml`)](#import-mapping-inputsfilemappingyaml)
  - [Security scope file (`apps/<app>/security-scope.yaml`)](#security-scope-file-appsappsecurity-scopeyaml)
  - [Seed file (`apps/<app>/data/seeds/<name>.yaml`)](#seed-file-appsappdataseedsnameyaml)
- [Part 4: Troubleshooting](#part-4-troubleshooting)
<!-- /toc -->

---

# Part 1: End-to-end walkthrough

## 1. Install the harness

Prerequisites: Node.js 22.18 or later (24 recommended), Git, and Claude Code if you want the agents. Optional tools by scope: Docker, Rancher Desktop or nerdctl (for ZAP and k6 in containers), a local `k6` binary, and `gh`, `glab` or Jenkins CLI for tracker sync and CI validation.

The harness is the npm package `@harshasuraweera/playwright-harness`; its command is `qeh`. There is nothing to install globally: `npx` fetches it to create a workspace, and from then on each workspace has its own pinned copy.

```sh
npx --yes --package @harshasuraweera/playwright-harness qeh --version
```

To work from source instead, clone the repository, run `npm install` (the prepare script builds `dist/`), and use `node /path/to/playwright-harness/dist/cli.js` wherever this guide uses `npx --package @harshasuraweera/playwright-harness qeh`; see the README for `npm link` and packed-tarball installs.

Once a workspace exists, it depends on `@harshasuraweera/playwright-harness` and you run `npx qeh <command>` from inside it. Every command accepts the global `--json` flag, which prints the structured result (`primitive`, `status`, `checks`, `data`, `warnings`, `errors`) instead of the readable summary. Exit status is non-zero when the result status is `fail`.

## 2. Create a workspace

```sh
npx --yes --package @harshasuraweera/playwright-harness qeh init ~/qe/shop-qe --app shop --url https://staging.shop.example/ --env staging --env-class non-prod
cd ~/qe/shop-qe
npx qeh doctor
```

`init` creates the workspace layout, pins the current `@playwright/test`, runs `npm install`, downloads Chromium, builds the version-matched knowledge base, and installs the Claude Code agents, skills, slash commands, hooks and MCP server. It finishes with a seed test you can run immediately (`npx qeh run --app shop`). On a typical machine this takes one to two minutes.

The resulting layout:

| Path | Purpose |
| --- | --- |
| `qe.config.ts` | Workspace defaults shared by every application |
| `apps/<app>/app.config.ts` | The application profile: environments, roles, scopes, CI, policy |
| `apps/<app>/playwright.config.ts` | Generated Playwright configuration; reads the resolved app config |
| `apps/<app>/inputs/` | Source material: test case exports, mapping files, OpenAPI specs |
| `apps/<app>/cases/` | Canonical test cases, one YAML file per case (the source of truth) |
| `apps/<app>/model/` | Discovery output: app model, API inventory, rules, risk map, permissions |
| `apps/<app>/tests/` | Rendered tests (`e2e/`, `api/`, `features/`) and the hand-reviewed `steps/`, `pages/`, `fixtures/` |
| `apps/<app>/data/` | Test data seeds, resets and the data catalog |
| `apps/<app>/auth/` | Stored sessions per role (git-ignored) |
| `apps/<app>/results/` | Runs under `<env>/<run-id>/`, trend history under `history/` |
| `knowledge/` | The knowledge base: Playwright docs, API surface, release notes, verified patterns |
| `templates/` | Optional overrides for the renderer templates |
| `.claude/` | Agents, skills, commands, hooks and settings for Claude Code |
| `.env` | Secret values (git-ignored); copy from `.env.example` |
| `.qeh/logs/` | One structured, redacted log line per command and agent tool call |
| `qeh.lock.json` | Harness version and checksums of unedited scaffold files, used by `upgrade` |

Useful `init` options: `--style gherkin|both` for the output style, `--playwright-version` to pin a version, `--skip-install` to skip npm and browser downloads, `--no-kb` to skip the knowledge base, `--force` to scaffold into a non-empty folder without overwriting your files. Add more applications later with `npx qeh app add <name> --url <url>`.

In Claude Code, `/qe-init` performs the same steps and then walks you through configuration.

## 3. Configure the application, environments and roles

Edit `apps/<app>/app.config.ts`. A typical profile:

```ts
import { defineApp } from '@harshasuraweera/playwright-harness';

export default defineApp({
  name: 'shop',
  style: 'playwright',
  environments: {
    staging: { baseUrl: 'https://staging.shop.example/', class: 'non-prod', mutable: true, allowlist: ['cdn.shop.example'] },
    prod: { baseUrl: 'https://shop.example/', class: 'production' },
  },
  defaultEnvironment: 'staging',
  roles: {
    customer: { username: 'env:SHOP_CUSTOMER_USER', password: 'env:SHOP_CUSTOMER_PASS' },
    admin: { username: 'env:SHOP_ADMIN_USER', password: 'env:SHOP_ADMIN_PASS', totp: 'env:SHOP_ADMIN_TOTP' },
  },
  inputs: { api: { openapi: 'inputs/openapi.yaml' } },
  scopes: {
    api: { enabled: true },
    accessibility: { enabled: true },
    compatibility: { browsers: ['chromium', 'firefox', 'webkit'], devices: ['iPhone 15'] },
  },
  ci: { providers: ['github'], shards: 2 },
});
```

Then put the secret values in `.env`:

```sh
SHOP_CUSTOMER_USER=qa.customer@shop.example
SHOP_CUSTOMER_PASS=...
```

Rules that the harness enforces:

- Secrets are only ever `env:NAME` references in config. `guard scan` and the pre-commit hook reject literal secrets, and every log and artifact is redacted.
- Environment classes control what is allowed. `local` allows everything; `non-prod` allows submits only when `mutable: true`, and caps load; `production` is read-only (no submits, data changes, load or active security checks) and can never be mutable.
- Hosts are limited to the `baseUrl` host plus `allowlist`. Check a URL with `npx qeh guard target shop https://cdn.shop.example/x.js --action navigate`.

Configuration precedence, lowest to highest: harness defaults, `qe.config.ts`, `app.config.ts`, `QEH_*` environment variables (`QEH_ENV`, `QEH_STYLE`), then command-line flags. Run `npx qeh doctor` after every change; it validates the config, tools, layout, secrets and knowledge base.

## 4. Get test cases

There are three intake paths. They can be combined; all produce canonical cases in `apps/<app>/cases/`.

### 4a. Import existing test cases (UC-1)

Supported: TestRail CSV, XLSX and XML exports, generic CSV or XLSX spreadsheets, and JSON.

```sh
cp ~/Downloads/testrail-export.csv apps/shop/inputs/
npx qeh import apps/shop/inputs/testrail-export.csv --app shop
```

The first run is a dry run. It detects the format, proposes a column mapping in `inputs/testrail-export.mapping.yaml`, and writes `cases/<suite>/import-report.md`. Review the mapping (see Part 3), correct any field, and approve it:

```sh
npx qeh import apps/shop/inputs/testrail-export.csv --app shop --approve-mapping
# or set "approved: true" in the mapping file, then:
npx qeh import apps/shop/inputs/testrail-export.csv --app shop --apply
```

Each case becomes `cases/<suite>/<section>/TC-<id>-<slug>.case.yaml` with status `imported`. Cases whose steps are vague become `needs-clarification` and are listed in `cases/<suite>/clarifications.md`. Re-importing is diff-aware: unchanged cases are untouched, changed source rows update their cases, and missing rows are marked `removed`, never deleted. Narrow an import with `--section`, `--priority`, `--ids` or `--tag`, and set the suite folder with `--suite`.

Check the result:

```sh
npx qeh cases list --app shop
npx qeh cases list --app shop --status needs-clarification
npx qeh cases validate --app shop
```

In Claude Code: `/qe-import` (the `qe-importer` agent reviews the mapping and clarifications with you).

### 4b. Discover an undocumented application (UC-2)

```sh
npx qeh discover --app shop --role customer admin --max-pages 150 --minutes 10
```

Discovery signs in as each role (form login, optional TOTP; use `--interactive` for SSO or MFA without a secret), crawls within the allowlist and budgets, and never executes destructive actions. Press Ctrl+C or run `npx qeh stop` in another terminal to stop it at the next step. Results go to `apps/<app>/model/`:

- `app-model.json`: pages, forms, fields, actions and navigation.
- `api-inventory.json` and `inferred-openapi.yaml`: API calls observed while crawling.
- `permissions.md`: which role can open which page or call which endpoint.
- `rules/` and `business-rules.md`: business-rule hypotheses (`BR-0001`, ...) with evidence and confidence.
- `risk-map.json` and `risk-map.md`: pages and flows ranked by risk.

Every rule hypothesis is `proposed` until a person decides:

```sh
npx qeh rules list --app shop --status proposed
npx qeh rules set BR-0003 BR-0007 --app shop --status approved --by human:jane
npx qeh rules set BR-0011 --app shop --status defect-suspected --by human:jane
```

Approval and rejection need `human:<name>`; the `agent:qe-analyst` identity may only mark `defect-suspected` or `proposed`. Then draft cases from the approved rules:

```sh
npx qeh plan --app shop                 # risk-ranked coverage plan (model/coverage-plan.md)
npx qeh plan --app shop --draft-cases   # draft cases for approved rules
npx qeh plan --app shop --draft-cases --characterization   # also record current behaviour for undecided rules, tagged @characterization
```

Drafted cases have status `proposed`; review and set them to `approved` in the YAML (or through the planner agent). In Claude Code: `/qe-discover`, then `/qe-plan`.

### 4c. Generate API cases from a specification (UC-3)

```sh
npx qeh plan --app shop --from-spec inputs/openapi.yaml
npx qeh plan --app shop --from-spec       # uses inputs.api.openapi, or the spec inferred by discovery
```

OpenAPI 3 and Swagger 2 are supported. For each operation the harness writes a happy-path case with response schema validation, negative cases for required inputs, authorization cases per role, and a coverage report (`model/api-coverage.md`). Cross-user (ownership) cases are proposed for a person to confirm.

## 5. Turn cases into tests

Only cases with status `approved` or `imported` are rendered; `manual-only`, `needs-clarification` and `removed` are skipped.

### The step library

Tests are rendered from case steps, and each step text must match a step definition in `apps/<app>/tests/steps/*.steps.ts`. One definition serves both the Playwright and the Gherkin output:

```ts
import { expect } from '@playwright/test';
import { defineStep } from '@harshasuraweera/playwright-harness/steps';

export const addTodo = defineStep<[string]>('Add the todo {string}', async ({ page }, text) => {
  await page.getByPlaceholder('What needs to be done?').fill(text);
  await page.getByPlaceholder('What needs to be done?').press('Enter');
});
```

Step patterns use Cucumber expressions (`{string}`, `{int}`, `{float}`, `{word}`). The `qe-generator` agent writes missing steps using the knowledge base (`/qe-generate`), and `qe-reviewer` reviews them; you can also write them by hand.

### Render

```sh
npx qeh render --app shop                    # configured style
npx qeh render --app shop --style both       # Playwright specs and Gherkin features
npx qeh render --app shop --suite checkout   # one suite only
npx qeh render --app shop --check            # CI check: fails if rendered files are out of date
```

Rendering is deterministic: the same cases always produce byte-identical files. Each rendered file carries a hash header, so `render` refuses to overwrite a file you edited by hand and tells you so. Playwright specs go to `tests/e2e/`, API tests to `tests/api/`, and Gherkin features to `tests/features/`. Gherkin keywords follow `gherkin.language` (any Cucumber dialect, for example `de` or `fr`). To change the output shape, copy a template from the harness's `templates/` into the workspace `templates/` and edit it.

## 6. Quality gates and reviews

Generated code is accepted only when it passes the gates:

| Gate | Checks | Command |
| --- | --- | --- |
| G1, G9 | Type-checks against the installed Playwright declarations; rejects deprecated or removed APIs | `qeh gate compile [--app] [--files]` |
| G2, G3, G7 | Every test asserts something; no forbidden patterns (fixed sleeps, `force: true` without a stated reason, brittle positional or long XPath selectors, `.only`); every test traces to a case | `qeh gate static --app` |
| G4 | The given cases pass repeatedly (default 5 times) | `qeh gate stability --app --cases TC-101 TC-102 [--repeat 5]` |
| G5 | Each case passes alone, in a seeded shuffled order, and in parallel | `qeh gate isolation --app --cases ... [--seed]` |
| G8 | Every step library, page object and fixture file has an accepting review of its current content | `qeh gate review --app` |
| All | G1, G2, G3, G7, G8, G9, and G4 and G5 with `--cases` | `qeh gate all --app [--cases ...]` |

Record a review (G8):

```sh
npx qeh review apps/shop/tests/steps/cart.steps.ts --app shop --verdict accept --reviewer human:jane
npx qeh review apps/shop/tests/steps/cart.steps.ts --app shop --verdict reject --reviewer agent:qe-reviewer --notes "assertion checks text only"
```

A review is tied to the file's content hash, so any later edit needs a new review.

## 7. Run tests

```sh
npx qeh run --app shop                          # everything, default environment
npx qeh run --app shop --profile smoke          # tests tagged @smoke
npx qeh run --app shop --env prod --profile smoke
npx qeh run --app shop --project firefox webkit
npx qeh run --app shop --grep "checkout"
npx qeh run --app shop --shard 1/4
npx qeh run --app shop --repeat-each 3
npx qeh run --app shop --shuffle                # random order; the seed is printed and recorded
npx qeh run --app shop --shuffle 3f9a2c         # reproduce an order
npx qeh run --app shop --impact                 # smoke plus cases affected by changes since origin/main
npx qeh run --app shop --impact HEAD~5
npx qeh run --app shop -- --headed --debug      # anything after -- goes to Playwright
```

Built-in profiles: `smoke` and `pr` (`@smoke`), `regression` (`@smoke`, `@regression`), `nightly` (all tests), `audit` (performance, accessibility, security scopes). Define more under `profiles` in config.

`run` signs in each role once and stores its session in `auth/`, applies the environment's safety rules, and writes the run to `apps/<app>/results/<env>/<run-id>/`: `manifest.json` (versions, seed, profile, git commit), `functional/summary.json` and `summary.md`, the HTML report, and traces. Artifacts are scrubbed of secret values before they are kept or uploaded, including inside trace zips.

Sessions are reused for `auth.sessionHours` (12) and checked on a sign-in-only page before each run. For push, SMS or email MFA and SSO, capture a session by hand with `npx qeh auth login --app shop --role admin`, or pass `--interactive` to `run` to be prompted when a role's session is missing or dead. In CI a role without a working session fails the run; provide a recently captured `auth/<role>.json` as a protected file, or use a TOTP-enabled test account.

Work with results:

```sh
npx qeh results list --app shop --limit 10
npx qeh results diff --app shop                       # last two runs: new failures, fixes, duration changes
npx qeh results diff 20261201T0800Z-ab12 20261203T0800Z-cd34 --app shop
npx qeh results merge --app shop --from blob-reports  # merge sharded blob reports
npx qeh results prune --app shop --keep 20            # history is kept, raw artifacts removed
```

Test data:

```sh
npx qeh data seed baseline --app shop    # runs data/seeds/baseline.yaml
npx qeh data seed reset --app shop       # runs data/seeds/reset.yaml
npx qeh data sweep --app shop --dry-run  # lists qeh-named leftovers older than data.olderThanHours
npx qeh data sweep --app shop --older-than 12
npx qeh data catalog --app shop          # datasets, owners, expiry and the tests that use them
```

In Claude Code: `/qe-run`.

## 8. Non-functional audits

```sh
npx qeh audit --app shop                          # all enabled scopes
npx qeh audit --app shop --scopes performance,accessibility
npx qeh audit --app shop --scopes compatibility --grep checkout
npx qeh audit --app shop --scopes visual --update-baselines
```

Audits are read-only. Each scope writes `results/<env>/<run-id>/<scope>/summary.md`, `summary.json` and `findings.json`, using one shared result schema, and the per-scope `policy` decides whether findings fail the run or only warn. Audit pages come from `audit.pages`, or from the discovered model.

| Scope | What it does | Enable and tune |
| --- | --- | --- |
| `performance` | Lighthouse on each audit page, median of `runs`, for mobile and desktop; compares LCP, CLS, TBT and other budgets, with a tolerance band | `scopes.performance` |
| `load` | k6 load test against API endpoints and pages, with p95 and error-rate thresholds | `scopes.load` |
| `accessibility` | axe-core to the configured WCAG level, keyboard navigation, reflow at 320 px; known violations can be baselined | `scopes.accessibility` |
| `compatibility` | Functional tests across browsers and devices, and layout at breakpoints; browser-specific failures are compatibility defects | `scopes.compatibility` |
| `visual` | Screenshot comparison with baselines, masks and a pixel ratio limit | `scopes.visual` |
| `security` | Passive baseline: headers, cookies, CORS, mixed content, information disclosure, TLS, authorization and session checks; optional ZAP baseline scan; benign active probes only in `active` mode | `scopes.security` and a signed-off scope file |

Accessibility baseline: accept the current violations of a run, with an owner and an expiry, and commit the change through a pull request.

```sh
npx qeh a11y-accept --app shop --run 20261203T0800Z-cd34 --owner jane --expires 2027-03-31 --reason "legacy header, redesign in Q1"
```

Security requires `apps/<app>/security-scope.yaml`, signed off by a person (format in Part 3). Without it, or for a host it does not list, or outside its time window, the scope refuses to run. To add ZAP, set `scopes.security.zap.enabled: true`.

Load testing: set `scopes.load.enabled: true`, optionally `role`, `targets`, `vus`, `duration` and `thresholds`. It is refused in production-class environments and capped by `limits` (default 50 virtual users, 10 minutes) outside local environments. Findings: p95 or error rate over threshold is high, one endpoint over the p95 threshold is medium, and dropped iterations (the load generator was the limit) are low.

ZAP and k6 run with a local binary when one is installed, otherwise through Docker or nerdctl using the pinned images. A target on your own machine is reached from the container as `host.docker.internal`, so the application must listen on an address the container can reach (for example `0.0.0.0`, not only `127.0.0.1`).

In Claude Code: `/qe-audit` (the `qe-auditor` agent explains findings and proposes fixes, but never weakens budgets, baselines or policy).

## 9. Triage, healing and defects

After a failed run:

```sh
npx qeh triage --app shop                  # latest run
npx qeh triage --app shop --run 20261203T0800Z-cd34 --flake-window 20 --flake-threshold 0.1
```

Triage classifies each failure (product defect, test defect such as a changed locator, environment, data, or flaky), groups failures that share a root cause (`G-xxxxxxxx`), computes flake rates over the last runs and proposes quarantine above the threshold, and drafts a defect report for each product-defect group in the run's `triage.md` and `triage.json`. It reads the page snapshot at the moment of failure; low-confidence classifications are marked for the `qe-triager` agent.

File a reviewed defect (dry run without `--send`):

```sh
npx qeh triage-file --app shop --group G-1a2b3c4d --to github
npx qeh triage-file --app shop --group G-1a2b3c4d --to jira --send
```

Heal a broken test (test defects only, never product defects):

```sh
npx qeh heal bundle --app shop --case TC-205       # evidence: error, snapshot, trace, step code, history
# fix the step or page object (the qe-healer agent does this with /qe-heal)
npx qeh heal check --app shop                      # compare with HEAD; --base <ref> to compare with another ref
npx qeh heal pr --app shop --case TC-205 --reason "Checkout button renamed to Place order"
```

`heal check` refuses patches that weaken a test: removed or loosened assertions, assertions moved into try/catch, changed expected values, more retries or longer timeouts, `test.skip` or `fixme` without a ticket reference, or edits to rendered files instead of the step library or the case. `heal pr` commits the checked fix on a branch and opens a pull request; it allows at most three attempts per case, after which a person must look.

Report results to TestRail (dry run without `--send`):

```sh
npx qeh sync testrail --app shop --testrail-run 1234
npx qeh sync testrail --app shop --testrail-run 1234 --run 20261203T0800Z-cd34 --send
```

In Claude Code: `/qe-triage` and `/qe-heal`.

## 10. CI

```sh
npx qeh ci generate                          # providers from ci.providers
npx qeh ci generate --provider github gitlab jenkins
npx qeh ci validate --provider github
```

Generated pipelines run `doctor`, then the `pr` profile plus impact-selected cases on pull requests, `regression` on pushes to `ci.branch`, and the full suite on every configured browser nightly. Tests are sharded by `ci.shards`, the shard reports are merged, triage runs on the merged result and its summary is posted to the job, and the HTML report and summaries are kept as artifacts for `ci.retentionDays`. A weekly audit job runs the enabled scopes, and a weekly knowledge-base job opens a refresh pull request. On GitHub, an optional agents workflow (enabled with the repository variable `QEH_AGENT_JOBS=true`) lets the triager and healer act on failed runs by opening pull requests and issues only. Secrets come from the CI secret store under the same names as in `.env`.

| Provider | Files | Validation |
| --- | --- | --- |
| GitHub Actions | `.github/workflows/qeh-<app>-tests.yml`, `-audit.yml`, `-agents.yml`, `qeh-kb.yml` | Structural checks; `actionlint` if installed |
| GitLab CI | `.gitlab-ci.yml` including `ci/gitlab/qeh-<app>.yml` | Structural checks; `glab ci lint` if available |
| Jenkins | `Jenkinsfile` and `ci/jenkins/<app>.Jenkinsfile` | Structural checks; the declarative linter if configured |

A workspace in a subfolder of a larger repository is supported; paths and triggers are generated relative to the repository root. Customize a pipeline by copying its template from the harness's `ci-templates/` into the workspace's `ci/`.

## 11. Keep the workspace current

```sh
npx qeh kb status                 # version and age of the knowledge base
npx qeh kb status --strict        # fail when stale or mismatched (used in CI)
npx qeh kb refresh                # rebuild for the installed Playwright version
npx qeh kb refresh --pr           # commit the refresh on a branch and open a pull request
npx qeh kb refresh --offline      # local sources only
npx qeh kb verify                 # type-check and run every verified pattern
npx qeh kb search "toHaveScreenshot mask"
npx qeh kb search "locator filter" --kind docs --limit 3
npx qeh kb sync-agents            # regenerate Playwright agent definitions
npx qeh agents build              # recompose qe-* agents and apply the model policy
npx qeh upgrade --dry-run         # what a harness upgrade would change
npx qeh upgrade                   # apply migrations, update unedited scaffold files and settings
```

To upgrade Playwright: `npm install -D @playwright/test@<version>`, then `npx qeh kb refresh --pr`. The refresh records release notes and API changes, and `qeh gate compile` fails on any test that uses a removed API, so the pull request shows exactly what to fix. To upgrade the harness: `npm install -D @harshasuraweera/playwright-harness@latest`, then `npx qeh upgrade`. Files you edited are never overwritten; the report lists them so you can merge by hand. A workspace created before the harness was on npm depends on `@qeh/core`; run `npx --yes --package @harshasuraweera/playwright-harness@latest qeh upgrade` and then `npm install` to move it to the published package.

---

# Part 2: Command reference

Global: `qeh [--json] <command>`. `--version` prints the harness version. Commands that take `--app` need the application name under `apps/`. Commands that write to external systems (`triage-file`, `sync testrail`) are dry runs until you add `--send`.

### Workspace

| Command | Purpose | Options |
| --- | --- | --- |
| `init [dir]` | Scaffold a workspace in an empty folder | `--app <name>` (default `app`), `--url <url>`, `--env <name>` (default `staging`), `--env-class local\|non-prod\|production`, `--style playwright\|gherkin\|both`, `--playwright-version <v>`, `--skip-install`, `--force`, `--no-kb` |
| `app add <name>` | Add an application | `--url <url>` (required), `--env`, `--env-class`, `--style` |
| `app list` | List applications | |
| `doctor` | Validate tools, config, layout, secrets, knowledge base and harness version | |
| `upgrade` | Move the workspace to the installed harness version | `--dry-run` |
| `agents build` | Compose the qe-* agents and apply the model policy | |
| `stop` | Kill switch: running discovery stops at the next step | |
| `mcp` | Serve every `qeh` command as an MCP tool, plus `kb_search`, `kb_status` and `gate_compile`, over stdio (configured in `.mcp.json`) | `--workspace <dir>` |
| `lessons add <text...>` | Record a correction the team gave the agents in `lessons.md` | `--scope <agents>` (default `all`) |
| `lessons list` | List recorded lessons | `--agent <name>` |

### Safety

| Command | Purpose | Options |
| --- | --- | --- |
| `guard scan` | Find literal secrets in the workspace | `--staged` (only staged files; used by the commit hook) |
| `guard target <app> <url>` | Check a URL and an action against the allowlist and environment class | `--env <name>`, `--action navigate\|submit\|discover\|security-passive\|security-active\|load` |

### Knowledge base

| Command | Purpose | Options |
| --- | --- | --- |
| `kb refresh` | Build or refresh for the installed Playwright version | `--offline`, `--pr`, `--no-agents` |
| `kb search <query...>` | Search docs, API surface, release notes, patterns and the cheat sheet | `--limit <n>` (5), `--kind docs\|types\|release-notes\|pattern\|cheatsheet` |
| `kb status` | Version and age | `--strict`, `--max-age-days <n>` (14) |
| `kb verify` | Type-check and run every verified pattern | |
| `kb sync-agents` | Regenerate the Playwright agent definitions and merge overlays | |

### Intake and cases

| Command | Purpose | Options |
| --- | --- | --- |
| `import <file>` | Import cases; dry run by default | `--app` (required), `--mapping <file>`, `--suite <name>`, `--apply`, `--approve-mapping`, `--section <prefix...>`, `--priority <p...>`, `--ids <id...>`, `--tag <tag...>` |
| `cases list` | List cases | `--app` (required), `--status <status>` |
| `cases validate` | Validate every case file against the schema | `--app` (required) |
| `auth login` | Sign in by hand in a visible browser and save the session per role | `--app` (required), `--role <role...>` (required), `--env` |
| `discover` | Crawl as each role; build the model, API inventory, rules, risk map and permissions | `--app` (required), `--env`, `--role <role...>`, `--max-pages <n>`, `--depth <n>`, `--minutes <n>`, `--interactive`, `--headed` |
| `rules list` | List rule hypotheses | `--app` (required), `--status proposed\|approved\|rejected\|defect-suspected` |
| `rules set <ids...>` | Record a decision on rules | `--app`, `--status approved\|rejected\|defect-suspected\|proposed`, `--by human:<name>\|agent:<name>` (all required) |
| `plan` | Coverage plan; draft cases; API cases from a spec | `--app` (required), `--draft-cases`, `--characterization`, `--from-spec [spec]` |

### Tests

| Command | Purpose | Options |
| --- | --- | --- |
| `render` | Render cases to specs and features | `--app` (required), `--style`, `--suite <name>`, `--check` |
| `run` | Run tests (wraps Playwright Test) | `--app` (required), `--env`, `--profile`, `--style`, `--project <name...>`, `--grep <regex>`, `--shard <i/n>`, `--repeat-each <n>`, `--shuffle [seed]`, `--impact [base]`, `--interactive`, `-- <playwright args>` |
| `gate compile` | G1 and G9 | `--app`, `--files <files...>` |
| `gate static` | G2, G3 and G7 | `--app` (required) |
| `gate stability` | G4 | `--app`, `--cases <ids...>` (required), `--repeat <n>` (5) |
| `gate isolation` | G5 | `--app`, `--cases <ids...>` (required), `--seed <hex>` |
| `gate review` | G8 | `--app` (required) |
| `gate all` | All static gates; with `--cases` also G4 and G5 | `--app` (required), `--cases <ids...>` |
| `review <target>` | Record a review verdict for a file | `--app`, `--verdict accept\|reject`, `--reviewer agent:qe-reviewer\|human:<name>` (all required), `--notes <text>` (required for reject) |

### Scopes

| Command | Purpose | Options |
| --- | --- | --- |
| `audit` | Read-only non-functional audit | `--app` (required), `--env`, `--scopes <a,b>` (performance, accessibility, compatibility, visual, security, load), `--grep <regex>`, `--update-baselines` |
| `a11y-accept` | Accept a run's accessibility violations into the baseline | `--app`, `--run`, `--owner`, `--expires YYYY-MM-DD`, `--reason` (all required) |

### Results and data

| Command | Purpose | Options |
| --- | --- | --- |
| `results list` | Recent runs with status and counts | `--app` (required), `--limit <n>` (20) |
| `results diff [base] [head]` | Compare two functional runs (default: the last two) | `--app` (required) |
| `results merge` | Merge sharded blob reports | `--app`, `--from <dir>` (required) |
| `results prune` | Remove raw artifacts beyond retention; keep history | `--app` (required), `--keep <n>` |
| `data seed <name>` | Run `data/seeds/<name>.json\|yaml` (`reset` for a reset) | `--app` (required) |
| `data sweep` | Delete qeh-named leftovers through the API | `--app` (required), `--older-than <hours>`, `--dry-run` |
| `data catalog` | Datasets, owners, expiry and the tests that use them | `--app` (required) |

### Maintenance and trackers

| Command | Purpose | Options |
| --- | --- | --- |
| `triage` | Classify failures, group root causes, draft defects, track flakes | `--app` (required), `--run`, `--flake-window <n>` (20), `--flake-threshold <ratio>` (0.1) |
| `triage-file` | File a triaged defect | `--app`, `--group <id>`, `--to github\|jira` (required), `--run`, `--send` |
| `heal bundle` | Evidence for healing one case | `--app`, `--case <id>` (required), `--run` |
| `heal check` | Verify a patch stays within the healing rules | `--app` (required), `--base <ref>` (HEAD) |
| `heal pr` | Commit a checked heal on a branch and open a pull request | `--app`, `--case`, `--reason` (all required) |
| `sync testrail` | Post results to a TestRail run | `--app`, `--testrail-run <id>` (required), `--run`, `--send` |

### CI

| Command | Purpose | Options |
| --- | --- | --- |
| `ci generate` | Write pipelines | `--provider github gitlab jenkins` (default `ci.providers`) |
| `ci validate` | Validate pipelines | `--provider ...` |

### Claude Code slash commands and agents

| Slash command | What it does | Main agents |
| --- | --- | --- |
| `/qe-init` | Set up a workspace and application, then run doctor | `qe-orchestrator` |
| `/qe-import` | Import cases, review the mapping and clarifications | `qe-importer` |
| `/qe-discover` | Discover the application and review rule hypotheses with you | `qe-explorer`, `qe-analyst` |
| `/qe-plan` | Risk-ranked plan and draft cases, or API cases from a spec | `qe-planner`, `qe-api-specialist` |
| `/qe-generate` | Write missing steps, render, pass the gates | `qe-generator`, `qe-reviewer` |
| `/qe-run` | Run a profile and summarise the results | `qe-orchestrator` |
| `/qe-audit` | Run the audit scopes and explain the findings | `qe-auditor` |
| `/qe-triage` | Triage failures and prepare defect reports | `qe-triager` |
| `/qe-heal` | Heal broken tests within the healing rules | `qe-healer` |
| `/qe-learn` | Record the last correction you gave as a lesson every session and agent reuses | any |

Other agents: `qe-librarian` maintains the knowledge base, and `qe-ci-engineer` generates and fixes pipelines. Skills under `.claude/skills/` (21 of them, for example `playwright-conventions`, `gherkin-authoring`, `healing-rules`, `load-testing-k6`) give agents the conventions they follow. Hooks show the team's lessons at session start, block edits to harness files (`.claude/`, `CLAUDE.md`, `lessons.md`, `qe.config.ts`, `knowledge/`), block navigation off the allowlist, scan edits for secrets, and log every tool call.

---

# Part 3: Configuration and file formats

## Configuration keys

All keys can be set in `qe.config.ts` under `defaults` (for every app) or in `app.config.ts`. Defaults are shown in parentheses.

| Key | Meaning |
| --- | --- |
| `name` | Application name: lower-case letters, digits and dashes |
| `style` | `playwright`, `gherkin` or `both` (`playwright`) |
| `environments.<name>` | `baseUrl`, `class` (`local`, `non-prod`, `production`), `mutable` (false), `allowlist` ([]), `rateLimitPerSecond` (5) |
| `defaultEnvironment` | The environment used without `--env` |
| `roles.<name>` | `username`, `password`, optional `totp`, all `env:NAME` references |
| `inputs` | `cases: { file, mapping }`, `api: { openapi }` |
| `scopes.functional` | `levels` (smoke, regression), `depth` (`happy`, `negative`, `negative+boundary`; default `negative`) |
| `scopes.api` | `enabled` (false), `baseUrl`, `roles` |
| `scopes.performance` | `runs` (5), `profiles` (mobile, desktop), `budgets` (lcp 2500, cls 0.1, tbt 300), `tolerancePct` (10) |
| `scopes.accessibility` | `standard` (`wcag22aa`), `baseline` (`a11y-baseline.json`), `keyboard` (true), `reflow` (true) |
| `scopes.compatibility` | `enabled` (true), `browsers` (chromium), `devices` ([]), `breakpoints` (320, 768, 1024, 1440) |
| `scopes.visual` | `maxDiffPixelRatio` (0.01), `mask` (selectors) |
| `scopes.load` | `vus` (10), `duration` (`1m`), `rampUp` (`30s`), `thresholds` (p95 800 ms, errorRate 0.01), `targets`, `role`, `limits` (50 users, `10m`), `image` |
| `scopes.security` | `mode` (`passive`, `active`), `allowlist`, `scopeFile` (`security-scope.yaml`), `failOn` (`medium`), `zap: { enabled, image }` |
| `auth` | `sessionHours` (12): how long a stored session is reused |
| `discovery` | `maxPages` (200), `depth` (5), `minutes` (10), `roles`, `loginUrl` (empty: start at the first start path and follow the app to its sign-in form), `logoutUrl`, `startPaths` (`/`), `exclude` (regexes), `allowProduction` (false) |
| `approvals` | `rules`, `plan`, `baselines`, `heals`: `required` or `optional` |
| `kb` | `maxAgeDays` (14), `strict` (false) |
| `execution` | `retries: { local: 0, ci: 2 }`, `workers` (number or percentage) |
| `ci` | `providers` (github), `shards` (1), `retentionDays` (14), `branch` (`main`) |
| `gherkin.language` | Gherkin dialect (`en`) |
| `impact.map` | Extra rules for impact selection: `{ paths, routes?, tags? }` |
| `data` | `olderThanHours` (24), `sweep`: `{ list: "GET /api/items", delete: "DELETE /api/items/{id}", idField, nameField, role? }` |
| `trackers` | `testrail: { url, user, token }`, `jira: { url, user, token, project, issueType }`, `github: { repo, labels }` |
| `results.keepRuns` | Runs kept with raw artifacts (20) |
| `audit.pages` | `{ path, role? }` pages to audit (default: from discovery) |
| `policy.<scope>` | `fail` or `warn` per scope (`fail`) |
| `models.<agent>` | `strongest`, `balanced` or `fast` per agent role |
| `profiles.<name>` | `{ tags?, scopes? }` |

## Canonical case (`*.case.yaml`)

```yaml
schemaVersion: 1
id: TC-101
title: Add todos
source: { kind: testrail, ref: C101, file: inputs/testrail-todomvc.csv }
section: [Todos, Basics]
scope: functional            # functional, api, accessibility, ...
priority: high               # critical, high, medium, low
type: Functional
tags: ['@smoke']
preconditions:
  - The todo app is open
steps:
  - action: Add the todo "Buy milk"
    expected: The list shows "Buy milk"
rules: [BR-0003]             # business rules this case covers
refs: [TODO-1]               # requirement or ticket references
status: approved             # proposed, imported, needs-clarification, approved, manual-only, removed
extra: {}                    # unmapped source fields, preserved
sourceHash: 3685efadf202c583 # managed by import; do not edit
```

## Import mapping (`inputs/<file>.mapping.yaml`)

```yaml
approved: true               # required before --apply
format: csv
preset: testrail-csv
sourceKind: testrail
sectionSeparator: " > "
map:                         # canonical field: source column (or XML/JSON path)
  id: ID
  title: Title
  section: Section Hierarchy
  priority: Priority
  preconditions: Preconditions
  steps: Steps (Step)
  expected: Steps (Expected Result)
  refs: References
values:                      # optional value translation, e.g. priority names
  priority: { "P1": critical, "P2": high }
mask: [Created By]           # source fields to mask in "extra"
```

## Security scope file (`apps/<app>/security-scope.yaml`)

```yaml
owner: shop-team
approver: Jane Doe (security)
approvedAt: 2026-12-01
hosts: [staging.shop.example]
window: { from: 2026-12-01, to: 2027-03-01 }
techniques: [passive]        # add "active" to allow benign active probes
notes: Baseline checks only; no fuzzing.
```

## Seed file (`apps/<app>/data/seeds/<name>.yaml`)

```yaml
- method: POST
  path: /api/products
  role: admin
  body: { name: qeh-sample-lamp, price: 25 }
  expect: [201]
```

Steps run in order with the role's session and stop at the first unexpected status. Name created data with a `qeh-` prefix so `data sweep` can find leftovers. Owners and expiry for datasets go in `data/catalog.yaml`.

---

# Part 4: Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `not inside a QE workspace` | Run the command inside a folder that contains `qe.config.ts`, or create one with `qeh init` |
| `doctor` reports a missing secret | Add the `env:` name to `.env` locally, or to the CI secret store |
| `guard target` refuses a host | Add the host to the environment's `allowlist` if it is genuinely part of the application |
| `render` refuses to overwrite a file | The file was edited by hand. Move the change into the step library or a template, then delete the file and render again |
| A step has no matching definition | Add it to `tests/steps/`, or ask `/qe-generate`; then `qeh gate review` needs a review of the new step file |
| `kb status --strict` fails in CI | The installed Playwright version changed or the knowledge base is older than `maxAgeDays`; run `qeh kb refresh --pr` |
| Security refuses to run | The scope file is missing, unsigned, expired, or does not list the host |
| k6 or ZAP report every request as failed | The container cannot reach the app: make it listen on `0.0.0.0` and check that Docker or Rancher Desktop is running |
| Load is refused | The environment is production-class; use a non-production environment |
| `heal check` rejects a patch | The patch weakens the test; fix the locator or step instead, or, if the product changed, update the case |
| Where is the detail of a past command? | `.qeh/logs/` holds one redacted JSON line per command and agent tool call |
