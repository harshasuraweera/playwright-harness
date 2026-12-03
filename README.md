# AI QE Harness (`@qeh/core`) 1.0

A drop-in workspace that lets Claude act as a full-stack quality engineer on top of deterministic Playwright tests. Install it into an empty folder, point it at an application, and it imports or discovers what to test, generates tests in Playwright or Gherkin style, runs functional, API, performance, load, accessibility, compatibility, visual and security scopes, heals and triages failures, and publishes results through CI. No LLM sits in the test execution path; people approve every point where AI inference can be wrong.

The [user guide](docs/user-guide.md) walks through the whole workflow end to end and documents every command, configuration key and file format. The full requirements are in [docs/requirements-specification.md](docs/requirements-specification.md). `demo/` is a working workspace for the TodoMVC reference app, run by this repository's CI.

## Quick start

```sh
git clone https://github.com/harshasuraweera/pw-harness.git && cd pw-harness
npm install                      # builds dist/ through the prepare script
node dist/cli.js init ../my-qe --app shop --url https://staging.shop.example/
cd ../my-qe
npx qeh doctor                   # tools, config, layout, secrets, knowledge base
npx qeh run --app shop --profile smoke
```

`qeh init` pins the current Playwright, installs Chromium, writes the workspace layout, builds the version-matched knowledge base and installs the agents, skills and slash commands for Claude Code. Open the workspace in Claude Code and use `/qe-init`, `/qe-import`, `/qe-discover`, `/qe-plan`, `/qe-generate`, `/qe-run`, `/qe-audit`, `/qe-triage` or `/qe-heal`.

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

| Area | Commands |
| --- | --- |
| Workspace | `init`, `app add`, `doctor`, `upgrade`, `agents build`, `stop` |
| Knowledge base | `kb refresh [--pr]`, `kb search`, `kb status [--strict]`, `kb verify`, `kb sync-agents`, `mcp` |
| Intake | `import`, `cases list/validate`, `discover`, `rules list/set`, `plan [--draft-cases \| --from-spec]` |
| Tests | `render [--style] [--check]`, `run [--profile] [--impact] [--shuffle] [--shard]`, `gate compile/static/stability/isolation/review/all`, `review` |
| Scopes | `audit`, `a11y-accept` |
| Results and data | `results list/diff/prune/merge`, `data seed/sweep/catalog` |
| Maintenance | `triage`, `triage-file`, `heal bundle/check/pr`, `sync testrail` |
| Safety | `guard scan [--staged]`, `guard target` |
| CI | `ci generate`, `ci validate` |

Every command takes `--json` for structured output and writes one redacted line to `.qeh/logs/`.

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
| `src/steps.ts`, `src/api-runtime.ts`, `src/data-runtime.ts` | Runtime entries `@qeh/core/steps`, `@qeh/core/api`, `@qeh/core/data` used by generated tests |
| `scaffold/`, `templates/`, `ci-templates/` | Workspace scaffold, renderer templates and CI templates (overridable from a workspace's `templates/` and `ci/`) |
| `claude/` | Agents, skills and slash commands installed into a workspace's `.claude/` |
| `kb-content/` | Cheat sheet and verified Playwright patterns for the knowledge base |
| `examples/` | TodoMVC export and step library; `refapp`, a local reference shop with an OpenAPI spec |
| `demo/` | A workspace on this harness, run by CI |
| `test/` | Unit, golden-file and integration tests (`npm test`; set `QEH_IT_WORKSPACE` for the integration tests) |

## Decisions

The open decisions in section 17 of the specification follow its recommendations: npm CLI first with Claude Code agents and skills installed per workspace (D-1), TypeScript (D-2), playwright-bdd (D-3), one YAML file per canonical case (D-4), CI artifacts plus committed summaries (D-6), tiered models per agent (D-8), one workspace per team with per-repository installs supported (D-10).
