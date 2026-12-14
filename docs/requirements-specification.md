# AI QE Harness - Requirements Specification

<!-- nav -->
[README](../README.md) · [User guide](user-guide.md) · [Using with Claude](claude-guide.md) · [Command reference](commands.md) · **Requirements** · [Changelog](../CHANGELOG.md) · [Contributing](../CONTRIBUTING.md) · [Security](../SECURITY.md)
<!-- /nav -->

Dec 2, 2026 · @Harsha

<!-- toc -->
## Contents

- [1. Purpose and scope](#1-purpose-and-scope)
- [2. Personas and use cases](#2-personas-and-use-cases)
- [3. Operating modes](#3-operating-modes)
- [4. Test case intake and import](#4-test-case-intake-and-import)
- [5. Application discovery and business-rule inference](#5-application-discovery-and-business-rule-inference)
- [6. Test design, canonical format and output styles](#6-test-design-canonical-format-and-output-styles)
- [7. Test scopes](#7-test-scopes)
- [8. Execution, healing, triage and reporting](#8-execution-healing-triage-and-reporting)
- [9. Playwright knowledge system](#9-playwright-knowledge-system)
- [10. Agents, skills and core primitives](#10-agents-skills-and-core-primitives)
- [11. Workspace layout, test data and results](#11-workspace-layout-test-data-and-results)
- [12. CI/CD runner requirements](#12-cicd-runner-requirements)
- [13. Configuration model](#13-configuration-model)
- [14. Non-functional requirements](#14-non-functional-requirements)
- [15. Quality gates and acceptance criteria](#15-quality-gates-and-acceptance-criteria)
- [16. Phased delivery roadmap](#16-phased-delivery-roadmap)
- [17. Risks, assumptions and open decisions](#17-risks-assumptions-and-open-decisions)
- [Sources](#sources)
<!-- /toc -->

## 1. Purpose and scope

The QE Harness is a drop-in workspace that lets Claude act as a full-stack quality engineer: install it into an empty folder, point it at an application, and it imports or discovers what to test, generates tests, runs them across scopes, heals and triages failures, and publishes results through CI.

**Goals**

- **G1** Install into an empty folder with one command and reach a passing seed test in under 10 minutes.
- **G2** Work with or without documentation: from test-case exports and specs, or from credentials alone.
- **G3** Cover web UI and REST APIs, plus performance, accessibility, compatibility, mobile views, visual and security scopes.
- **G4** Let the user choose the output style (Playwright specs, BDD Gherkin, or both) and the scopes for each run.
- **G5** Keep cases, test data, results, reports and CI configs in one fixed, documented layout.
- **G6** Write Playwright code from current, version-matched Playwright knowledge stored in the harness and refreshed on a schedule, not from model memory.
- **G7** Run deterministic tests in CI with no LLM in the execution path; use the LLM only for authoring, healing and triage.
- **G8** Keep a human approval point wherever AI inference can be wrong: inferred business rules, test plans, heals, baseline updates.

**Non-goals for v1**

- Native mobile and desktop apps (Appium and similar). Playwright covers web, responsive web and Electron; native apps are an extension point.
- Load and stress testing (an extension in a later phase) and penetration testing. The security scope is a baseline check, not a pen test.
- Replacing a test-management tool. When TestRail or Jira is used it stays the system of record, and the harness syncs with it.
- Changing the application under test or its production data.

**Definitions**

- **Workspace**: the folder the harness is installed into.
- **AUT**: the application under test. One workspace can hold several.
- **Canonical case**: a test case in the harness's own neutral format, independent of its source (TestRail, Gherkin, discovery) and of its output style.
- **App model**: the structured description of an AUT built by discovery or from specs: routes, forms, roles, flows, API calls, rules.
- **KB**: the local, version-matched knowledge base of Playwright and related tool documentation (section 9).

## 2. Personas and use cases

Six personas use the harness, and nine use cases define what it must handle.

| Persona | What they need |
| --- | --- |
| QE lead | Choose scopes and styles, approve plans and inferred rules, see coverage and trends |
| Automation engineer | Generate, review and extend tests; own the conventions |
| Manual tester or analyst | Bring existing cases (for example TestRail exports), review Gherkin, never touch code |
| Developer | Fast PR-level checks and a clear reason when something fails |
| DevOps or CI owner | Pipelines on GitHub Actions, GitLab or Jenkins; artifacts; secrets handling |
| Security or accessibility specialist | Repeatable baseline scans with evidence mapped to standards |

| ID | Situation | Inputs | Result |
| --- | --- | --- | --- |
| UC-1 | Test cases exist, no automation | TestRail export (CSV, XLSX, XML) or JSON, AUT URL, credentials | Automated tests in the chosen style, tagged with the source case IDs |
| UC-2 | Nothing is documented | URL and credentials only | App model, business rules for approval, test plan, generated tests |
| UC-3 | API with a spec | OpenAPI file or URL, auth details | Contract, negative, auth and flow tests plus an operation coverage report |
| UC-4 | API without a spec | Traffic captured during UI discovery (HAR) | Inferred API description and API tests |
| UC-5 | Non-functional audit | URL, credentials, thresholds | Performance, accessibility, cross-browser, mobile and baseline security verdicts |
| UC-6 | Cases, spec and live app all exist | All of the above | Cases reconciled against the live app: gaps, outdated cases, undocumented behaviour |
| UC-7 | Maintenance | PR diff or a failing nightly run | Impact-selected tests, heal proposals, triaged failures with tickets |
| UC-8 | Migration | Existing Selenium or Cypress suite | Playwright equivalents with a parity report |
| UC-9 | Several applications | Multiple AUTs | One isolated folder per AUT on a shared harness |

## 3. Operating modes

The harness has six modes. They differ only in how the app model and canonical cases are produced; everything after that follows one shared pipeline.

| Mode | Command | Input | Output | Human gate |
| --- | --- | --- | --- | --- |
| M0 Bootstrap | `qeh init` | Empty folder, optional target URL and preferences | Workspace scaffold, KB, seed test, config | Confirm config |
| M1 Import | `qeh import` | Test-case files and a mapping | Canonical cases, import report | Approve mapping |
| M2 Discover | `qeh discover` | URL, credentials, roles, crawl budget | App model, rule hypotheses, risk map | Approve rules and plan |
| M3 Spec-driven | `qeh plan --from-spec` | OpenAPI, GraphQL schema, Gherkin, PRD | Canonical cases, API inventory | Approve plan |
| M4 Audit | `qeh audit` | URL, scopes, thresholds | Scope verdicts and evidence | None (read-only) |
| M5 Maintain | `qeh heal`, `qeh triage`, `qeh impact` | Failing run or git diff | Heal PR, triage report, selected tests | Review the PR |

**Shared pipeline**

1. **Intake:** import, discover or read specs, producing the app model and canonical cases.
2. **Plan:** a risk-ranked coverage plan per scope, approved by a human.
3. **Generate:** tests rendered in the chosen style.
4. **Verify:** quality gates (section 15) accept or reject each test.
5. **Run:** locally or in CI, across the selected scopes, browsers and devices.
6. **Report and sync:** unified results, tracker updates, history.
7. **Learn:** failures go to the Healer and Triager; changes feed back into the app model.

**Requirements**

- **FR-MODE-01** Modes can be combined in one session (UC-6).
- **FR-MODE-02** Every step writes its output as files in the workspace, so any step can be inspected, edited by hand or repeated.
- **FR-MODE-03** Interactive operation (Claude chat with approvals) and headless operation (CI or scheduled, with approvals done through pull requests) both work.
- **FR-MODE-04** Re-running a step with unchanged inputs produces no file changes.

## 4. Test case intake and import

The importer turns any supported test-case export into canonical cases without the user writing code, and states exactly what it could not map. Priority: **M** = must for v1, **S** = should, **C** = could.

| ID | Pri | Requirement |
| --- | --- | --- |
| FR-IMP-01 | M | Read CSV, XLSX, XML and JSON files; UTF-8 with or without BOM; multi-sheet XLSX; stream files of 10,000+ cases |
| FR-IMP-02 | M | Ship presets for TestRail exports (CSV, Excel, XML) and a generic column-based preset; Xray, Zephyr and qTest presets are S |
| FR-IMP-03 | M | Auto-detect format and preset, propose a field mapping (source column or XPath to canonical field), and save it as an editable mapping file |
| FR-IMP-04 | M | Support both step styles: separated steps with a per-step expected result, and free-text steps with one expected result |
| FR-IMP-05 | M | Preserve source ID, section hierarchy, priority, type, preconditions, references (such as Jira keys) and custom fields; unmapped fields are kept under `extra`, never dropped |
| FR-IMP-06 | M | Dry-run by default: report counts, mapped and unmapped columns, duplicates, empty steps and ambiguous steps before writing anything |
| FR-IMP-07 | M | Quality-check every case for missing steps, missing expected results, vague wording and compound steps; queue problem cases as `needs-clarification` instead of guessing |
| FR-IMP-08 | M | Idempotent, diff-aware re-import: unchanged cases untouched; added, changed and removed cases reported; linked tests marked stale |
| FR-IMP-09 | M | Derive a stable canonical ID from the source ID so tests, tags and results stay linked across imports |
| FR-IMP-10 | S | Also accept Gherkin `.feature` files, Markdown plans, Postman collections, OpenAPI, GraphQL schemas, HAR files and PRDs (md, docx, pdf) |
| FR-IMP-11 | S | Write results back to TestRail (run, result, defect link) and link Jira issues, with tokens from secrets |
| FR-IMP-12 | S | Select what to import and automate by section, priority, tag or ID list; mark cases that cannot be automated as `manual-only` with a reason |
| FR-IMP-13 | C | Import directly from the TestRail or Jira APIs instead of files |
| FR-IMP-14 | M | Never write secrets or personal data to logs; ignore attachments with a warning |

A mapping file looks like this. The column names are illustrative; the real ones come from the user's export.

```yaml
preset: testrail-csv
map:
  id: "ID"
  title: "Title"
  section: "Section Hierarchy"
  priority: "Priority"
  preconditions: "Preconditions"
  steps: "Steps (Step)"
  expected: "Steps (Expected Result)"
  refs: "References"
```

## 5. Application discovery and business-rule inference

When a team has no written requirements, the harness works out what the application does by using it with the credentials it is given. Discovery observes behaviour, not intent: a defect and a rule look identical from outside, so no observation becomes a requirement until a human approves it.

| ID | Pri | Requirement |
| --- | --- | --- |
| FR-DIS-01 | M | Sign in with credentials: form login, session reuse per role through `storageState`, SSO or MFA through a TOTP secret or a one-time interactive login that saves the session. Passwords are never written to the app model |
| FR-DIS-02 | M | Crawl within configurable budgets (pages, depth, time, per role), restricted to the origin plus an explicit allowlist, with state de-duplication |
| FR-DIS-03 | M | Safe by default: classify each action before executing it, deny destructive ones (delete, pay, send, log out, purge), and submit forms only with synthetic data in environments marked `mutable` |
| FR-DIS-04 | M | Represent pages as accessibility-tree snapshots (through Playwright MCP or CLI); use screenshots only where visual meaning matters |
| FR-DIS-05 | M | Build the app model: routes, page types, components, forms with fields and client-side validation, navigation graph, modals and states, roles and permission differences |
| FR-DIS-06 | M | Capture network traffic during discovery to build an API inventory (endpoints, methods, payload shapes, auth, status codes) and an inferred OpenAPI file |
| FR-DIS-07 | M | Infer business-rule hypotheses from field constraints, validation and error messages, UI copy, boundary probing, state changes, permission differences and API contracts |
| FR-DIS-08 | M | Give every hypothesis an ID, statement, evidence references, confidence (high, medium, low) and status (proposed, approved, rejected, defect-suspected) |
| FR-DIS-09 | M | Generate requirement tests only from approved rules; tests built on unapproved observations are tagged `@characterization` |
| FR-DIS-10 | M | Produce a risk map that ranks flows by business impact (authentication, payment, data change, personal data) and likelihood of change, and use it to drive the plan |
| FR-DIS-11 | S | Discover as each configured role and diff what each can see and do (permission matrix) |
| FR-DIS-12 | S | Re-discover on demand or on a schedule, and report a model diff that marks affected tests stale |
| FR-DIS-13 | S | Handle SPAs, iframes, shadow DOM, uploads, downloads, date pickers and infinite scroll; on CAPTCHA stop and ask, never bypass |
| FR-DIS-14 | M | Production guard: discovery in a production-class environment is read-only and needs explicit opt-in in config |
| FR-DIS-15 | C | Add a vision pass for meaning carried only visually, such as charts and unlabelled icons |

A business-rule hypothesis is stored like this, so a reviewer can approve or reject it with its evidence in view:

```yaml
id: BR-0042
statement: "Quantity must be between 1 and 99; values outside are rejected inline."
evidence:
  - kind: ui-validation      # constraint seen on the cart page
    ref: model/pages/cart.json#qty
  - kind: probe              # values 0 and 100 submitted on staging
    ref: evidence/BR-0042/probe-run.json
confidence: high
status: proposed             # proposed | approved | rejected | defect-suspected
```

## 6. Test design, canonical format and output styles

Every source (an import, discovery, a spec) ends up as the same canonical case, and renderers turn it into the chosen style. Switching between Playwright specs and Gherkin is therefore a config change, not a rewrite.

```yaml
id: TC-1042                    # stable, derived from the source ID
title: Checkout with a valid card
source: { kind: testrail, ref: C1042 }
scope: functional              # functional | api | a11y | perf | compat | security | visual
priority: high
tags: [smoke, checkout]
preconditions: [user-registered, cart-has-item]
data: { profile: standard-customer }
steps:
  - action: Open the cart and choose Checkout
    expected: Order summary shows the item and total
  - action: Pay with the test card
    expected: Confirmation page shows an order number
technique: state-transition    # equivalence | boundary | decision-table | state-transition | pairwise | error-guessing
rules: [BR-0042]               # approved business rules this case verifies
status: approved
```

| ID | Pri | Requirement |
| --- | --- | --- |
| FR-TD-01 | M | Validate canonical cases against a versioned schema; reject or flag invalid ones |
| FR-TD-02 | M | Provide three output styles: `playwright` (spec files with page objects or fixtures), `gherkin` (`.feature` files plus step definitions through a BDD runner that works with Playwright Test, such as playwright-bdd) and `both`. The style is set globally, per app, per suite or per run |
| FR-TD-03 | M | Rendering is deterministic: the same cases and config produce byte-identical files, checked by golden-file tests in the harness's own CI |
| FR-TD-04 | M | Style options in config: page objects, fixtures or flat; naming patterns; tag scheme; Gherkin language, `Background` and `Scenario Outline` use; traceability headers; data-driven parameters |
| FR-TD-05 | M | Users can override the templates in `templates/` without forking the harness |
| FR-TD-06 | M | Locator and assertion policy comes from the KB: prefer role, label and test-id locators; forbid brittle selectors (positional CSS, long XPath); use web-first assertions; no fixed sleeps |
| FR-TD-07 | M | Reuse before create: the generator searches existing page objects, fixtures and step definitions first and never duplicates one |
| FR-TD-08 | M | The planner applies a named design technique per case (equivalence, boundary, decision table, state transition, pairwise, error guessing) and records it in the case |
| FR-TD-09 | M | The user controls the kind of cases generated: by scope, priority, level (smoke, regression, exhaustive), depth (happy path, plus negative, plus boundary) and count limits |
| FR-TD-10 | M | Traceability: business rule, case, test file and result are linked by IDs and tags, and a matrix is generated |
| FR-TD-11 | S | Convert existing Playwright specs or Gherkin files back into canonical cases, for analysis and migration |
| FR-TD-12 | S | Migrate Selenium and Cypress suites through the canonical format, with a parity report |
| FR-TD-13 | S | Lint Gherkin: declarative wording, one behaviour per scenario, business language |
| FR-TD-14 | C | Additional renderers for Python, Java and .NET, which Playwright also supports |

TypeScript is the default language for v1.

## 7. Test scopes

Each scope is a pluggable pack (tooling, a skill, a runner, thresholds and a result mapping). Scopes are switched on per app and per run, and every scope reports into the same result schema with a pass, fail or warn verdict.

### Functional UI

- **FR-FUN-01** (M) Playwright Test with role, label and test-id locators, web-first assertions, isolated contexts, and no fixed sleeps.
- **FR-FUN-02** (M) Authentication through reusable `storageState` per role, created once in a setup project.
- **FR-FUN-03** (M) Cover happy path, validation, boundary, permission and error-state cases from approved rules and imported cases.
- **FR-FUN-04** (S) Network mocking for third-party and unstable dependencies, and a controllable clock for time-dependent behaviour.

### API

- **FR-API-01** (M) Read OpenAPI 3.x and Swagger 2 from a file or URL; if no spec exists, use the API inventory inferred during discovery.
- **FR-API-02** (M) For every operation generate a happy-path test with response validation against the schema (status, headers, body).
- **FR-API-03** (M) Generate negative tests: missing and invalid required fields, wrong types, boundary values, oversize payloads, unsupported content types.
- **FR-API-04** (M) Generate auth tests: no token, expired token, wrong role (401 and 403 matrix), and cross-user object access.
- **FR-API-05** (M) Generate stateful flows from resource dependencies (create, read, update, delete) with cleanup through the API.
- **FR-API-06** (S) Pagination, filtering, sorting, idempotency and rate-limit checks; contract-drift detection between spec and live responses.
- **FR-API-07** (M) Coverage report: operations, status codes and parameters covered versus the spec.
- **FR-API-08** (C) GraphQL support; property-based fuzzing alongside, for example Schemathesis.

### Performance (client side)

- **FR-PERF-01** (M) Run Lighthouse against Chromium launched by the harness, for mobile and desktop profiles, on public and signed-in pages.
- **FR-PERF-02** (M) Run each page N times (default 5) and judge the median, because single runs vary.
- **FR-PERF-03** (M) Budgets in config for LCP, CLS, TBT, TTFB, total transfer size and Lighthouse category scores, with a tolerance band; breaches fail or warn per policy.
- **FR-PERF-04** (S) Store history per page and show trends; flag regressions against the last accepted baseline.
- **FR-PERF-05** (C) Server-side load tests with k6 as a later extension pack.

### Accessibility

- **FR-A11Y-01** (M) Scan every discovered page and key state (open menu, modal, error state) with axe-core through `@axe-core/playwright`, against a configurable WCAG level (default 2.2 AA).
- **FR-A11Y-02** (M) Keyboard checks: tab order, visible focus, focus trap and return in dialogs, skip links.
- **FR-A11Y-03** (S) Reflow at 320 px width, 200% zoom, reduced motion, forced colours and contrast emulation.
- **FR-A11Y-04** (M) Accepted violations live in a baseline file with an owner and an expiry date; new violations fail.
- **FR-A11Y-05** (M) State plainly in the report that automated checks cover only part of WCAG, and list what needs manual review.

### Compatibility and mobile

- **FR-CMP-01** (M) Run the selected suites on Chromium, Firefox and WebKit as Playwright projects; branded Chrome and Edge channels optional.
- **FR-CMP-02** (M) Keep the browser matrix in config, with a default project for fast local runs and all projects in CI.
- **FR-CMP-03** (M) Mobile views through device descriptors (viewport, touch, user agent, orientation, geolocation), plus a responsive breakpoint sweep.
- **FR-CMP-04** (S) Report browser-specific failures separately from failures common to all browsers.
- **FR-CMP-05** (C) Connect to a cloud device or browser grid for real devices.

### Visual

- **FR-VIS-01** (S) Screenshot comparison with `toHaveScreenshot`, masks for dynamic regions, per-browser baselines, and baselines produced inside the pinned CI container so they match.
- **FR-VIS-02** (S) Baseline updates are explicit, reviewed in a pull request, and never automatic.

### Security (baseline)

- **FR-SEC-01** (M) Passive checks: security headers, cookie flags, CORS, mixed content, information disclosure, TLS basics.
- **FR-SEC-02** (M) Authorization checks: role matrix and object-level access with two test users.
- **FR-SEC-03** (M) Session checks: logout invalidates the session, no session reuse after logout, session fixation.
- **FR-SEC-04** (S) Input handling with benign probes for reflected XSS and injection error signatures, only on non-production targets.
- **FR-SEC-05** (S) Optional ZAP baseline or API scan in a container as a CI job.
- **FR-SEC-06** (M) Map every finding to OWASP Top 10 or ASVS and attach request and response evidence.
- **FR-SEC-07** (M) Refuse to run against any host that is not on the allowlist in the signed-off scope file (section 14).

## 8. Execution, healing, triage and reporting

Execution is deterministic Playwright. The LLM only appears afterwards, when a failure has to be repaired or explained, and it never weakens a test to make it pass.

### Execution

- **FR-EXE-01** (M) One entry command, `qeh run`, selects app, environment, scopes, tags, browsers, devices and shard, and wraps Playwright Test projects.
- **FR-EXE-02** (M) Parallel workers and sharding; a shuffle mode with a reproducible seed to expose hidden test dependencies; named locks for tests that share a resource.
- **FR-EXE-03** (M) Retry policy by environment (default 0 locally, 1 to 2 in CI). A test that passes only on retry is reported as flaky and counted, never hidden.
- **FR-EXE-04** (M) Capture policy by environment for traces, screenshots, video and HAR, with tokens and credentials scrubbed from artifacts.
- **FR-EXE-05** (M) Write a run manifest for every run: run ID, git SHA, environment, harness, Playwright and KB versions, model used, scopes, browsers.
- **FR-EXE-06** (S) Impact-based selection: map changed files and API routes to tests through the traceability matrix; fall back to the smoke set.

### Healing

- **FR-HEAL-01** (M) Start from the failing test, its trace and an accessibility snapshot of the page, and propose the smallest patch that fixes the cause.
- **FR-HEAL-02** (M) Allowed changes: locators, waits expressed as web-first assertions, test data, setup order, page-object updates.
- **FR-HEAL-03** (M) Forbidden changes: removing or weakening assertions, changing expected values, blanket try/catch, extra retries, and skipping a test without a linked ticket.
- **FR-HEAL-04** (M) When the evidence says the product is broken, do not heal: mark the failure `product-defect-suspected` and hand it to triage.
- **FR-HEAL-05** (M) At most three attempts per test. Every heal is delivered as a pull request with the reason and trace links, never pushed to a protected branch, and re-checked by the quality gates.

### Triage

- **FR-TRI-01** (M) Classify each failure as product defect, test defect, environment, data or flaky, with evidence and a confidence level.
- **FR-TRI-02** (M) Group failures that share a root cause (same error signature, endpoint or page) into one item.
- **FR-TRI-03** (M) Draft a defect report: title, steps, expected, actual, environment and build, suggested severity, trace, video and HAR links, linked case and rule IDs.
- **FR-TRI-04** (S) After approval, file to Jira, GitHub Issues or GitLab Issues, de-duplicate against open issues, and update the TestRail run.
- **FR-TRI-05** (S) Track flake rate per test over the last N runs and propose quarantine, with an owner and an expiry date, when it passes a threshold.

### Reporting

- **FR-REP-01** (M) Produce the Playwright HTML report, JUnit XML for CI systems, JSON, and a harness summary (`summary.md` and `summary.json`) with per-scope verdicts, coverage, traceability and flake statistics.
- **FR-REP-02** (M) Merge sharded results into one report.
- **FR-REP-03** (S) Trend views from stored history: pass rate, duration, flake rate, performance budgets and accessibility violations over time.
- **FR-REP-04** (S) Notifications as a pull-request comment, a Slack or Teams webhook, or email.
- **FR-REP-05** (C) Allure or other third-party report formats.

## 9. Playwright knowledge system

The harness must write Playwright code from current documentation, not model memory, because Playwright moves fast. Between v1.58.0 (January 26, 2026) and v1.65.0 (November 5, 2026) it shipped eight minor releases, most with breaking changes. The latest release on the [Releasebot feed](https://releasebot.io/updates/microsoft/playwright) is v1.65.1 (November 13, 2026); the feed was last updated November 14, so the build must resolve the live version at install time.

| Release | Change | Effect on AI-written code |
| --- | --- | --- |
| 1.65 (Nov 5) | TypeScript class fields follow `useDefineForClassFields`; an initializer that reads a constructor parameter property now throws | The common page-object pattern (`readonly submit = this.page.getByRole(...)` with `constructor(private page: Page)`) breaks |
| 1.65 (Nov 5) | Node.js 20 is no longer tested; Node 22, 24 and 26 are listed | CI images and local setup must pin Node 22 or newer |
| 1.64 (Oct 7) | Elements in hidden iframes count as hidden; `screen` is forwarded from device descriptors | Iframe and mobile-view tests can change outcome |
| 1.62 (Jul 24) | The MCP server and CLI are bundled (`npx playwright mcp`, `npx playwright cli`) | Browser tooling can match the test runner's version instead of `@latest` |
| 1.60 (May 11) | Long-deprecated APIs removed, for example the `videosPath` and `videoSize` context options | Snippets copied from older material fail to compile |

Playwright's own guidance is that its test-agent definitions "should be regenerated whenever Playwright is updated" ([Playwright Test Agents](https://playwright.dev/docs/test-agents)); the harness extends that idea to all of its Playwright knowledge.

**Layout of the knowledge base**

```
knowledge/
  playwright/
    1.65.1/                 # example: the installed version
      index.json            # sources, fetched_at, content hash per page
      docs/                 # documentation chunked by topic
      api/                  # API surface extracted from the type declarations
      release-notes/        # parsed into new, deprecated, breaking
      patterns/             # verified, tested snippets
      cheatsheet.md         # distilled, reviewed
      deprecations.json
    latest -> 1.65.1
  packs/
    axe-core/  lighthouse/  playwright-bdd/  zap/  k6/
```

| ID | Pri | Requirement |
| --- | --- | --- |
| FR-KB-01 | M | Use ordered sources: (1) the installed packages and their type declarations, the ground truth for what compiles; (2) the official documentation Markdown from the Playwright Git repository at the tag matching the installed version; (3) official release notes; (4) Playwright MCP and CLI documentation and the published site; (5) companion tools (axe-core, Lighthouse, the BDD runner, ZAP) at their pinned versions; (6) community material, labelled lower trust and never allowed to override 1 to 3. Probe for an `llms.txt` or similar index at build time, but do not depend on one |
| FR-KB-02 | M | Keep a version-matched KB for the installed version and a `latest` KB for what-is-new comparison |
| FR-KB-03 | M | Each KB holds chunked docs with source URL and content hash, the API surface extracted from type declarations, parsed release notes, a distilled cheat sheet, `deprecations.json` and verified patterns |
| FR-KB-04 | M | Provide local retrieval through `qeh kb search` and an MCP tool. Agents must query the KB before using any Playwright API they have not verified in the current session; a rule in `CLAUDE.md` and a hook enforce it |
| FR-KB-05 | M | Compile gate: all generated code is type-checked against the installed type declarations, so invented or removed APIs fail before any test runs |
| FR-KB-06 | M | Refresh weekly on a schedule, on demand with `qeh kb refresh`, and automatically when the `@playwright/test` version changes in the lockfile |
| FR-KB-07 | M | Before any generation, check KB age and version: warn when older than the configured limit (default 14 days) or mismatched, and block in strict mode |
| FR-KB-08 | M | A refresh opens a pull request holding the KB diff and a plain-language summary of new APIs, deprecations and breaking changes, plus the workspace files affected (found by scanning generated tests for deprecated or removed APIs) |
| FR-KB-09 | M | Detect change by content hash per page and skip unchanged pages. If a source cannot be reached, keep the previous KB and raise a visible warning |
| FR-KB-10 | M | Sync agent definitions: on each version bump run `npx playwright init-agents --loop=claude` into a temporary folder, diff against the installed definitions and merge upstream changes. Harness additions live in separate overlay files, never edited into generated ones |
| FR-KB-11 | M | Run every verified pattern as a real test in the harness CI against the pinned version, so documentation drift and regressions show up |
| FR-KB-12 | S | Weekly canary: run the harness's reference suite against the newest Playwright release and open an issue listing the failing patterns before the team upgrades |
| FR-KB-13 | S | Companion knowledge packs (axe-core, Lighthouse, BDD runner, ZAP, k6) with the same layout, refresh and verification |
| FR-KB-14 | S | Respect source terms: prefer the official Git repository (Apache-2.0) and release feeds over crawling rendered pages, rate-limit requests, keep attribution and source URLs, and send no secrets to any source |
| FR-KB-15 | S | Work offline once built, and allow the workspace to be vendored for air-gapped teams |
| FR-KB-16 | C | Show KB age, search hits per task and compile failures caused by unknown APIs in `qeh doctor` |

## 10. Agents, skills and core primitives

The harness has four layers. **Core primitives** are deterministic code with no LLM. **Skills** are Markdown procedures and domain knowledge. **Agents** are roles that combine skills with primitives. The **workspace profile** (section 13) holds the user's choices. Agents act on files and external systems only through primitives.

&#91;embedded content: layered architecture · agents, skills, profile, primitives, external systems\]

Read it top to bottom: agents are grouped by where they sit in the pipeline, skills and the profile feed them, and only the primitives touch applications, trackers, CI and documentation sources.

### Core primitives (the `qeh` CLI and its MCP tools)

| Primitive | Purpose |
| --- | --- |
| `qeh init`, `upgrade`, `doctor` | Scaffold the workspace, migrate it between harness versions, validate tools, config and secrets |
| `qeh import` | Parse, map, validate and diff test-case files into canonical cases |
| `qeh discover` | Run a crawl session through Playwright MCP or CLI and write the app model |
| `qeh model` | Read, query and validate the app model and rule statuses |
| `qeh plan` | Build a risk-ranked coverage plan from model, cases and scope config |
| `qeh render` | Turn canonical cases into Playwright or Gherkin files through templates |
| `qeh gate` | Run quality gates: lint, type-check, assertion check, repeat runs, isolation |
| `qeh run` | Execute scopes; wraps Playwright Test, Lighthouse, axe-core and ZAP |
| `qeh data` | Create, validate, seed and clean test data |
| `qeh results` | Query history, diff runs, compute flake statistics |
| `qeh heal`, `qeh triage` | Gather evidence bundles, apply patches, open pull requests |
| `qeh sync` | Exchange cases, results and defects with TestRail, Jira, GitHub and GitLab |
| `qeh kb` | Build, refresh, search and report on the knowledge base |
| `qeh ci generate`, `qeh ci validate` | Produce and check CI configs |
| `qeh guard` | Check target allowlist, scope file, secret scan and data-egress policy before anything runs |

### Agents

| Agent | Responsibility | Writes | Human gate |
| --- | --- | --- | --- |
| Orchestrator | Drives the modes, chooses agents and scopes from config, keeps the task list | Work plan, task list | Relays approvals |
| Importer | Proposes the mapping, resolves ambiguous cases | Mapping, canonical cases, clarification queue | Approve mapping |
| Explorer | Operates the browser through MCP or CLI and builds the app model | `model/`, `evidence/` | None |
| Analyst | Infers business rules, risk map and permission matrix | `business-rules.md` | Approve rules |
| Planner | Builds the coverage plan per scope using design techniques | `plans/` | Approve plan |
| Generator | Authors tests in the chosen style, validating locators against the live app | `tests/`, `pages/`, `features/` | Gates and Reviewer |
| API specialist | Turns OpenAPI or inferred inventories into API tests | `tests/api/` | Gates and Reviewer |
| Scope specialists (performance, accessibility, compatibility, visual, security) | Each owns its thresholds, rules and runner | `tests/<scope>/`, budgets | Security: signed-off scope file |
| Reviewer | Independent critique against conventions, gates and KB | Review comments, accept or reject | None |
| Healer | Repairs failing tests within the allowed changes | Patch pull request | Review the PR |
| Triager | Classifies failures, de-duplicates, drafts defects | `triage.md`, tickets | Approve filing |
| Librarian | Maintains the KB, summarises changes, syncs agent definitions | `knowledge/` pull request | Review the PR |
| CI engineer | Generates and validates pipeline configs | `ci/` | Review the PR |

### Skills

| Skill | Holds |
| --- | --- |
| `playwright-core` | A thin guide to locators, assertions, fixtures and config that points to the KB rather than copying it |
| `playwright-conventions` | House style: page objects or fixtures, naming, tags, data handling |
| `gherkin-authoring` | Declarative scenarios, outlines, step-library reuse |
| `testcase-import` | Presets and tips for TestRail, Xray, Zephyr and generic files |
| `app-discovery` | Crawl strategy, safe-action classification, rule-inference method |
| `test-design-techniques` | Equivalence, boundary, decision table, state transition, pairwise |
| `openapi-api-testing` | Operation-level test recipes, auth matrix, stateful flows |
| `test-data-and-auth` | Factories, seeding, cleanup, `storageState` per role |
| `performance-lighthouse`, `accessibility-wcag`, `cross-browser-mobile`, `visual-regression`, `security-baseline-owasp` | One per scope: method, thresholds, reporting |
| `healing-rules`, `triage-and-defect-writing` | What may change, how to classify, how to write a defect |
| `ci-github-actions`, `ci-gitlab`, `ci-jenkins` | Provider-specific pipeline patterns |
| `kb-maintenance`, `reporting-and-traceability` | Refresh procedure; result and traceability conventions |

### Requirements

| ID | Pri | Requirement |
| --- | --- | --- |
| FR-AGT-01 | M | Agents are Markdown files with frontmatter in `.claude/agents/`, each with a declared contract: inputs, outputs, allowed tools, human gate |
| FR-AGT-02 | M | Skills are Markdown folders in `.claude/skills/`, loaded on demand, short, and pointing to the KB instead of duplicating Playwright facts |
| FR-AGT-03 | M | Build on Playwright's built-in planner, generator and healer definitions and extend them through overlays |
| FR-AGT-04 | M | Agents touch files and external systems only through `qeh` primitives and approved MCP servers; permissions deny other access to secrets |
| FR-AGT-05 | M | Separation of duties: the agent that generates a test never approves it |
| FR-AGT-06 | M | Model policy in config: which model each agent uses, plus token and time budgets per task |
| FR-AGT-07 | S | Every primitive returns structured JSON (status, artifacts, warnings) so agents and CI read the same data |
| FR-AGT-08 | S | Slash commands for the common flows: `/qe-init`, `/qe-import`, `/qe-discover`, `/qe-plan`, `/qe-generate`, `/qe-run`, `/qe-audit`, `/qe-heal`, `/qe-triage` |
| FR-AGT-09 | C | Headless operation through the Claude Agent SDK for scheduled jobs |

## 11. Workspace layout, test data and results

A fresh install produces this layout. Each application gets its own self-contained Playwright project under `apps/`, and the harness code, knowledge base and CI configs sit beside it. The `specs/` and `tests/seed.spec.ts` names follow the convention Playwright's own agents use.

```
<workspace>/
  CLAUDE.md                      # operating manual: rules, conventions, approval gates
  qe.config.ts                   # workspace profile (section 13)
  .mcp.json                      # Playwright MCP and qeh MCP
  .claude/
    agents/  skills/  commands/
    settings.json                # permissions and hooks
  harness/                       # core primitives; upgraded with `qeh upgrade`
  templates/                     # renderer templates, overridable
  knowledge/                     # section 9
  ci/
    github/  gitlab/  jenkins/
  apps/
    <app>/
      app.config.ts              # URLs, environments, roles, scopes, thresholds
      playwright.config.ts
      inputs/                    # untouched originals: exports, specs, PRDs
      model/                     # app-model.json, business-rules.md, api-inventory, risk-map
      cases/<suite>/*.case.yaml  # canonical cases: the source of truth
      specs/                     # approved test plans (Markdown)
      tests/
        seed.spec.ts
        e2e/  api/  a11y/  perf/  compat/  security/  visual/
        features/  steps/        # when the style includes Gherkin
        pages/  fixtures/  helpers/
      data/
        static/  factories/  seeds/  environments/
      auth/                      # storageState files, git-ignored
      baselines/                 # visual snapshots
      results/                   # raw artifacts git-ignored; summaries and history kept
  reports/                       # merged, cross-app summaries
```

### Test case organisation

- **FR-ORG-01** (M) One folder per AUT under `apps/`; adding or removing an app touches nothing else.
- **FR-ORG-02** (M) Canonical cases are the source of truth. Folders mirror the section hierarchy from the import, and files are named `<ID>-<slug>.case.yaml`.
- **FR-ORG-03** (M) Every generated test starts with a header naming its case ID, rule IDs and a generated marker. Hand-edited tests carry `@manual-edit`, and regeneration never overwrites them silently; it proposes a diff instead.
- **FR-ORG-04** (M) Originals in `inputs/` stay unmodified and are checksummed, so every transformation can be repeated.
- **FR-ORG-05** (M) Naming and folder rules are written in `CLAUDE.md` and checked by `qeh doctor`.

### Test data

- **FR-DATA-01** (M) Five data classes: static fixtures (versioned files), factories (seeded randomness so runs reproduce), seeds (set up through API or scripts before tests), environment data (URLs, accounts, feature flags per environment) and secrets (never in the repository).
- **FR-DATA-02** (M) Synthetic data only. Real customer or production data is never used, and anything imported is masked.
- **FR-DATA-03** (M) Each test creates uniquely named data (run ID plus worker prefix) and removes it through the API in fixture teardown; a sweeper removes tagged leftovers older than a set age.
- **FR-DATA-04** (M) Credentials are referenced by name in config and resolved at run time from environment variables or a secrets manager. `.env.example` is committed, `.env` is git-ignored, and CI injects secrets itself.
- **FR-DATA-05** (S) Reset and seed commands per environment, which refuse to run against production-class environments.
- **FR-DATA-06** (S) `qeh data catalog` lists datasets, owners, the tests that use them and expiry dates.
- **FR-DATA-07** (S) Per-role `storageState` files refresh when they expire and stay outside version control.

### Test results

- **FR-RES-01** (M) Results go to `results/<app>/<env>/<run-id>/<scope>/` with the Playwright report, traces, screenshots, video and HAR (by capture policy), JUnit and JSON, scope outputs (Lighthouse JSON, axe JSON, ZAP report), the run manifest and `summary.md` and `summary.json`.
- **FR-RES-02** (M) Raw artifacts are git-ignored. Summaries and the history index (`results/history/*.json`) can be committed or pushed to artifact storage, as configured.
- **FR-RES-03** (M) Retention is configurable (default: last 20 runs locally); `qeh results prune` enforces it.
- **FR-RES-04** (M) One versioned result schema is used by every scope and every CI provider.
- **FR-RES-05** (M) Tokens and credentials are scrubbed from traces and HAR files before anything is uploaded.
- **FR-RES-06** (S) Optional upload to object storage or the CI artifact store, with links in pull-request comments.

## 12. CI/CD runner requirements

The harness generates and validates pipeline configs for GitHub Actions, GitLab CI and Jenkins from one set of rules. The pipelines hold no test logic: they call `qeh run` with flags, so the same command works locally and in every provider.

| ID | Pri | Requirement |
| --- | --- | --- |
| FR-CI-01 | M | Every pipeline calls the `qeh run` contract; no test logic lives in CI files |
| FR-CI-02 | M | `qeh ci generate --provider github\|gitlab\|jenkins` builds configs from templates in `ci/`, and `qeh ci validate` checks them with the provider's linter where one exists |
| FR-CI-03 | M | Pin the runtime: the official Playwright container image matching the installed Playwright version, a pinned Node version (22 or newer for current Playwright), and a lockfile. Browsers come from the image, not from a download at run time |
| FR-CI-04 | M | Triggers: pull request (smoke plus impact-selected tests); merge to main (regression); nightly (full suite, all browsers); weekly (performance, accessibility and baseline security audits); weekly KB refresh and canary |
| FR-CI-05 | M | Shard through a matrix with a configurable shard count and merge the shard reports into one |
| FR-CI-06 | M | Publish the HTML report, failure traces and JUnit XML to the provider's test-report view, and write a summary to the job summary or pull-request comment; retention is configurable |
| FR-CI-07 | M | Secrets come from the provider's secret store, are masked in logs, are scoped per environment, and are not exposed to pull requests from forks |
| FR-CI-08 | M | Policy decides when a build fails: test failures, budget breaches, new accessibility violations, security findings above a set severity. The policy lives in config |
| FR-CI-09 | M | No LLM in the default test job. Agent jobs (triage, KB-refresh summary, heal proposals) run separately and on a schedule, use an API-key secret with a spend cap, and may only open pull requests or issues |
| FR-CI-10 | S | One run per environment at a time, and manual approval before any run against a production-class target |
| FR-CI-11 | S | Cache package-manager downloads; run scheduled suites across several environments through a matrix |
| FR-CI-12 | C | Templates for Azure DevOps, Bitbucket Pipelines and CircleCI |

| Aspect | GitHub Actions | GitLab CI | Jenkins |
| --- | --- | --- | --- |
| Config file | Workflows under `.github/workflows/`, generated from `ci/github/` | `.gitlab-ci.yml` plus includes from `ci/gitlab/` | Declarative `Jenkinsfile` from `ci/jenkins/` |
| Runtime | Container job on the Playwright image | Job `image:` set to the Playwright image | Docker agent on the Playwright image |
| Sharding | Matrix over shard index | `parallel:` keyword | Parallel stages |
| Test reports | JUnit through a report action, plus job summary | `artifacts:reports:junit` | `junit` step |
| HTML report | Uploaded artifact, optionally Pages | Job artifact, optionally Pages | HTML Publisher plugin |
| Secrets | Repository and environment secrets | Masked, protected CI/CD variables | Credentials binding |
| Schedules | `on: schedule` | Pipeline schedules | `cron` trigger |
| Validation | `actionlint` | CI Lint | Declarative linter |

## 13. Configuration model

Everything the user can customise is configuration. Four layers merge in this order, later ones winning: harness defaults, the workspace `qe.config.ts`, the app's `app.config.ts`, then environment variables and CLI flags. The sketch below is a proposed API; names and numbers are illustrative.

```ts
// apps/shop/app.config.ts
import { defineApp } from '@harshasuraweera/playwright-harness';

export default defineApp({
  name: 'shop',
  language: 'typescript',
  style: 'gherkin',                      // 'playwright' | 'gherkin' | 'both'
  environments: {
    staging: { baseUrl: 'https://staging.shop.example', class: 'non-prod',   mutable: true },
    prod:    { baseUrl: 'https://shop.example',         class: 'production', mutable: false },
  },
  roles: {
    customer: { username: 'env:SHOP_CUSTOMER_USER', password: 'env:SHOP_CUSTOMER_PASS' },
    admin:    { username: 'env:SHOP_ADMIN_USER',    password: 'env:SHOP_ADMIN_PASS', totp: 'env:SHOP_ADMIN_TOTP' },
  },
  inputs: {
    cases: { file: 'inputs/testrail.xlsx', mapping: 'inputs/testrail.mapping.yaml' },
    api:   { openapi: 'inputs/openapi.yaml' },       // omit for discovery-only
  },
  scopes: {
    functional:    { levels: ['smoke', 'regression'], depth: 'negative+boundary' },
    api:           { enabled: true },
    performance:   { runs: 5, profiles: ['mobile', 'desktop'], budgets: { lcp: 2500, cls: 0.1, tbt: 300 } },
    accessibility: { standard: 'wcag22aa', baseline: 'a11y-baseline.json' },
    compatibility: { browsers: ['chromium', 'firefox', 'webkit'], devices: ['iPhone 14', 'Pixel 7'] },
    visual:        { enabled: false },
    security:      { mode: 'passive', allowlist: ['staging.shop.example'] },
  },
  discovery: { maxPages: 200, depth: 5, roles: ['customer', 'admin'] },
  approvals: { rules: 'required', plan: 'required', baselines: 'required' },
  kb: { maxAgeDays: 14, strict: true },
  ci: { providers: ['github'], shards: 4 },
  models: { analyst: 'strongest', generator: 'balanced', healer: 'balanced' },
});
```

| ID | Pri | Requirement |
| --- | --- | --- |
| FR-CFG-01 | M | Layered configuration with the precedence above, typed and validated against a schema, with plain-language error messages |
| FR-CFG-02 | M | Every user choice in sections 6 and 7 is configurable: style, scopes, depth, thresholds, browsers, devices, approvals |
| FR-CFG-03 | M | Named profiles (`smoke`, `pr`, `regression`, `nightly`, `audit`) selectable by flag, plus user-defined profiles |
| FR-CFG-04 | M | Secrets appear only as references (`env:NAME` or a secrets-manager reference); `qeh guard` rejects literal secrets |
| FR-CFG-05 | M | Each environment has a class (`local`, `non-prod`, `production`) that sets the safety defaults in section 14 |
| FR-CFG-06 | S | `/qe-init` runs a short wizard that asks only the questions it needs and writes the config |
| FR-CFG-07 | S | Config carries a schema version, and `qeh upgrade` migrates it |
| FR-CFG-08 | C | A shared organisation-level config package that apps extend |

## 14. Non-functional requirements

A harness that logs into applications with real credentials and probes them for weaknesses has to be safe by construction. Safety rules are enforced in the primitives, so a mistaken or manipulated agent cannot bypass them. The environment class in config sets the defaults:

| Environment class | Discovery | Form submits and data changes | Security scope | Heavy load |
| --- | --- | --- | --- | --- |
| `local` | Full | Yes | Active checks allowed with a flag | Yes |
| `non-prod` | Full | Yes, synthetic data only | Passive by default; active needs a signed-off scope file and a flag | With limits |
| `production` | Read-only | No | Passive only, with written sign-off | No |

| ID | Pri | Requirement |
| --- | --- | --- |
| NFR-SAF-01 | M | Allowlist of hosts: no navigation, request or scan reaches a host outside it. Third-party hosts are observed only, never tested |
| NFR-SAF-02 | M | Security runs require a signed-off `security-scope.yaml` (owner, hosts, time window, allowed techniques, approver); without it they refuse to run |
| NFR-SAF-03 | M | Request rate limit per host (default 5 requests per second) and a kill switch, `qeh stop`, that halts all activity |
| NFR-SAF-04 | M | The destructive-action deny list is enforced by the primitives, not only by agent instructions |
| NFR-SAF-05 | M | No bypass of CAPTCHA, bot protection or rate limiting |
| NFR-SEC-01 | M | Secrets never appear in the repository, logs, traces, prompts or model context; a redaction filter covers every primitive's output, and `qeh guard scan` runs as a pre-commit hook and CI step |
| NFR-SEC-02 | M | A data-egress policy in config states what may be sent to the model (page text, snapshots, HAR bodies, screenshots). The default masks tokens, emails and card-like numbers and omits HAR response bodies |
| NFR-SEC-03 | M | Dedicated, least-privilege test accounts; no personal or administrator accounts of real people |
| NFR-SEC-04 | M | `.claude/settings.json` denies reading `.env`, `auth/` and secret stores, and hooks block commits of those files |
| NFR-DET-01 | M | Pinned versions of Playwright, Node, browser images and companion tools, with a lockfile |
| NFR-DET-02 | M | Data seeds and shuffle seeds are recorded in the run manifest; a controllable clock is used where time matters |
| NFR-DET-03 | M | Flake budget: at most 2% of tests pass only on retry, measured over the last 20 runs; configurable |
| NFR-DET-04 | M | Any run can be reproduced from its manifest |
| NFR-PERF-01 | S | `qeh init` completes in under 5 minutes on a normal connection; import of 10,000 cases in under 2 minutes; KB search in under 1 second |
| NFR-COST-01 | S | Token and time budgets per task; KB retrieval instead of pasting documentation; accessibility snapshots instead of screenshots; summaries between phases; cost recorded per run |
| NFR-OBS-01 | S | Structured JSON logs for every primitive, and a per-run agent log of tool calls, decisions and approvals with who and when |
| NFR-OBS-02 | M | Approvals of rules, plans, heals and baselines are recorded in Git history through pull requests |
| NFR-PORT-01 | M | Runs on Windows, macOS and Linux with Node 22 or newer; Docker is optional locally and needed for ZAP |
| NFR-MNT-01 | M | The harness uses semantic versioning; `qeh upgrade` runs migrations, and user overrides in `templates/` and agent overlays survive upgrades |
| NFR-LIC-01 | S | All bundled dependencies are open source with compatible licences, and a licence inventory is generated |

## 15. Quality gates and acceptance criteria

Generated tests are accepted only when they pass the gates below, and the harness itself is accepted only when it meets the acceptance criteria that follow.

**Gates for generated tests**

| Gate | Check | Applies to |
| --- | --- | --- |
| G1 Static | Lint (including `eslint-plugin-playwright`) and a TypeScript compile against the installed Playwright type declarations | All generated code |
| G2 Assertions | At least one meaningful web-first assertion per test; no assertion-free or tautological tests | All |
| G3 Forbidden patterns | Fixed sleeps, positional or XPath-index selectors, forced clicks without a stated reason, `test.only`, empty catch blocks | All |
| G4 Stability | Repeated runs (default 5) all pass | New and changed tests |
| G5 Isolation | Passes alone, in parallel, and in shuffled order | New and changed tests |
| G6 Sensitivity | The test fails when the behaviour it guards is broken, checked by altering a response or data through route interception | Critical tests (should) |
| G7 Traceability | Case ID and rule ID header present and resolving | All |
| G8 Review | Reviewer agent approves; critical flows also need a human approval | All |
| G9 Knowledge | API usage matches the KB version; no deprecated APIs | All |

**Acceptance criteria for the harness**

| ID | Criterion | Covers |
| --- | --- | --- |
| AC-01 | In an empty folder `qeh init` finishes, `qeh doctor` is green, and the seed test passes against a reference app within 10 minutes | G1, FR-MODE |
| AC-02 | A TestRail-style export of at least 500 cases, in each of CSV, XLSX and XML, imports with at least 99% of fields mapped, unmapped fields preserved, and a second import changes nothing | FR-IMP |
| AC-03 | The same canonical cases render as Playwright specs and as Gherkin; switching style leaves case content unchanged and both suites pass | FR-TD |
| AC-04 | With only a URL and two role credentials for a reference app, discovery produces an app model, at least 10 rule hypotheses with evidence, a plan covering at least 80% of discovered routes, and runnable tests after approval | FR-DIS |
| AC-05 | For a reference OpenAPI spec, tests cover 100% of operations with schema validation and at least one negative test for each operation that takes a body or parameters; the coverage report agrees | FR-API |
| AC-06 | Every scope runs and reports in the unified schema; a deliberately introduced regression in each (slow page, contrast failure, missing security header, Firefox-only bug) is detected and fails the policy | Section 7 |
| AC-07 | After a simulated Playwright version bump, the KB refresh opens a pull request with a what-changed summary and affected files, strict mode blocks generation until it is merged, and a snippet using a removed API fails the compile gate | FR-KB |
| AC-08 | CI templates validate and run the smoke suite green on GitHub Actions, GitLab CI and Jenkins for the reference app, with sharded reports merged | FR-CI |
| AC-09 | The Healer repairs an injected locator break without touching assertions, refuses an injected request to weaken an assertion, and classifies a real product defect as `product-defect-suspected` | FR-HEAL |
| AC-10 | The security scope refuses a host outside the allowlist and a missing scope file, and a production-class environment refuses form submits | NFR-SAF |
| AC-11 | A planted fake secret appears nowhere in logs, traces, results or model context, verified by scan | NFR-SEC |
| AC-12 | Two applications in one workspace run independently; removing one changes nothing in the other | FR-ORG |

Candidate reference apps, to be confirmed: a public demo shop and a TodoMVC for UI, the Swagger Petstore spec for API, and OWASP Juice Shop (deliberately vulnerable, run locally) for the security scope.

## 16. Phased delivery roadmap

The harness is built in six phases ordered by dependency. Each phase closes at a gate made of the acceptance criteria in section 15, and the first two phases already deliver the two core entry modes, import and discovery.

&#91;embedded content: roadmap · 6 phases, each with an acceptance gate\]

Phases are not scaled to time. Dates are set after a Phase 0 spike, which also settles open decisions D-3 (BDD runner) and D-4 (case format).

## 17. Risks, assumptions and open decisions

The two risks that decide whether this harness is trusted are wrong inferred rules and drift in Playwright knowledge; the design answers both with approval gates and the knowledge system.

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Inferred rules are wrong, so defects get encoded as requirements | False confidence | Approval gate, evidence on every rule, `@characterization` label for unapproved observations |
| Discovery damages data or pollutes an environment | Real harm | Environment classes, deny list enforced in primitives, `mutable` flag, synthetic data, sweeper |
| Playwright and companion-tool drift | Outdated or broken code | KB, compile gate, pattern tests, weekly canary, agent-definition sync |
| LLM cost and latency on large applications | Budget overrun | Budgets per task, KB retrieval, accessibility snapshots, scoped crawls |
| Flaky generated tests erode trust | Team abandons the suite | Gates G4 and G5, flake budget, isolated retries, quarantine with expiry |
| Credentials or personal data reach the model | Compliance breach | Egress policy, redaction, permission denies, local-only discovery mode |
| Test-management exports vary (custom fields, templates) | Import errors | Mapping files, dry-run, clarification queue |
| Lighthouse scores vary between runs | False alarms | Median of N runs, tolerance band, trends over single points |
| Security scope used on a system the team does not own | Legal exposure | Allowlist, signed-off scope file, passive by default |
| Playwright's built-in agents are still evolving | Rework | Overlays instead of edits, definition sync on every bump |

**Assumptions to confirm**

- Target apps are reachable from wherever the harness or CI runner executes; VPN and IP allowlisting are the team's job.
- Test accounts exist per role and are safe to use outside production.
- The agent layer runs on Claude with agents, skills, MCP servers and hooks available in the workspace; an API key is available for scheduled agent jobs.
- Node 22 or newer is available, and Docker where ZAP or containers are used.
- Web (including responsive) and REST come first; GraphQL and native apps come later.
- Test-management exports follow standard templates, and users map their own custom fields.

**Open decisions**

| ID | Decision | Options | Recommendation |
| --- | --- | --- | --- |
| D-1 | Distribution | npm package with template; Claude Code plugin; both | npm CLI carrying the scaffold first, plugin wrapper for agents and skills later |
| D-2 | Language for v1 | TypeScript; Python; Java; .NET | TypeScript |
| D-3 | BDD runner | playwright-bdd; cucumber-js | playwright-bdd, so Playwright projects, sharding and traces apply; confirm in a Phase 0 spike |
| D-4 | Canonical case format | One YAML file per case; JSON; Markdown with frontmatter | YAML per case, for readable diffs |
| D-5 | First tracker integration | TestRail; Jira; Xray; Zephyr | Whichever the first pilot team uses |
| D-6 | Where results and history live | Git; CI artifacts; object storage | CI artifacts plus committed summaries |
| D-7 | Browser tooling for exploration | Playwright MCP; Playwright CLI with skills | Spike both in Phase 1 and compare token cost and reliability |
| D-8 | Model policy | One model; tiered per agent | Tiered per agent, set in config |
| D-9 | Cloud device and browser grid | None in v1; add later | Defer |
| D-10 | Repository shape | One workspace for many apps; one install per app repo | Support both; default to one workspace per team |

## Sources

Release and tooling facts were checked on December 2, 2026. The Releasebot feed had last been updated on November 14, so a newer Playwright release may exist; the harness resolves the live version at install time.

- [Playwright Test Agents](https://playwright.dev/docs/test-agents): the planner, generator and healer agents, the `init-agents` command, the `specs/` and `tests/seed.spec.ts` conventions, and the guidance to regenerate agent definitions on every update.
- [Playwright release feed on Releasebot](https://releasebot.io/updates/microsoft/playwright): release dates, new APIs, breaking changes and platform announcements for v1.58 to v1.65.1.
