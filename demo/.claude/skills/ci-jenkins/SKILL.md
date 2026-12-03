---
name: ci-jenkins
description: The declarative Jenkinsfile qeh generates, the plugins and credentials it needs, and how shards and reports work. Use when setting up or debugging qeh on Jenkins.
---

# Jenkins

Files: `Jenkinsfile` (first app) and `ci/jenkins/<app>.Jenkinsfile` per app (point further multibranch jobs at them).

- Agent: Docker with `mcr.microsoft.com/playwright:v<installed>-noble` (Docker Pipeline plugin).
- Stages: Install (`npm ci`, `qeh doctor`), Test (a `matrix` over shards running `qeh run --shard`); `post { always }` merges blobs with `qeh results merge`, runs triage, publishes JUnit (`junit` step), archives artifacts and publishes the HTML report (HTML Publisher plugin).
- Credentials: "Secret text" credentials named like the secrets in the header comment, bound with `credentials()` and masked in logs.
- `disableConcurrentBuilds()` keeps one run per environment at a time; the `QEH_PROFILE` parameter selects the profile; a nightly cron trigger is included.
- Validate with `npx qeh ci validate`; set `JENKINS_URL`, `JENKINS_USER` and `JENKINS_TOKEN` to use Jenkins' declarative linter.
