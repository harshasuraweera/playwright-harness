# Changelog

<!-- nav -->
[README](README.md) · [User guide](docs/user-guide.md) · [Using with Claude](docs/claude-guide.md) · [Command reference](docs/commands.md) · [Requirements](docs/requirements-specification.md) · **Changelog** · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
<!-- /nav -->

## 1.0.0 (2026-12-14)

First complete release against the requirements specification; acceptance criteria AC-01 to AC-12 are met, with AC-08 run on GitHub Actions and validated for GitLab CI and Jenkins.

- Distribution: published to npm as `@harshasuraweera/playwright-harness` (previously the unpublished `@qeh/core`); create a workspace with `npx --package @harshasuraweera/playwright-harness qeh init`. `qeh upgrade` moves existing `@qeh/core` workspaces to the new name, and config files importing `@qeh/core` keep loading.

- Workspace: `init`, `app add`, `doctor`, `upgrade` with `qeh.lock.json`, layered typed configuration, safety guard and hooks.
- Knowledge base: version-matched Playwright docs, API surface, release notes, verified patterns, search, MCP server, compile gate, agent-definition sync, refresh pull requests.
- Intake: TestRail and generic import with mapping approval and diff-aware re-import; discovery with rule hypotheses, risk map and permission matrix; coverage plans; API cases from OpenAPI or Swagger 2.
- Tests: deterministic rendering to Playwright specs and Gherkin (any Cucumber dialect) from one step library; API tests with schema validation; named locks; quality gates G1 to G9 with reviews.
- Execution: `run` with profiles, sharding and merged reports, impact selection, shuffle with a recorded seed, sessions per role, artifact scrubbing, structured logs.
- Scopes: performance (Lighthouse), load (k6), accessibility (axe, keyboard, reflow, baseline), compatibility and mobile, visual, security baseline with optional ZAP, in one result schema with a per-scope policy.
- Maintenance: triage with root-cause grouping and defect drafts, healing primitives that enforce the healing rules, TestRail, GitHub Issues and Jira sync, test-data seed, sweep and catalog.
- Agents: `lessons add` and `lessons list` keep the team's corrections in `lessons.md`, shown at session start and read by every qe-* agent; `/qe-learn` records one from chat; hooks stop agents editing harness files.
- Documentation: README and an end-to-end user guide with a full command and configuration reference.
- CI: generated and validated pipelines for GitHub Actions, GitLab CI and Jenkins, including workspaces in a repository subfolder; the harness's own CI with golden-file tests and AC-01.
