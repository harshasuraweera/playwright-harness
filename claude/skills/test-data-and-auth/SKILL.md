---
name: test-data-and-auth
description: Test data classes, unique naming, cleanup, and authentication with storageState per role. Use when a step creates data, needs a signed-in user, or touches credentials.
---

# Test data and authentication

## Data

- Synthetic only. Never use or paste customer or production data; imported values are masked.
- Five classes: static fixtures (`data/static/`), factories with seeded randomness (`data/factories/`), seeds created through the API before tests (`data/seeds/`), environment data (`data/environments/`), and secrets (never in the repository).
- Name what you create uniquely: run ID plus worker index, for example `qeh-${testInfo.workerIndex}-${Date.now()}`. Remove it through the API in fixture teardown.
- Do not change data in environments that are not `mutable: true`, and never in production-class environments; the guard refuses it.

## Credentials

- Config holds references only (`env:SHOP_ADMIN_PASS`); values live in `.env` locally and the CI secret store in pipelines. You cannot read `.env`, and you must not ask for secrets in chat.
- Resolve them in fixtures with `process.env.NAME`; never log them.

## Authentication

- One `storageState` file per role in `apps/<app>/auth/<role>.json` (git-ignored), created once by a setup project, reused by tests: `test.use({ storageState: 'auth/admin.json' })`.
- Log in through the UI only in the setup project; tests start signed in.
- For MFA, the role's `totp` reference provides the secret for generating a code in setup.
