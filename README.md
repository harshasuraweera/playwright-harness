# AI QE Harness (`@qeh/core`)

A drop-in workspace that lets Claude act as a full-stack quality engineer on top of deterministic Playwright tests. The full requirements are in [docs/requirements-specification.md](docs/requirements-specification.md).

## Quick start

```sh
npm install && npm run build
node dist/cli.js init ../my-qe-workspace --app shop --url https://staging.shop.example/
cd ../my-qe-workspace
npx qeh doctor
npx qeh run --app shop --profile smoke
```

`qeh init` resolves the current `@playwright/test` version, pins it exactly, installs Chromium, and writes the workspace layout from section 11 of the specification.

## Repository layout

| Path | Contents |
| --- | --- |
| `src/cli.ts` | `qeh` command line entry |
| `src/config/` | Typed, layered configuration (defaults, `qe.config.ts`, `app.config.ts`, env vars, flags) |
| `src/core/` | Result envelope, redaction filter, secret references |
| `src/commands/` | Primitives: `init`, `app add`, `doctor`, `guard`, `run`, `gate compile`, Claude Code hooks |
| `src/kb/` | Knowledge system: sources, docs filtering and chunking, release notes, API surface, refresh, search, verify, agent sync |
| `src/mcp/` | `qeh mcp` stdio server exposing `kb_search`, `kb_status`, `gate_compile` |
| `kb-content/` | Harness-authored cheat sheet and verified Playwright patterns, copied into each knowledge base |
| `src/cases/`, `src/importer/` | Canonical case schema; readers, presets, mapping and diff-aware import |
| `src/render/`, `templates/` | Renderers, template engine and default templates (overridable from a workspace's `templates/`) |
| `src/steps.ts` | `@qeh/core/steps` runtime: `defineStep` for the style-neutral step library |
| `claude/` | Agent, skill and slash-command sources installed into a workspace's `.claude/` by `qeh agents build` |
| `src/agents/`, `src/commands/gates.ts` | Agent composition; quality gates G2 to G8 and review records |
| `examples/todomvc/` | TestRail-format export and step library for the TodoMVC reference app |
| `examples/refapp/` | Local reference shop (two roles, forms, JSON API, OpenAPI spec): `node examples/refapp/server.mjs` |
| `src/scopes/` | Audit scopes, shared result schema, policy and the `qeh audit` orchestrator |
| `src/triage/`, `src/heal/`, `src/sync/` | Triage, healing primitives and tracker sync |
| `src/ci/`, `ci-templates/` | CI generators and validation; provider templates (override from a workspace's `ci/<provider>/`) |
| `src/discover/`, `src/plan/`, `src/api/`, `src/api-runtime.ts` | Discovery, rule inference, risk map, coverage plan; API case generation and the `@qeh/core/api` runtime |
| `scaffold/` | Files copied into a new workspace (a leading `_` becomes `.`) |
| `test/` | Harness tests (`npm test`, Node test runner) |

## Decisions adopted

The recommended answers in section 17 are adopted: npm CLI first with a plugin wrapper later (D-1), TypeScript (D-2), playwright-bdd (D-3), one YAML file per canonical case (D-4), first tracker set by the pilot team (D-5), CI artifacts plus committed summaries (D-6), spike Playwright MCP against CLI (D-7), tiered models per agent (D-8), no device grid in v1 (D-9), one workspace per team with per-repo installs also supported (D-10).

## Status

| Area | State |
| --- | --- |
| Foundation: config model, `init`, `app add`, `doctor`, `guard scan/target`, `run`, run manifest and summaries, secret redaction, commit hook | Done; AC-01, AC-10 (policy level), AC-11 (redaction level) and AC-12 covered by tests |
| Knowledge system: `kb refresh` (docs at the matching tag, types, release notes, deprecations, patterns, cheat sheet, agent sync, `--pr`), `kb search`, `kb status`, `kb verify`, MCP server, compile gate (G1, G9), post-edit hook | Done; AC-07 verified with a simulated 1.64.1 to 1.65.2 upgrade. Weekly schedule and canary (FR-KB-06, FR-KB-12) arrive with the CI phase; companion packs (FR-KB-13) with their scopes |
| Canonical case schema; importer for TestRail CSV/XLSX/XML, generic CSV/XLSX and JSON (presets, mapping proposal and approval gate, dry run, quality queue, masking, diff-aware re-import, stale tests, selection); renderers for Playwright and Gherkin (playwright-bdd) from one step library, templates, manual-edit protection, traceability matrix | Done; AC-02 and AC-03 covered by tests, 10,000 cases import in about 33 s. Gherkin language other than English, Xray/Zephyr/qTest presets and tracker write-back are later |
| Agents (7 `qe-*`, three composed from Playwright's planner, generator and healer through overlays), 9 skills, 6 slash commands, model policy, `qeh agents build`, navigation allowlist hook | Done; `/qe-discover`, `/qe-audit`, `/qe-triage` and the explorer, analyst, API, scope, triager and CI agents arrive with their primitives |
| Quality gates: G1/G9 `gate compile`, G2/G3/G7 `gate static`, G4 `gate stability`, G5 `gate isolation`, G8 `review` + `gate review`, `gate all` | Done; G6 sensitivity (should) is later |
| Discovery (`qeh discover`: sign-in per role incl. TOTP and interactive, budgeted safe crawl, client-side constraint probes, permission matrix, API inventory, inferred OpenAPI, kill switch `qeh stop`), business-rule hypotheses with stable IDs (`qeh rules`), risk map, coverage plan and cases drafted from approved rules (`qeh plan --draft-cases`), `@characterization` | Done; AC-04 verified against `examples/refapp` (8/8 routes, 29 hypotheses, 26 drafted tests green) |
| API scope (`qeh plan --from-spec`): OpenAPI 3 and Swagger 2, happy path with schema validation, negative, auth matrix, stateful flows, cross-user (proposed), coverage report; `@qeh/core/api` runtime | Done; AC-05 verified on the refapp spec (7/7 operations, 28 tests green) and generation checked on both Petstore specs |
| Non-functional scopes in one result schema with a per-scope policy (`qeh audit`): performance (Lighthouse, median of N runs, budgets with tolerance, history), accessibility (axe-core at a WCAG level, keyboard and dialog focus, reflow, baseline with owner and expiry via `qeh a11y-accept`), compatibility (browser and device matrix, browser-specific failures, breakpoint sweep), visual (masked screenshots against reviewed baselines), security baseline (signed-off scope file, passive headers/cookies/CORS/mixed content/disclosure/TLS, authorization and session checks, opt-in benign probes, OWASP and ASVS mapping) | Done; AC-06 verified on `examples/refapp` with `REFAPP_BREAK=slow,contrast,header,firefox`, AC-10 refusals covered by tests. ZAP and k6 packs are later |
| Triage (`qeh triage`: evidence-based classification incl. the page snapshot at failure, root-cause groups, defect drafts, flake rate and quarantine proposals); healing (`qeh heal bundle`, `heal check` enforcing allowed and forbidden changes against Git, `heal pr` with a three-attempt cap) | Done; AC-09 verified: locator heal accepted, weakening refused, Firefox regression classified as a product defect |
| CI (`qeh ci generate/validate`) for GitHub Actions, GitLab CI and Jenkins: pinned Playwright image, qeh-only steps, sharding with `qeh results merge`, schedules, policy, secrets by reference, opt-in agent jobs, weekly audit, KB refresh and canary | GitHub Actions: AC-08 met on pull request #1 (`demo/` workspace, smoke suite on Chromium, Firefox and WebKit in 2 shards, merged report green). GitLab CI and Jenkins: generated and validated structurally; running them needs those servers |
| Tracker sync: TestRail results (`qeh sync testrail`), defects to GitHub Issues or Jira with de-duplication (`qeh triage-file`); dry run until `--send` | Done; payloads verified locally, not sent to live trackers |
| Harness self-CI (`.github/workflows/harness.yml`): type-check, unit and golden-file render tests (FR-TD-03), AC-01 in the Playwright container, integration tests | Done |
| Artifact scrubbing (FR-RES-05, AC-11): credential headers, configured secret values and token patterns removed from traces, blob reports, HAR, the HTML report's embedded data and text results | Done; a planted secret was found nowhere in 34 files of a real traced run |
| `qeh results list/diff/prune` (FR-RES-03); `qeh data seed/sweep/catalog` with `@qeh/core/data` (FR-DATA-03..06); app fixtures in rendered tests | Done |
| `qeh upgrade` with `qeh.lock.json` (NFR-MNT-01, FR-CFG-07): migrations, unedited scaffold files replaced, edited ones proposed, settings merged | Done |
| Impact-based selection (FR-EXE-06): `qeh run --impact <base>`, wired into pull-request pipelines | Done |
| Shuffle with a recorded seed (`qeh run --shuffle`, gate G5) and named test locks from cases (FR-EXE-02); Gherkin keywords in any Cucumber dialect (FR-TD-04); structured primitive and agent logs in `.qeh/logs/`, rule decisions with who and when (NFR-OBS-01); optional ZAP baseline in the security scope (FR-SEC-05) | Done; German features, a lock and a shuffled run verified on TodoMVC; ZAP verified against its report format only (no Docker daemon here) |
| k6 load-test pack (FR-PERF-05, could) | Not started |
| Healing, triage, CI generators, tracker sync | Planned |
