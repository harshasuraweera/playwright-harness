# qeh command reference

<!-- nav -->
[README](../README.md) · [User guide](user-guide.md) · [Using with Claude](claude-guide.md) · **Command reference** · [Requirements](requirements-specification.md) · [Changelog](../CHANGELOG.md) · [Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md)
<!-- /nav -->

This reference describes every `qeh` command as it is implemented in `src/cli.ts` and the modules it calls. For the end-to-end walkthrough and the configuration keys, see the [user guide](user-guide.md).

Headings below name commands as `qeh <command>`. Inside a workspace the harness is a local dependency, so type `npx qeh <command>`; a bare `qeh` works only after a global install (`npm install -g @harshasuraweera/playwright-harness`) or `npm link` in a harness clone (PowerShell otherwise reports "The term 'qeh' is not recognized"). Outside a workspace, run `init` with `npx --yes --package @harshasuraweera/playwright-harness qeh init`.

Run commands from inside a workspace, that is, any folder at or below one that contains `qe.config.ts`. Every command except `init` looks for that file first and fails with `not inside a QE workspace (no qe.config.ts found); run "qeh init" first` when it cannot find one. Commands that take `--app` need a folder `apps/<app>/` with an `app.config.ts`; otherwise they fail with `App "<name>" not found`.

<!-- toc -->
## Contents

