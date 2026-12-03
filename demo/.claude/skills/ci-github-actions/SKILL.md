---
name: ci-github-actions
description: The GitHub Actions workflows qeh generates, the secrets and settings they need, and how sharding and reports work. Use when setting up or debugging qeh on GitHub Actions.
---

# GitHub Actions

Files (from `npx qeh ci generate --provider github`): `.github/workflows/qeh-<app>-tests.yml` (pull request: `pr` profile; push to the main branch: `regression`; nightly: `nightly`, all browsers), `qeh-<app>-audit.yml` (weekly), `qeh-<app>-agents.yml` (opt-in), `qeh-kb.yml` (weekly refresh pull request and canary).

- Runtime: container `mcr.microsoft.com/playwright:v<installed>-noble`; `npm ci` from the lockfile; browsers from the image.
- Sharding: a matrix over `ci.shards`; each shard uploads a blob report; the `report` job runs `qeh results merge`, publishes JUnit through `dorny/test-reporter`, writes the summary and triage to the job summary, and uploads the HTML report.
- Secrets: create repository or environment secrets with the names in the workflow `env` (from `env:` references in `app.config.ts`). GitHub does not pass secrets to pull requests from forks. Create a GitHub environment named like the qeh environment for scoped secrets and required reviewers (production).
- Concurrency: one run per app and environment per ref.
- Agent jobs: set the repository variable `QEH_AGENT_JOBS=true` and the secret `ANTHROPIC_API_KEY` (with a spend cap); they can only open pull requests and issues.
- Validate with `npx qeh ci validate`; install `actionlint` for full linting.
