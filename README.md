# AI QE Harness (`@harshasuraweera/playwright-harness`) 1.0

[![npm](https://img.shields.io/npm/v/@harshasuraweera/playwright-harness)](https://www.npmjs.com/package/@harshasuraweera/playwright-harness) [![CI](https://github.com/harshasuraweera/playwright-harness/actions/workflows/harness.yml/badge.svg?branch=main)](https://github.com/harshasuraweera/playwright-harness/actions/workflows/harness.yml) [![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)

A drop-in workspace that lets Claude act as a full-stack quality engineer on top of deterministic Playwright tests. Install it into an empty folder, point it at an application, and it imports or discovers what to test, generates tests in Playwright or Gherkin style, runs functional, API, performance, load, accessibility, compatibility, visual and security scopes, heals and triages failures, and publishes results through CI. No LLM sits in the test execution path; people approve every point where AI inference can be wrong.

The [user guide](docs/user-guide.md) walks through the whole workflow end to end and documents every command, configuration key and file format. Every document is listed under [Documentation](#documentation); [`demo/`](demo/) is a working workspace for the TodoMVC reference app, run by this repository's CI.

**On this page:** [Quick start](#quick-start) · [Documentation](#documentation) · [How it works](#how-it-works) · [Commands](#commands) · [Safety by construction](#safety-by-construction) · [Acceptance criteria](#acceptance-criteria) · [Known limitations](#known-limitations) · [Repository layout](#repository-layout) · [Contributing](#contributing) · [Decisions](#decisions) · [License](#license)

## Quick start

Requires Node.js 22.18 or later and Git. Create a workspace in an empty folder:

```sh
mkdir my-qe && cd my-qe
npx --yes --package @harshasuraweera/playwright-harness qeh init --app shop --url https://staging.shop.example/
npx qeh doctor                   # tools, config, layout, secrets, knowledge base
npx qeh run --app shop --profile smoke
```

The workspace depends on `@harshasuraweera/playwright-harness` at the version that created it, so `npx qeh` always runs that version. To update, run `npm install -D @harshasuraweera/playwright-harness@latest` and then `npx qeh upgrade`. A workspace created before the harness was published (it depends on `@qeh/core`) moves over with `npx --yes --package @harshasuraweera/playwright-harness@latest qeh upgrade` followed by `npm install`.

### From source

To work on the harness or try unreleased changes, build it from a clone:

```sh
git clone https://github.com/harshasuraweera/playwright-harness.git && cd playwright-harness
npm install                      # builds dist/ through the prepare script
```

Option A, a global `qeh` command that runs from the clone (changes in the clone apply immediately):

```sh
npm link                         # once, from the clone
mkdir my-qe && cd my-qe
qeh init --app shop --url https://staging.shop.example/
```

Option B, a packed tarball (a fixed snapshot, nothing global; also works on machines without the clone):

```sh
npm run pack:local               # writes ~/.qeh/harshasuraweera-playwright-harness-<version>.tgz
mkdir my-qe && cd my-qe
npx --yes --package ~/.qeh/harshasuraweera-playwright-harness-1.0.0.tgz qeh init --app shop --url https://staging.shop.example/
```

With option A the workspace depends on the clone (`file:` path); with option B it depends on the tarball in `~/.qeh/` (set `QEH_HOME` to use another folder), so keep that file in place. `--core <spec>` overrides any of these. To update such a workspace after pulling a newer harness: re-run `npm run pack:local` (option B only), then `npm install` and `npx qeh upgrade` in the workspace.
Then open the workspace in Claude Code and ask in plain language, for example "learn how the shop works as a customer" or "run the smoke tests". Claude picks and runs the harness commands; the tests it produces are plain Playwright and run in CI without AI. See [docs/claude-guide.md](docs/claude-guide.md).

`qeh init` pins the current Playwright, installs Chromium, writes the workspace layout, builds the version-matched knowledge base and installs the agents, skills and slash commands for Claude Code. Open the workspace in Claude Code and use `/qe-init`, `/qe-import`, `/qe-discover`, `/qe-plan`, `/qe-generate`, `/qe-run`, `/qe-audit`, `/qe-triage` or `/qe-heal`; `/qe-learn` records a correction so every session and agent reuses it.

## Documentation

New here? Follow the [Quick start](#quick-start), then [Part 1 of the user guide](docs/user-guide.md#part-1-end-to-end-walkthrough) end to end, and [Using the harness with Claude](docs/claude-guide.md) to drive it in plain language. Every document has a navigation bar at the top to move between them.

| Document | What it covers |
| --- | --- |
| [User guide](docs/user-guide.md) | End-to-end walkthrough (install, configure, import or discover cases, generate, run, audit, triage and heal, CI), a command summary, configuration keys and file formats, troubleshooting |
| [Using the harness with Claude](docs/claude-guide.md) | Setup in Claude Code and Claude Desktop, what to ask for, slash commands, lessons, approvals and what runs in CI |
| [Command reference](docs/commands.md) | Every `qeh` command: what it does, when to use it, prerequisites, options, output and an example; the result envelope and BLOCKED approvals |
| [Requirements specification](docs/requirements-specification.md) | Goals, personas and use cases, functional and non-functional requirements, acceptance criteria, risks and decisions |
| [Changelog](CHANGELOG.md) | What changed in each release |
| [Contributing](CONTRIBUTING.md) | Development setup, pull requests and the release process |
| [Security policy](SECURITY.md) | How to report a vulnerability privately |
| [Code of conduct](CODE_OF_CONDUCT.md) | Community standards |
| [License](LICENSE) | Apache License 2.0 |

What a workspace gets, and the sources it is built from:

| Source | What it is |
| --- | --- |
| [Workspace `CLAUDE.md`](scaffold/workspace/CLAUDE.md) | The rules Claude follows in every workspace: golden rules, which command fits which request, how to handle BLOCKED results |
| [Agents](claude/agents/) | The 13 `qe-*` agents and their contracts (orchestrator, explorer, analyst, planner, generator, reviewer, healer, triager and more) |
| [Skills](claude/skills/) | The 21 skills with the conventions agents follow (Playwright, Gherkin, healing rules, accessibility, security, load, CI) |
| [Slash commands](claude/commands/) | `/qe-init`, `/qe-import`, `/qe-discover`, `/qe-plan`, `/qe-generate`, `/qe-run`, `/qe-audit`, `/qe-triage`, `/qe-heal`, `/qe-learn` |
| [Playwright cheat sheet](kb-content/cheatsheet.md) and [verified patterns](kb-content/patterns/) | Seed content of each workspace's version-matched knowledge base |
| [Examples](examples/) | A TestRail export and step library for TodoMVC, and `refapp`, a local reference shop with an OpenAPI spec |
| [Demo workspace](demo/) | A complete workspace on this harness, with its generated CI in [`.github/workflows/`](.github/workflows/) |

## How it works

| Situation | Commands | Human gate |
| --- | --- | --- |
| Test cases exist (TestRail CSV/XLSX/XML, spreadsheets, JSON) | `qeh import` (dry run), approve the mapping, `qeh import --apply`, `qeh render` | Mapping approval |
| Nothing is documented (URL and credentials only) | `qeh discover`, `qeh rules set`, `qeh plan --draft-cases`, `qeh render` | Rule decisions, plan |
| API with an OpenAPI or Swagger spec, or the inventory discovery inferred | `qeh plan --from-spec`, `qeh render` | Cross-user cases |
| Non-functional audit | `qeh audit [--scopes performance,load,accessibility,compatibility,visual,security]` | Baselines, security scope file |
| Maintenance | `qeh run --impact`, `qeh triage`, `qeh heal bundle/check/pr` | Heal pull requests, filing defects |
| CI | `qeh ci generate/validate` for GitHub Actions, GitLab CI, Jenkins | Pull request |

Canonical cases (`apps/<app>/cases/**/*.case.yaml`) are the source of truth. Tests are rendered deterministically from them; the step library (`tests/steps/*.steps.ts`, written by the generator agent) serves both Playwright specs and Gherkin features. Quality gates G1 to G9 (`qeh gate all`) accept or reject generated code; G8 needs an independent review.

## Commands

| Command | Purpose | When to use |
| --- | --- | --- |
| `init`, `app add`, `app list` | Scaffold a workspace; add or list applications | Once per product; when adding an application |
| `doctor` | Validate tools, config, layout, secrets and knowledge base | After setup, after every config change |
| `upgrade` | Move the workspace to the installed harness version | After updating the harness |
| `kb refresh/search/status/verify/sync-agents` | Version-matched Playwright knowledge base | After Playwright upgrades; before writing code; `status --strict` in CI |
| `import`, `cases list/validate` | Import existing cases; inspect and validate them | When cases already exist (UC-1) |
| `auth login` | Save a hand-made sign-in per role | Push/SMS MFA or SSO roles |
| `discover`, `stop`, `rules list/set` | Crawl the app, build the model and rule hypotheses; approve rules | Undocumented applications (UC-2) |
| `plan` | Coverage plan, draft cases, API cases from OpenAPI | After discovery or with a spec (UC-3) |
| `render` | Render cases to Playwright specs and Gherkin features | After cases or steps change; `--check` in CI |
| `gate ...`, `review` | Quality gates G1-G9 and review verdicts | Before merging generated tests |
| `run` | Run tests through Playwright Test | Locally and in CI with a profile |
| `audit`, `a11y-accept` | Non-functional scopes; accept accessibility debt | Scheduled or pre-release audits |
| `results list/diff/merge/prune` | Inspect, compare, merge and prune runs | After runs; after sharded CI |
| `data seed/sweep/catalog` | Seed, clean up and catalog test data | Before runs; scheduled clean-up |
| `triage`, `triage-file`, `heal bundle/check/pr`, `sync testrail` | Classify failures, file defects, heal tests, report to TestRail | After a failing run |
| `guard scan/target` | Secret scan; allowlist and environment-class check | Pre-commit; before new targets |
| `ci generate/validate` | Write and validate pipelines | CI setup and changes |
| `agents build`, `mcp` | Compose qe-* agents; serve tools over MCP | After model-policy changes; started by Claude Code |
| `lessons add/list` | Record and list the team's corrections to the agents (`lessons.md`) | When you correct an agent; `/qe-learn` in Claude Code |

Every command takes `--json` for structured output and writes one redacted line to `.qeh/logs/`. See [docs/commands.md](docs/commands.md) for the full reference: prerequisites, options, outputs and examples for each command.

When a command lacks data or reaches a step a person must sign off, it stops before changing anything and reports BLOCKED with what it needs. In a terminal it asks and continues; in CI it exits with code 2 and lists approval ids for `--approve` (see [Missing data and approvals](docs/commands.md#missing-data-and-approvals)).

## Safety by construction

Hosts outside an environment's allowlist are never touched (also enforced on agent browser navigation by a hook). Production-class environments are read-only: no form submits, data changes or load. Destructive actions are never executed during discovery. The security scope refuses to run without a signed-off `security-scope.yaml`. Secrets appear in config only as `env:NAME` references; a commit hook and `guard scan` reject literals, and run artifacts are scrubbed before upload.

## Acceptance criteria

| ID | Criterion | Status and evidence |
| --- | --- | --- |
| AC-01 | Empty folder to green seed test in under 10 minutes | Met: `harness` CI job runs it in the Playwright container; about 40-100 s locally |
| AC-02 | 500-case TestRail export in CSV, XLSX and XML imports; re-import changes nothing | Met: `test/importer.test.ts`; all standard fields map, custom fields are preserved under `extra` (the "99% mapped" metric is read as standard fields) |
| AC-03 | Same cases render as Playwright and Gherkin, both suites pass | Met: TodoMVC in both styles, 13 tests green; golden files in `test/golden/` |
| AC-04 | URL and two role credentials give model, 10+ rule hypotheses, 80%+ route coverage, runnable tests | Met on `examples/refapp`: 8/8 routes, 29 hypotheses, 26 drafted tests green |
| AC-05 | OpenAPI: every operation validated, negative test per operation with inputs, coverage report agrees | Met on the refapp spec (7/7, 3/3); both Petstore specs generate a happy path for every operation |
| AC-06 | Each scope detects an injected regression and fails the policy | Met: slow page (performance and load), contrast failure, missing header, Firefox-only bug (`REFAPP_BREAK`) |
| AC-07 | Playwright bump: refresh pull request, strict mode blocks, removed API fails the compile gate | Met: simulated 1.64.1 to 1.65.2 upgrade |
| AC-08 | CI templates validate and run the smoke suite with merged shards on GitHub, GitLab and Jenkins | Met on GitHub Actions (`demo/`, 2 shards merged). GitLab and Jenkins: generated and validated, not run here |
| AC-09 | Healer fixes a locator, refuses weakening, classifies a product defect | Met: `heal check` and triage, verified on TodoMVC and refapp |
| AC-10 | Security refuses off-allowlist hosts and a missing scope file; production refuses submits | Met: `test/scopes.test.ts`, `test/guard.test.ts` |
| AC-11 | A planted secret appears nowhere in logs, traces, results or model context | Met for text artifacts: a real traced run, 34 files incl. nested zips and the HTML report, 0 hits; see limitations |
| AC-12 | Two apps run independently | Met: `test/init.test.ts` |

## Known limitations

- Screenshots and video can show a secret typed into a field; images cannot be scrubbed, so the capture policy is the control.
- GitLab CI and Jenkins pipelines have not run on real servers; `qeh ci validate` uses `glab ci lint` and the Jenkins declarative linter when they are available.
- ZAP and k6 run through a local binary, Docker or nerdctl; in GitHub container jobs k6 is installed as a binary and ZAP needs a non-container job.
- Discovery infers behaviour, not intent: every rule waits for a person, and UI-copy hypotheses need the analyst agent.
- A defect and a changed locator can look alike; triage reads the page snapshot at failure and marks low-confidence cases for the triager agent.

## Repository layout

| Path | Contents |
| --- | --- |
| `src/` | The `qeh` CLI and primitives: config, import, discovery, rendering, gates, scopes, triage, heal, CI, sync, knowledge base, MCP server |
| `src/steps.ts`, `src/api-runtime.ts`, `src/data-runtime.ts` | Runtime entries `@harshasuraweera/playwright-harness/steps`, `@harshasuraweera/playwright-harness/api`, `@harshasuraweera/playwright-harness/data` used by generated tests |
| `scaffold/`, `templates/`, `ci-templates/` | Workspace scaffold, renderer templates and CI templates (overridable from a workspace's `templates/` and `ci/`) |
| `claude/` | Agents, skills and slash commands installed into a workspace's `.claude/` |
| `kb-content/` | Cheat sheet and verified Playwright patterns for the knowledge base |
| `examples/` | TodoMVC export and step library; `refapp`, a local reference shop with an OpenAPI spec |
| `demo/` | A workspace on this harness, run by CI |
| `test/` | Unit, golden-file and integration tests (`npm test`; set `QEH_IT_WORKSPACE` for the integration tests) |

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Please follow the [Code of Conduct](CODE_OF_CONDUCT.md) and report security issues privately as described in [SECURITY.md](SECURITY.md).

## Decisions

The open decisions in section 17 of the specification follow its recommendations: npm CLI first with Claude Code agents and skills installed per workspace (D-1), TypeScript (D-2), playwright-bdd (D-3), one YAML file per canonical case (D-4), CI artifacts plus committed summaries (D-6), tiered models per agent (D-8), one workspace per team with per-repository installs supported (D-10).

## License

Licensed under the Apache License, Version 2.0. Copyright 2026 Harsha Suraweera. See [LICENSE](LICENSE).