- [Result envelope and logging](#result-envelope-and-logging)
- [Missing data and approvals](#missing-data-and-approvals)
- [Workspace setup](#workspace-setup): [init](#qeh-init) · [app add](#qeh-app-add) · [app list](#qeh-app-list) · [doctor](#qeh-doctor) · [upgrade](#qeh-upgrade)
- [Knowledge base](#knowledge-base): [kb refresh](#qeh-kb-refresh) · [kb search](#qeh-kb-search) · [kb status](#qeh-kb-status) · [kb verify](#qeh-kb-verify) · [kb sync-agents](#qeh-kb-sync-agents)
- [Intake and discovery](#intake-and-discovery): [import](#qeh-import) · [cases list](#qeh-cases-list) · [cases validate](#qeh-cases-validate) · [auth login](#qeh-auth-login) · [discover](#qeh-discover) · [stop](#qeh-stop) · [rules list](#qeh-rules-list) · [rules set](#qeh-rules-set)
- [Authoring tests](#authoring-tests): [plan](#qeh-plan) · [render](#qeh-render) · [gate compile](#qeh-gate-compile) · [gate static](#qeh-gate-static) · [gate stability](#qeh-gate-stability) · [gate isolation](#qeh-gate-isolation) · [gate review](#qeh-gate-review) · [gate all](#qeh-gate-all) · [review](#qeh-review)
- [Running tests](#running-tests): [run](#qeh-run)
- [Scopes](#scopes): [audit](#qeh-audit) · [a11y-accept](#qeh-a11y-accept)
- [Results and data](#results-and-data): [results list](#qeh-results-list) · [results diff](#qeh-results-diff) · [results merge](#qeh-results-merge) · [results prune](#qeh-results-prune) · [data seed](#qeh-data-seed) · [data sweep](#qeh-data-sweep) · [data catalog](#qeh-data-catalog)
- [Maintenance](#maintenance): [triage](#qeh-triage) · [triage-file](#qeh-triage-file) · [heal bundle](#qeh-heal-bundle) · [heal check](#qeh-heal-check) · [heal pr](#qeh-heal-pr) · [sync testrail](#qeh-sync-testrail)
- [Safety](#safety): [guard scan](#qeh-guard-scan) · [guard target](#qeh-guard-target)
- [CI](#ci): [ci generate](#qeh-ci-generate) · [ci validate](#qeh-ci-validate)
- [Agents and MCP](#agents-and-mcp): [agents build](#qeh-agents-build) · [mcp](#qeh-mcp)
- [Lessons](#lessons): [lessons add](#qeh-lessons-add) · [lessons list](#qeh-lessons-list)
<!-- /toc -->

## Result envelope and logging

Every command returns the same structured result, defined in `src/core/result.ts`:

| Field | Meaning |
| --- | --- |
| `primitive` | The command name, for example `run` or `gate static` |
| `status` | `ok`, `warn` or `fail` |
| `data` | Command-specific data, described under each command |
| `checks` | A list of `{ id, status, message, hint? }` for individual checks |
| `artifacts` | Files the command wrote, relative to the workspace |
| `warnings`, `errors` | Human-readable messages |
| `needs` | Present when the command is BLOCKED: items a person must supply or approve, each `{ id, kind, question, hint?, env? }` |

Without `--json`, the CLI prints a readable summary: a `<primitive>: <STATUS>` line followed by the checks, warnings, errors and artifacts. With the global `--json` flag (`qeh --json <command>`), it prints the envelope as JSON. Both forms are redacted: registered secret values and card-like numbers never reach the console. The exit code is 2 when the command is BLOCKED (see below), 1 for any other `fail`, and 0 otherwise, so a `warn` result does not fail a pipeline. An unexpected exception inside a command becomes a `fail` result with the message in `errors`.

After every command the CLI appends one redacted JSON line to `.qeh/logs/` in the workspace, with the command, arguments, status and duration. Agent tool calls are logged the same way through the hidden `qeh hook log` command.

## Missing data and approvals

A command that lacks data it needs, or reaches a step a person must sign off, stops before it changes anything and reports `<primitive>: BLOCKED` with a list of needs. There are three kinds: `secret` (a credential, saved to the git-ignored `.env`), `input` (a value such as a spec path) and `approval` (a yes/no decision).

In an interactive terminal the CLI asks for each need, typing secrets without echo, and then runs the command again. Declining an approval or leaving a value empty stops the command. In CI, under `--json`, or without a terminal it does not ask: it exits with code 2 and lists every need with its id. A person who has reviewed the item can then approve it up front with `qeh --approve <id...> <command>`, or set `QEH_APPROVE=id,id` in the pipeline. Every approval given in the terminal is appended to `.qeh/approvals.log` with the time and the OS user.

| Command | Stops for a person when |
| --- | --- |
| `run` | A role has no valid stored session and its credentials are not set (`secret`); the environment is production-class (`approve:run-production-<env>`) |
| `discover` | Credentials for a selected role are not set, unless `--interactive` (`secret`) |
| `plan --draft-cases` | `approvals.plan` is `required` and `specs/coverage-plan.md` is not approved (`approve:plan`) |
| `plan --from-spec` | No spec is given, configured or inferred (`input:openapi`) |
| `heal pr` | `approvals.heals` is `required` (`approve:heal-<case>`) |

Commands that write to external systems (`triage-file`, `sync testrail`) are dry runs until you pass `--send`. Commands that change the target application (`data seed`, `data sweep`) check the environment class first.

## Workspace setup

### qeh init

What it does: Scaffolds a QE workspace in an empty folder: `qe.config.ts`, the first application under `apps/<app>/`, `.claude/` agents, skills, commands, hooks and settings, `.mcp.json`, `.gitignore`, `.env.example`, `tsconfig.json`, a seed test and `qeh.lock.json`. It then runs `npm install`, downloads Chromium, runs `git init` if needed, and builds the knowledge base and the qe-* agents.

When to use it: Once, when you start testing a new product. Use `qeh app add` for further applications in an existing workspace; `init` refuses a folder that already holds a workspace.

Prerequisites: Node.js 22 or later, npm and Git on the path, network access to the npm registry, the Playwright CDN and the Playwright documentation source (unless you pass `--skip-install` or `--no-kb`). The target folder must be empty unless you pass `--force`.

| Option | Default | Meaning |
| --- | --- | --- |
| `[dir]` | `.` | Folder to scaffold |
| `--app <name>` | `app` | First application name (lower-case letters, digits, dashes) |
| `--url <url>` | built-in demo URL | Base URL of the application under test |
| `--core <spec>` | a source checkout by path, else `~/.qeh/harshasuraweera-playwright-harness-<version>.tgz`, else the published version | npm spec for the workspace's `@harshasuraweera/playwright-harness` dependency |
| `--env <name>` | `staging` | Environment name |
| `--env-class <class>` | `non-prod` | `local`, `non-prod` or `production` |
| `--style <style>` | `playwright` | `playwright`, `gherkin` or `both` |
| `--playwright-version <v>` | latest | Pin a specific `@playwright/test` version |
| `--skip-install` | off | Do not run npm install or download browsers (also skips the knowledge base) |
| `--force` | off | Scaffold into a non-empty folder without overwriting your files |
| `--no-kb` | KB built | Do not build the knowledge base |

Output: `data.workspace` (the folder) and, when the knowledge base was built, `data.kb` (see `kb refresh`). Warnings cover a failed browser download, skipped installs, a failed `git init` and knowledge base problems; a knowledge base failure downgrades the result to `warn` rather than `fail`. The command fails when the folder already holds a workspace, is not empty without `--force`, or `npm install` fails.

Example:

```sh
node /path/to/playwright-harness/dist/cli.js init ~/qe/shop-qe --app shop --url https://staging.shop.example/ --env staging
```

### qeh app add

What it does: Adds an application to the workspace: `apps/<name>/app.config.ts`, `playwright.config.ts` and the standard folders. It then rewrites `qeh.lock.json` so `upgrade` knows which scaffold files are unedited.

When to use it: When the workspace should cover a further product or service. Do not use it to add an environment to an existing application; edit its `app.config.ts` instead.

Prerequisites: A workspace. The name must be lower-case letters, digits and dashes and must not exist yet. The URL must parse as a URL.

| Option | Default | Meaning |
| --- | --- | --- |
| `<name>` | required | Application name |
| `--url <url>` | required | Base URL |
| `--env <name>` | `staging` | Environment name |
| `--env-class <class>` | `non-prod` | `local`, `non-prod` or `production` |
| `--style <style>` | `playwright` | `playwright`, `gherkin` or `both` |

Output: `artifacts` lists the files created. Fails when the name is invalid or the application already exists.

Example:

```sh
npx qeh app add billing --url https://billing.staging.example/ --env staging
```

### qeh app list

What it does: Lists the folders under `apps/` that contain an `app.config.ts`. It reads nothing else and changes nothing.

When to use it: To find the application names other commands expect for `--app`.

Prerequisites: A workspace.

Options: none.

Output: `data` is an array of application names. Always `ok`.

Example:

```sh
npx qeh --json app list
```

### qeh doctor

What it does: Validates the workspace without changing it: Node version, workspace config schema version, installed and pinned `@playwright/test`, `.gitignore` entries, application layout, each application's config, unset `env:` references in roles, a literal-secret scan, the knowledge base and the harness version recorded in `qeh.lock.json`. It loads `.env` before checking secrets.

When to use it: After `init`, after every configuration change, and first when anything behaves unexpectedly.

Prerequisites: A workspace.

Options: none.

Output: one check per item in `checks`, for example `node`, `playwright`, `gitignore`, `app:<name>:layout`, `app:<name>:config`, `app:<name>:secrets`, `secret-scan`. Unset role secrets are a warning, not a failure. The overall status is the worst check.

Example:

```sh
npx qeh doctor
```

### qeh upgrade

What it does: Moves the workspace to the installed harness version. It applies migrations (for example moving Playwright agent files out of `.claude/agents/`, or moving a workspace from the pre-npm package name `@qeh/core` to `@harshasuraweera/playwright-harness`: the dependency, config and step imports, hook and MCP paths and `CLAUDE.md`, with generated files kept pristine), creates missing application folders, replaces scaffold files you have not edited (compared with the checksums in `qeh.lock.json`), updates settings, and writes a new lock.

When to use it: After you update the harness package, or when `doctor` reports a harness version mismatch.

Prerequisites: A workspace. Commit your work first so the changes are reviewable.

| Option | Default | Meaning |
| --- | --- | --- |
| `--dry-run` | off | Only report what would change |

Output: one `checks` entry per change (prefixed "would" in a dry run). Edited scaffold files are reported and left alone.

Example:

```sh
npx qeh upgrade --dry-run
npx qeh upgrade
```

## Knowledge base

### qeh kb refresh

What it does: Builds or refreshes the version-matched knowledge base under `knowledge/playwright/<version>/`: Playwright documentation for the installed version, the API surface from the installed type declarations, release notes and the verified patterns. Unless `--no-agents` is given it also regenerates the Playwright agent definitions and recomposes the qe-* agents.

When to use it: After installing or upgrading `@playwright/test`, when `kb status` reports a stale or mismatched knowledge base, and on a schedule in CI with `--pr`.

Prerequisites: `@playwright/test` installed in the workspace. Network access to the documentation source, unless `--offline`. With `--pr`, a Git repository, a remote and the `gh` CLI.

| Option | Default | Meaning |
| --- | --- | --- |
| `--offline` | off | Rebuild from local sources only (types, patterns, cached docs) |
| `--pr` | off | Commit the refresh on a branch and open a pull request |
| `--no-agents` | agents synced | Skip the Playwright agent-definition sync |

Output: `data` reports the version and counts of fetched, skipped and removed pages. An unreachable documentation source keeps the previous documentation and warns. Fails only when Playwright is not installed.

Example:

```sh
npx qeh kb refresh
npx qeh kb refresh --pr
```

### qeh kb search

What it does: Searches the knowledge base (documentation, API surface, release notes, verified patterns and the cheat sheet) and prints the best hits with their source, trust level and score. It reads only.

When to use it: Before writing or fixing Playwright code, to use the API of the installed version rather than memory. Agents call the same search through MCP.

Prerequisites: A built knowledge base (`kb refresh`).

| Option | Default | Meaning |
| --- | --- | --- |
| `<query...>` | required | Search words |
| `--limit <n>` | `5` | Maximum hits |
| `--kind <kind>` | all | `docs`, `types`, `release-notes`, `pattern` or `cheatsheet` |

Output: hits printed as Markdown blocks; with `--json`, `data.hits` with `heading`, `kind`, `trust`, `score`, `url` and `snippet`. No hits is a `warn`.

Example:

```sh
npx qeh kb search toHaveScreenshot mask --kind docs
```

### qeh kb status

What it does: Reports the knowledge base version and age and compares it with the installed Playwright version. It reads only.

When to use it: In CI before generating or healing tests, with `--strict`, so a stale knowledge base stops the job.

Prerequisites: `@playwright/test` installed.

| Option | Default | Meaning |
| --- | --- | --- |
| `--strict` | `kb.strict` of any app | Treat a stale, missing or mismatched knowledge base as a failure instead of a warning |
| `--max-age-days <n>` | shortest `kb.maxAgeDays` across apps (14) | Age limit in days |

Output: `data` with `installed`, `version`, `builtAt`, `ageDays`, `status` and `message`, and one `kb` check. Missing Playwright always fails.

Example:

```sh
npx qeh kb status --strict
```

### qeh kb verify

What it does: Type-checks and runs every verified pattern in the knowledge base against the installed Playwright, so patterns agents copy are known to work.

When to use it: After a Playwright upgrade and after adding or editing a pattern.

Prerequisites: A built knowledge base and installed Playwright with a browser.

Options: none.

Output: one check per pattern; fails when any pattern does not compile or run.

Example:

```sh
npx qeh kb verify
```

### qeh kb sync-agents

What it does: Regenerates the Playwright agent definitions for the installed version into `knowledge/agents/playwright/` and merges them with the harness overlays.

When to use it: When you skipped it during `kb refresh --no-agents`, or after a Playwright upgrade without a full refresh.

Prerequisites: `@playwright/test` installed; the command throws `@playwright/test is not installed` otherwise.

Options: none.

Output: `data` describes the synchronised definitions.

Example:

```sh
npx qeh kb sync-agents
```

## Intake and discovery

### qeh import

What it does: Imports existing test cases (TestRail CSV, XLSX or XML; generic CSV or XLSX; JSON) as canonical cases under `apps/<app>/cases/<suite>/`. It copies the original into `inputs/`, proposes a mapping file `inputs/<file>.mapping.yaml`, and, only when the mapping is approved and `--apply` is given, writes or updates one `*.case.yaml` per case.

When to use it: When a team already has manual or exported test cases (UC-1). Run it once without `--apply` to review the proposed mapping, then again to apply. Not for cases you author by hand.

Prerequisites: The application exists. The input file exists and, if already copied, has the same content as `inputs/<file>`. Writing needs an approved mapping (`approved: true` in the mapping file, or `--approve-mapping`).

| Option | Default | Meaning |
| --- | --- | --- |
| `<file>` | required | Source file |
| `--app <name>` | required | Application |
| `--mapping <file>` | `inputs/<file>.mapping.yaml` | Mapping file |
| `--suite <name>` | file name | Suite folder under `cases/` |
| `--apply` | off | Write the cases (needs an approved mapping) |
| `--approve-mapping` | off | Record approval of the proposed mapping and apply |
| `--section <prefix...>` | all | Only cases whose section path starts with this |
| `--priority <p...>` | all | Only `critical`, `high`, `medium` or `low` |
| `--ids <id...>` | all | Only these source or canonical IDs |
| `--tag <tag...>` | all | Only cases with one of these tags |

Output: counts of new, updated, unchanged and clarification-needed cases in `data`; warnings point to the copied original and the proposed mapping. Fails when the mapping is not approved but `--apply` was given.

Example:

```sh
npx qeh import exports/testrail.csv --app shop
npx qeh import exports/testrail.csv --app shop --approve-mapping --priority critical high
```

### qeh cases list

What it does: Loads every canonical case under `apps/<app>/cases/` and lists ID, status, priority and title. It reads only.

When to use it: To see what is imported, approved, waiting for clarification or removed.

Prerequisites: The application folder.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--status <status>` | all | `proposed`, `imported`, `needs-clarification`, `approved`, `manual-only` or `removed` |

Output: one line per case; with `--json`, `data` is the array of `{ id, status, priority, title, path }`, otherwise `data.count`. Fails when any case file is invalid.

Example:

```sh
npx qeh cases list --app shop --status needs-clarification
```

### qeh cases validate

What it does: Validates every case file against the canonical case schema. It reads only.

When to use it: After editing case YAML by hand and in CI before rendering.

Prerequisites: The application folder.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |

Output: `data.valid` (number of valid cases) and one error per invalid file; fails when any file is invalid.

Example:

```sh
npx qeh cases validate --app shop
```

### qeh auth login

What it does: Opens a visible browser at the login page for each role in turn, waits while a person signs in by hand, and saves the session to `apps/<app>/auth/<role>.json` (git-ignored). Later runs reuse it for `auth.sessionHours`.

When to use it: When a role signs in with push or SMS MFA or SSO that the harness cannot automate. For roles with a username, password and optional TOTP secret in `.env`, sessions are created automatically and this command is not needed.

Prerequisites: An interactive terminal and a display. Each role must be defined in `app.config.ts`. The environment's base URL must be reachable; the login page is `discovery.loginUrl` (default `/login`).

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--env <name>` | app default | Environment |
| `--role <role...>` | required | Roles to sign in as |

Output: the saved session files. Fails for an unknown role or without a TTY.

Example:

```sh
npx qeh auth login --app shop --role admin
```

### qeh discover

What it does: Crawls the application anonymously and as each role within page, depth and time budgets, without submitting forms. It writes the app model, API inventory, inferred OpenAPI, business-rule hypotheses, permissions and a risk map under `apps/<app>/model/`, and merges new rule hypotheses with existing decisions.

When to use it: For an application without usable test cases (UC-2), and again after significant product changes. Review the rule hypotheses with `rules list` and `rules set` afterwards.

Prerequisites: A reachable base URL on the allowlist. Roles defined in `app.config.ts` with credentials in `.env`, or stored sessions, or `--interactive`. A non-production environment, unless `discovery.allowProduction: true`. A Chromium browser installed. Missing credentials are asked for before the crawl starts. A role whose sign-in fails is skipped, so its permissions are never recorded from an anonymous crawl.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--env <name>` | app default | Environment |
| `--role <role...>` | `discovery.roles`, else all roles | Roles to sign in as |
| `--max-pages <n>` | `discovery.maxPages` (200) | Page budget per role |
| `--depth <n>` | `discovery.depth` (5) | Link depth |
| `--minutes <n>` | `discovery.minutes` (10) | Time budget per role |
| `--interactive` | off | Sign in by hand once per role in a visible browser |
| `--headed` | off | Show the browser while crawling |


Sign-in does not assume a URL. Unless `discovery.loginUrl` is set, it opens the first start path and waits for the app to redirect to its sign-in form, including an identity provider on another host. If no form appears it follows a visible "Log in" or "Sign in" link or button. Username-first flows (username, then a separate password page) are handled. When no form can be found, sign in by hand with `npx qeh auth login`. In the access matrix, a route that ends on another host or on a page with a password field counts as needing sign-in.

While it works, discover prints timestamped progress to stderr: sign-in per role, each page crawled with its count against the page budget, per-role totals, the access-matrix check and the model build. `--json` output on stdout is unaffected; set `QEH_QUIET=1` to silence progress.

Output: `checks` summarise pages, API calls and rule hypotheses (warns while rules wait for approval); warnings report budgets reached, pages that failed to load, redirects off the allowlist and failed sign-ins (the role is then crawled signed out). `artifacts` lists the model files. `qeh stop` ends a running crawl at the next step.

Example:

```sh
npx qeh discover --app shop --role customer admin --max-pages 100
```

### qeh stop

What it does: Writes `.qeh/stop` in the workspace. A running `discover` checks for this file and stops at the next step; `discover` removes it when it starts.

When to use it: As a kill switch when a crawl misbehaves or runs against the wrong target (NFR-SAF-03).

Prerequisites: A workspace.

Options: none.

Output: `data.file` is `.qeh/stop`.

Example:

```sh
npx qeh stop
```

### qeh rules list

What it does: Lists the business-rule hypotheses from discovery with ID, status, confidence and statement. It reads only.

When to use it: After `discover`, to review what was inferred before approving.

Prerequisites: A previous `discover` (otherwise the list is empty).

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--status <status>` | all | `proposed`, `approved`, `rejected` or `defect-suspected` |

Output: one line per rule; with `--json`, `data` is the rule array, otherwise `data.count`.

Example:

```sh
npx qeh rules list --app shop --status proposed
```

### qeh rules set

What it does: Records a decision on one or more rule hypotheses and updates `model/business-rules.md`. Only approved rules produce requirement tests; tests built on unapproved rules are tagged `@characterization`.

When to use it: The human gate after discovery. Agents may only mark rules `defect-suspected` or `proposed`.

Prerequisites: The rule IDs exist. `--by` is `human:<name>`, or `agent:qe-analyst` for non-approving decisions.

| Option | Default | Meaning |
| --- | --- | --- |
| `<ids...>` | required | Rule IDs, for example `BR-0003` |
| `--app <name>` | required | Application |
| `--status <status>` | required | `approved`, `rejected`, `defect-suspected` or `proposed` |
| `--by <who>` | required | `human:<name>` or `agent:qe-analyst` |

Output: the updated rules. Fails on an unknown ID, an invalid `--by`, or an agent trying to approve.

Example:

```sh
npx qeh rules set BR-0003 BR-0007 --app shop --status approved --by human:jane
```

## Authoring tests

### qeh plan

What it does: Without flags, writes a risk-ranked coverage plan to `apps/<app>/specs/coverage-plan.md` from the app model, risk map, rules and cases, marked `status: proposed` until a person sets `status: approved` (approval survives only while the content is unchanged). With `--draft-cases`, it also drafts canonical cases under `cases/discovery/` from approved rules. With `--from-spec`, it instead generates API cases from an OpenAPI or Swagger document.

When to use it: After discovery and rule review, to see gaps and draft cases; or for an API with a specification (UC-3).

Prerequisites: For `--draft-cases`, an app model from `discover`. For `--from-spec`, a local or HTTP OpenAPI 3.x or Swagger 2.0 document; without a value it uses `inputs.api.openapi`, else `model/inferred-openapi.yaml` from discovery; when none of these exists it asks for the spec path. With `approvals.plan: required`, `--draft-cases` needs the coverage plan approved (`status: approved` in its front matter) or an explicit approval.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--draft-cases` | off | Draft cases from approved business rules |
| `--characterization` | off | With `--draft-cases`, also draft from proposed rules (tagged `@characterization`) |
| `--from-spec [spec]` | see above | Generate API cases from a spec |

Output: for the plan, `data` with `routes`, `covered`, `coveragePct`, `drafted` and `planStatus`, and `coverage` and `plan` checks; the result warns while the plan is proposed or no model exists. For `--from-spec`, checks for happy-path, negative and cross-user coverage; cross-user cases stay `proposed` until a person confirms ownership scoping.

Example:

```sh
npx qeh plan --app shop --draft-cases
npx qeh plan --app shop --from-spec inputs/openapi.yaml
```

### qeh render

What it does: Renders canonical cases with status `imported` or `approved` into Playwright specs under `tests/e2e/` and `tests/api/` and/or Gherkin features under `tests/features/`, binding step text to the step library in `tests/steps/`. Generated files carry a `qeh:generated` marker; hand-edited files are never overwritten (a proposal goes to `.qeh/proposals/`), and generated files no longer produced are removed. It also writes `model/traceability.json`, `traceability.md` and `unbound-steps.md`.

When to use it: After importing, drafting or editing cases, and after adding step definitions. Use `--check` in CI to prove the rendered tests match the cases.

Prerequisites: Valid case files. A step library for functional cases (steps without a definition render as `fixme`). If no case is `approved` or `imported`, it returns `warn` with `rendered: 0` and says which cases to review.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--style <style>` | app `style` | `playwright`, `gherkin` or `both` |
| `--suite <name>` | all | Only this suite |
| `--check` | off | Report what would change without writing; fails if anything would change |

Output: `data` with `style`, `cases`, `rendered`, `written`, `unchanged`, `removed`, `proposals`, `fixme`, `unbound`, `ambiguous` and `libraryErrors`. Warns on fixme cases and proposals; fails on invalid cases, step library errors or ambiguous steps.

Example:

```sh
npx qeh render --app shop
npx qeh render --app shop --check
```

### qeh gate compile

What it does: Gates G1 and G9. Type-checks the workspace's test files against the installed Playwright declarations using the workspace `tsconfig.json`, and rejects deprecated APIs.

When to use it: After generating or editing tests, before review; it is part of `gate all`.

Prerequisites: `tsconfig.json` in the workspace and installed Playwright.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | all | Limit to one application |
| `--files <files...>` | all | Limit to these files |

Output: one check per gate and diagnostics with file and line; fails on any type error or deprecated API.

Example:

```sh
npx qeh gate compile --app shop
```

### qeh gate static

What it does: Gates G2, G3 and G7. Checks that every test asserts something, contains no forbidden patterns (fixed waits, forced clicks, skipped or focused tests and similar), and traces to an existing case and to approved rules or a `@characterization` tag.

When to use it: After rendering or editing tests; part of `gate all`.

Prerequisites: Rendered tests and cases.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |

Output: one finding per violation with file and line, and an `ok` check for each clean gate.

Example:

```sh
npx qeh gate static --app shop
```

### qeh gate stability

What it does: Gate G4. Runs the given cases repeatedly with retries disabled through `qeh run` and passes only when every repetition passes. It creates a normal run under `results/`.

When to use it: For new or changed cases before merge; `gate all --cases` includes it.

Prerequisites: Everything `qeh run` needs: reachable environment, sessions, rendered tests for the case IDs.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--cases <ids...>` | required | Case IDs, for example `TC-101` |
| `--repeat <n>` | `5` | Repetitions |

Output: a `G4` check with passed, failed and flaky counts, and the run's artifacts. Fails when any repetition fails or is flaky, or nothing ran.

Example:

```sh
npx qeh gate stability --app shop --cases TC-101 TC-102 --repeat 10
```

### qeh gate isolation

What it does: Gate G5. Runs each case alone in a seeded shuffled order, then all of them in parallel, to expose order and shared-data dependencies.

When to use it: For new or changed cases that create or share data; `gate all --cases` includes it.

Prerequisites: As for `gate stability`.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--cases <ids...>` | required | Case IDs |
| `--seed <hex>` | random | Shuffle seed to reproduce an order |

Output: one check per pass with the seed used.

Example:

```sh
npx qeh gate isolation --app shop --cases TC-101 TC-102 --seed 1a2b3c4d
```

### qeh gate review

What it does: Gate G8. Checks that every step library, page object and fixture file has an accepting review of its current content, and that critical cases have a human approval of the step library.

When to use it: Before merging changes to `tests/steps/`, `tests/pages/` or `tests/fixtures/`; part of `gate all`.

Prerequisites: Reviews recorded with `qeh review`.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |

Output: one `G8` check per file without a current review or with a rejection, and `G8:critical`.

Example:

```sh
npx qeh gate review --app shop
```

### qeh gate all

What it does: Runs G1, G2, G3, G7, G8 and G9; with `--cases` also G4 and G5 for those cases.

When to use it: The single gate command for pull requests and for agents before handing over generated tests.

Prerequisites: As for the individual gates.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--cases <ids...>` | none | New or changed case IDs for the run-based gates |

Output: all checks combined; the status is the worst gate.

Example:

```sh
npx qeh gate all --app shop --cases TC-101
```

### qeh review

What it does: Records a review verdict for a test file, tied to the file's current content, for gate G8. Editing the file later invalidates the review.

When to use it: After reading a new or changed step library, page object or fixture file. The agent that wrote a test (`agent:qe-generator`, `agent:qe-healer`) cannot review it.

Prerequisites: The target file exists.

| Option | Default | Meaning |
| --- | --- | --- |
| `<target>` | required | File to review |
| `--app <name>` | required | Application |
| `--verdict <verdict>` | required | `accept` or `reject` |
| `--reviewer <who>` | required | `agent:qe-reviewer` or `human:<name>` |
| `--notes <text>` | empty | Reasons; required for `reject` |

Output: the recorded review. Fails for an invalid reviewer, a self-review or a missing file.

Example:

```sh
npx qeh review apps/shop/tests/steps/cart.steps.ts --app shop --verdict accept --reviewer human:jane
```

## Running tests

### qeh run

What it does: Runs the application's tests through Playwright Test with the resolved configuration, compiling Gherkin features first when the style includes them. Before running it checks the base URL against the allowlist, creates or verifies one stored session per role, and writes a manifest. Afterwards it scrubs credentials from the artifacts, writes the summary and history, and prunes runs beyond `results.keepRuns`.

When to use it: Locally while developing tests, and in CI with a profile. Use `audit` for non-functional scopes.

Prerequisites: Installed Playwright and browsers, rendered tests, a reachable base URL on the allowlist, role credentials in `.env` or stored sessions. Missing credentials for a role without a valid session block the run and are asked for (see Missing data and approvals); a production-class environment needs an approval. With `--interactive`, a role whose sign-in fails is signed in by hand; in CI a role without a session fails the run. `--impact` needs a Git repository and the base ref.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--env <name>` | app default | Environment |
| `--profile <name>` | none | `smoke`, `pr`, `regression`, `nightly`, `audit` or user-defined; selects by tag |
| `--style <style>` | app `style` | Override the style for this run |
| `--project <name...>` | all configured | Playwright projects (browsers or devices) |
| `--grep <regex>` | profile tags | Only tests whose title matches |
| `--shard <i/n>` | none | Run one shard, for example `1/4` |
| `--repeat-each <n>` | `1` | Repeat each test |
| `--shuffle [seed]` | off | Random order; the seed is recorded in the manifest |
| `--impact [base]` | off (`origin/main` when given bare) | Also run the cases affected by changes since the base |
| `--interactive` | off | Sign in by hand when a role has no working session |
| `-- <args>` | none | Extra arguments passed to Playwright |

Output: `data` is the run summary: `runId`, `verdict`, `stats` (passed, failed, flaky, skipped, duration), `findings`, `policy` and `policyVerdict`. Files under `apps/<app>/results/<env>/<runId>/`: `manifest.json` and `functional/` with `report/index.html`, `junit.xml`, `results.json`, `summary.json` and `summary.md`; plus `results/history/<runId>.json`. Fails on any failed test; warns on flaky tests or session problems.

Example:

```sh
npx qeh run --app shop --profile smoke
npx qeh run --app shop --impact --shuffle -- --headed
```

## Scopes

### qeh audit

What it does: Runs read-only non-functional scopes against the pages from `audit.pages` or, by default, every discovered route as its least-privileged role: performance (Lighthouse budgets), accessibility (axe, keyboard and reflow against the baseline), compatibility (functional tests across the browser and device matrix), visual (screenshots against `baselines/`), security (passive or active baseline within a signed-off scope file, optional ZAP) and load (k6, capped outside local environments).

When to use it: On a schedule or before release, with the `audit` or `nightly` profile in CI. Use `--update-baselines` only to create or refresh visual baselines, and review them in a pull request.

Prerequisites: A reachable base URL on the allowlist and role sessions. Per scope: Lighthouse and Chromium (performance); `apps/<app>/security-scope.yaml` signed off, unexpired and listing the host (security); a non-production environment and k6 or a container runtime (load); a container runtime for ZAP; existing baselines (visual). An app model from `discover` gives meaningful page coverage.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--env <name>` | app default | Environment |
| `--scopes <list>` | enabled scopes | Comma-separated: `performance`, `accessibility`, `compatibility`, `visual`, `security`, `load` |
| `--grep <regex>` | all | Compatibility: only these functional tests |
| `--update-baselines` | off | Visual: write new baselines |

Output: `data` with `runId`, `verdict` and per-scope verdicts and counts; one check per scope. Files under `results/<env>/<runId>/<scope>/` (`summary.json`, `summary.md`, `findings.json` and evidence), a run-level `summary.md` and `summary.json`, and a history entry. A scope that throws is reported as `fail`; `policy.<scope>: warn` downgrades its failure to a warning.

Example:

```sh
npx qeh audit --app shop --scopes accessibility,performance
npx qeh audit --app shop --scopes visual --update-baselines
```

### qeh a11y-accept

What it does: Accepts the accessibility violations found in one audit run into the baseline file (`scopes.accessibility.baseline`, default `a11y-baseline.json`) with an owner, expiry date and reason. Accepted violations stop counting until the expiry date.

When to use it: When known violations cannot be fixed immediately and should not block the pipeline. Commit the baseline change through a pull request.

Prerequisites: An audit run with accessibility findings in the selected environment (`--env`, default: the app's default environment).

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--env <name>` | app default | Environment whose results to read |
| `--run <runId>` | required | Audit run whose findings to accept |
| `--owner <who>` | required | Person responsible for fixing them |
| `--expires <date>` | required | `YYYY-MM-DD` after which they count again |
| `--reason <text>` | required | Why they are accepted for now |

Output: `data.added` (number of entries) and a reminder to review the change. Fails on a malformed date or a run without accessibility findings.

Example:

```sh
npx qeh a11y-accept --app shop --run 20261203T064149Z-ab12 --owner jane --expires 2027-01-31 --reason "Vendor widget, fix planned in Q1"
```

## Results and data

### qeh results list

What it does: Lists recent functional runs and audits from `results/history/` with kind, verdict and counts. It reads only.

When to use it: To find run IDs for `triage`, `heal bundle`, `a11y-accept`, `results diff` and `sync testrail`.

Prerequisites: The application.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--limit <n>` | `20` | Entries |

Output: `data` rows with `runId`, `kind`, `verdict` and pass, fail and flaky counts; one check per run.

Example:

```sh
npx qeh results list --app shop --limit 5
```

### qeh results diff

What it does: Compares two functional runs: tests that started failing, were fixed, appeared, disappeared or became much slower. It reads only.

When to use it: After a failing run, to see what changed relative to the last good one.

Prerequisites: At least two functional runs with results.

| Option | Default | Meaning |
| --- | --- | --- |
| `[base] [head]` | last two runs | Run IDs to compare |
| `--app <name>` | required | Application |

Output: `data` with the lists of changes. Fails when fewer than two runs exist.

Example:

```sh
npx qeh results diff --app shop
```

### qeh results merge

What it does: Merges sharded Playwright blob reports (searched recursively under `--from`) into one run with an HTML report, JUnit, JSON and the unified summary.

When to use it: In the CI job that runs after sharded `qeh run --shard` jobs.

Prerequisites: The shards' blob zip files downloaded into one folder.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--from <dir>` | required | Folder with the shards' blob zip files |

Output: the run summary, as for `run`. Fails when no zip files are found or merging fails.

Example:

```sh
npx qeh results merge --app shop --from all-blobs
```

### qeh results prune

What it does: Removes raw run artifacts beyond the retention, keeping the history entries.

When to use it: To reclaim disk space locally or on a persistent CI runner. `run` already prunes after each run.

Prerequisites: The application.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--keep <n>` | `results.keepRuns` (20) | Runs to keep |

Output: `data.kept` and `data.removed`.

Example:

```sh
npx qeh results prune --app shop --keep 5
```

### qeh data seed

What it does: Runs `apps/<app>/data/seeds/<name>.json` or `.yaml`, a list of API calls executed in order with the given role's session, stopping at the first unexpected status. `reset` is the conventional name for a reset.

When to use it: Before a run that needs known data, or to reset an environment between suites.

Prerequisites: A mutable non-production environment (submits are refused otherwise), role sessions, and the seed file.

| Option | Default | Meaning |
| --- | --- | --- |
| `<name>` | required | Seed file name without extension |
| `--app <name>` | required | Application |

Output: one check per step. Fails when the environment refuses changes, the file is missing, or a step returns an unexpected status.

Example:

```sh
npx qeh data seed reset --app shop
```

### qeh data sweep

What it does: Lists items through the endpoints in `data.sweep` and deletes those whose name starts with `qeh-` and is older than the cutoff, so leftovers from interrupted runs do not accumulate.

When to use it: On a schedule against shared test environments.

Prerequisites: `data.sweep` targets configured; a mutable non-production environment (except with `--dry-run`); role sessions.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--older-than <hours>` | `data.olderThanHours` (24) | Age in hours |
| `--dry-run` | off | Only report what would be removed |

Output: one check per target with removed items. Warns when no targets are configured.

Example:

```sh
npx qeh data sweep --app shop --dry-run
```

### qeh data catalog

What it does: Lists datasets from `data/catalog.yaml` and the seeds folder with owners, expiry and the tests that use them. It reads only.

When to use it: To review test data ownership and spot expired datasets.

Prerequisites: The application.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |

Output: `data` rows per dataset; expired entries are warnings.

Example:

```sh
npx qeh data catalog --app shop
```

## Maintenance

### qeh triage

What it does: Reads a functional run's failures, classifies each (product defect, test defect, environment, data, flaky), groups them by root-cause signature, drafts defect reports and computes flake rates over recent runs, proposing quarantine above the threshold. It writes `triage.json` and `triage.md` into the run folder.

When to use it: After a failing run, before healing or filing defects.

Prerequisites: At least one functional run with `results.json` in the selected environment (`--env`, default: the app's default environment).

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--env <name>` | app default | Environment whose results to read |
| `--run <runId>` | latest | Run to triage |
| `--flake-window <n>` | `20` | Runs to compute flake rates over |
| `--flake-threshold <ratio>` | `0.1` | Flake rate that proposes quarantine |

Output: `data` with groups (ID such as `G-1a2b3c4d`, category, cases, draft defect) and flake rates. Fails when no run exists.

Example:

```sh
npx qeh triage --app shop
```

### qeh triage-file

What it does: Writes the draft defect for one triage group to `defect-<group>.md` in the run folder and, with `--send`, files it to GitHub Issues (via `gh`) or Jira (via REST), skipping duplicates found by the group's signature.

When to use it: After a person has reviewed the triage and the draft.

Prerequisites: `qeh triage` for that run. For GitHub, the `gh` CLI signed in (and optionally `trackers.github.repo`). For Jira, `trackers.jira` configured with user and token references set in `.env`.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--group <id>` | required | Triage group ID |
| `--to <tracker>` | required | `github` or `jira` |
| `--env <name>` | app default | Environment whose results to read |
| `--run <runId>` | latest | Run |
| `--send` | off | Actually file it |

Output: the draft path in `artifacts`; with `--send`, `data.issue` or the Jira key, or the existing duplicate.

Example:

```sh
npx qeh triage-file --app shop --group G-1a2b3c4d --to github --send
```

### qeh heal bundle

What it does: Gathers the evidence for healing one failing case (error, trace, screenshots, DOM snapshot, case, steps and recent history) into `apps/<app>/.qeh/heal/<case>/bundle.md`.

When to use it: First step of healing a broken test, by hand or by the qe-healer agent.

Prerequisites: A functional run in which the case failed.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--case <id>` | required | Failing case ID |
| `--env <name>` | app default | Environment whose results to read |
| `--run <runId>` | latest | Run |

Output: the bundle path. Fails when no run exists or the case did not fail in it.

Example:

```sh
npx qeh heal bundle --app shop --case TC-101
```

### qeh heal check

What it does: Compares the working tree with a Git ref and rejects patches that remove or change assertions or expected values, or add retries, timeouts or skips.

When to use it: After editing a locator, step or page object to fix a test, before `heal pr`.

Prerequisites: A Git repository.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--base <ref>` | `HEAD` | Git ref to compare with |

Output: the changed files and one failing check per violation.

Example:

```sh
npx qeh heal check --app shop
```

### qeh heal pr

What it does: Re-runs the heal check, commits the changed application files on a branch `qeh/heal-<case>-<date>-<n>`, pushes it and opens a pull request with `gh`. Each case gets at most three attempts.

When to use it: To deliver a checked heal for review.

Prerequisites: A clean heal check with changed files, Git; a remote and `gh` for the push and pull request (otherwise it stops after committing and warns). With `approvals.heals: required` (the default) it asks for approval before it creates the branch.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--case <id>` | required | Case ID |
| `--reason <text>` | required | Root cause in one sentence |

Output: `data.branch` and `data.pr`. Fails after three attempts, on violations, with nothing to commit, or when the branch or commit fails.

Example:

```sh
npx qeh heal pr --app shop --case TC-101 --reason "Checkout button label changed to Place order"
```

### qeh sync testrail

What it does: Builds one TestRail result per case imported from TestRail (passed, failed, retest for flaky), writes the payload to the run folder, and with `--send` posts it to the given TestRail run.

When to use it: After a run, when the team reports in TestRail.

Prerequisites: `trackers.testrail` configured with URL, user and token references set in `.env`; cases imported from TestRail; a functional run.

| Option | Default | Meaning |
| --- | --- | --- |
| `--app <name>` | required | Application |
| `--testrail-run <id>` | required | TestRail run ID |
| `--env <name>` | app default | Environment whose results to read |
| `--run <runId>` | latest | qeh run |
| `--send` | off | Actually send |


The dry run reports test results that have no TestRail case reference and credentials that are not set, and returns `warn` for either. With `--send`, missing credentials are asked for (see Missing data and approvals), and a run with no mappable results fails instead of sending an empty payload.
Output: `data.cases` and the payload path; fails when TestRail is not configured, no run exists, credentials are unset, or TestRail rejects the request.

Example:

```sh
npx qeh sync testrail --app shop --testrail-run 42 --send
```

## Safety

### qeh guard scan

What it does: Scans the workspace, or only staged files, for literal secrets and for paths that must not be committed (such as `.env` and `auth/` sessions).

When to use it: In the pre-commit hook (with `--staged`) and in CI.

Prerequisites: A workspace; `--staged` needs Git.

| Option | Default | Meaning |
| --- | --- | --- |
| `--staged` | off | Only files staged for commit |

Output: one failing check per finding with file and line.

Example:

```sh
npx qeh guard scan --staged
```

### qeh guard target

What it does: Checks a URL and an intended action against the environment's allowlist and class, without contacting the target.

When to use it: To check whether a host or action is permitted before adding it to tests or configuration; agent hooks use the same logic before navigation.

Prerequisites: The application config.

| Option | Default | Meaning |
| --- | --- | --- |
| `<app> <url>` | required | Application and URL |
| `--env <name>` | app default | Environment |
| `--action <action>` | `navigate` | `navigate`, `submit`, `discover`, `security-passive`, `security-active` or `load` |

Output: `allowlist` and action checks. Fails for an unknown environment, a host off the allowlist or a refused action.

Example:

```sh
npx qeh guard target shop https://cdn.shop.example/app.js --action navigate
```

## CI

### qeh ci generate

What it does: Writes pipeline files for GitHub Actions, GitLab CI and/or Jenkins for every application, pinned to the Playwright container image that matches the installed version. Pipelines call `qeh` commands rather than Playwright directly.

When to use it: When setting up CI and after changing `ci.*` settings or upgrading Playwright.

Prerequisites: Installed Playwright, at least one application, and a Git repository (paths are resolved relative to its root).

| Option | Default | Meaning |
| --- | --- | --- |
| `--provider <p...>` | `ci.providers` of all applications combined | `github`, `gitlab` and/or `jenkins` |

Output: `artifacts` lists the written pipeline files.

Example:

```sh
npx qeh ci generate --provider github gitlab
```

### qeh ci validate

What it does: Validates the pipeline files: existence, YAML or Jenkinsfile structure, image tag matching the installed Playwright (and existing in the registry), no direct `playwright test` calls, no literal secrets, and that the harness dependency is resolvable in CI.

When to use it: In CI and after editing pipelines by hand.

Prerequisites: Generated pipelines; network access to check the image tag.

| Option | Default | Meaning |
| --- | --- | --- |
| `--provider <p...>` | `ci.providers` of all applications combined | Providers to validate |

Output: one check per rule and file.

Example:

```sh
npx qeh ci validate
```

## Agents and MCP

### qeh agents build

What it does: Composes the qe-* agents in `.claude/agents/` from the Playwright upstream agent copies and the harness overlays, and applies the model policy from `models.*`.

When to use it: After changing the model policy or overlays, or after `kb sync-agents`. `init` and `kb refresh` run it automatically.

Prerequisites: A workspace; Playwright agent copies under `knowledge/agents/playwright/` for the full composition.

Options: none.

Output: the written agent files; warnings for missing upstream copies.

Example:

```sh
npx qeh agents build
```

### qeh mcp

What it does: Serves every `qeh` command as an MCP tool (`qeh_run`, `qeh_discover`, `qeh_plan`, ... with the same options as the CLI, plus `approve`), and the in-process `kb_search`, `kb_status` and `gate_compile` tools, over MCP on standard input and output. Each command tool runs `qeh --json <command>` in the workspace without a terminal, so a command that needs a person returns BLOCKED with `needs`. `auth login` is not offered as a tool because it needs a visible browser. It does not print a result envelope and runs until the client disconnects.

When to use it: Started by Claude Code through `.mcp.json`, or by Claude Desktop through its config (see the [Claude guide](claude-guide.md)); you rarely run it by hand.

Prerequisites: A workspace and a built knowledge base.

| Option | Default | Meaning |
| --- | --- | --- |
| `--workspace <dir>` | found from the current folder | Workspace to serve, for clients that do not set the working folder |

Output: MCP messages on stdout.

Example:

```json
{ "mcpServers": { "qeh": { "command": "npx", "args": ["qeh", "mcp"] } } }
```

## Lessons

Lessons are corrections the team gives the agents in chat ("use the data-testid locators on checkout", "never run audits on Fridays"), kept in `lessons.md` at the workspace root. A session-start hook shows them to Claude, and every composed qe-* agent runs `lessons list --agent <name>` before acting. Lessons override an agent's own approach but never the golden rules in `CLAUDE.md`. Agents cannot edit `lessons.md` directly (a hook blocks it); they append only through `lessons add`. People can edit or remove entries by hand.

### qeh lessons add

What it does: Appends one lesson to `lessons.md` as `- [L-<n>] <date> (<scope>): <text>`, creating the file with a header if needed. Whitespace is collapsed; IDs increase from the highest existing one.

When to use it: When a person corrects how an agent works or asks it to remember something. In Claude Code, `/qe-learn` does this from the last correction in the conversation.

Prerequisites: A workspace.

| Option | Default | Meaning |
| --- | --- | --- |
| `<text...>` | required | The lesson, in the person's words |
| `--scope <agents>` | `all` | Agent name(s) the lesson applies to, comma separated, or `all` |

Output: `data` is the lesson `{ id, date, scope, text }` and `artifacts` is `lessons.md`. Fails on empty text; warns, without writing, when the same text (ignoring case) is already recorded, and returns the existing lesson.

Example:

```sh
npx qeh lessons add "Use getByTestId for the checkout form; its labels change per locale" --scope qe-generator,qe-healer
```

### qeh lessons list

What it does: Lists the recorded lessons. It changes nothing.

When to use it: To review what the team has taught the agents; agents run it with `--agent` before acting.

Prerequisites: A workspace.

| Option | Default | Meaning |
| --- | --- | --- |
| `--agent <name>` | all lessons | Only lessons scoped to `all` or to this agent |

Output: without `--json`, one line per lesson (ID, date, scope, text) and `data` `{ count }`; with `--json`, `data` is the array of lessons. Always `ok`.

Example:

```sh
npx qeh --json lessons list --agent qe-healer
```
