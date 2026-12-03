---
description: Set up or extend this QE workspace - add an application with its URL, environment class and style (short wizard)
argument-hint: "[app-name] [base-url]"
---

Set up an application in this QE workspace. Arguments: $ARGUMENTS

Ask only for what is missing, one short question at a time, and suggest a default for each:

1. Application name (lower-case, dashes) and base URL.
2. Environment name (default `staging`) and class: `local`, `non-prod` or `production`. Explain that production is read-only.
3. Whether tests may change data there (`mutable`); default no for non-prod, never for production.
4. Output style: `playwright`, `gherkin` or `both` (default `playwright`).
5. Roles that need sign-in. Record only the names of environment variables (for example `SHOP_ADMIN_USER`); never ask for or accept the secret values in chat.

Then:

- `npx qeh app add <name> --url <url> --env <env> --env-class <class> --style <style> --json`
- Edit `apps/<name>/app.config.ts` to set `mutable` and add the roles as `env:NAME` references; add the variable names to `.env.example`.
- `npx qeh doctor --json` and report anything that is not ok.
- `npx qeh run --app <name> --profile smoke` to prove the seed test passes.
