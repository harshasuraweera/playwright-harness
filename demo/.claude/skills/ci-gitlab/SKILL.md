---
name: ci-gitlab
description: The GitLab CI configuration qeh generates, the variables and schedules it needs, and how parallel shards and reports work. Use when setting up or debugging qeh on GitLab.
---

# GitLab CI

Files: `.gitlab-ci.yml` (stages and includes) and `ci/gitlab/qeh-<app>.yml` per app.

- Jobs: `qeh-<app>-test` (`parallel: <shards>`, shard from `CI_NODE_INDEX/CI_NODE_TOTAL`), `qeh-<app>-report` (merges blobs, publishes `artifacts:reports:junit`, runs triage), `qeh-<app>-audit` (schedules with `QEH_SCHEDULE=audit`, one at a time through `resource_group`).
- Profiles: merge requests `pr`, the main branch `regression`, schedules with `QEH_SCHEDULE=nightly` run `nightly`.
- Variables: create masked, protected CI/CD variables with the secret names listed at the top of the generated file, scoped to the environment. Protected variables are not available to pipelines from forks.
- Image: `mcr.microsoft.com/playwright:v<installed>-noble`.
- Validate with `npx qeh ci validate` and `glab ci lint` (or the project's CI Lint page).
