---
name: app-discovery
description: How qeh discover crawls an application, what it writes, how business-rule hypotheses are formed and approved, and the safety rules for exploring. Use when discovering an app, reviewing rules, or drafting cases from them.
---

# App discovery

## What the crawler does

- Signs in per role (form login, TOTP from `totp: env:NAME`, or a saved session from `--interactive`) and saves `auth/<role>.json`; also crawls as `anonymous`.
- Breadth-first within `discovery.maxPages`, `depth` and `minutes` per role, two instances per route template (`/products/{id}`), allowlisted hosts only, `exclude` patterns honoured.
- Never follows log-out or delete links and never clicks destructive buttons; opens only disclosure controls (dialogs, menus, tabs).
- Probes field constraints client-side (sets a value, reads the browser's validity, restores it): nothing is submitted.
- Opens every route as every role for the permission matrix; records XHR/fetch traffic as shapes only.

## Outputs (`apps/<app>/model/`)

`app-model.json`, `permissions.md`, `risk-map.md`, `api-inventory.json`, `inferred-openapi.yaml`, `rules/BR-*.yaml`, `business-rules.md`; snapshots in `evidence/snapshots/`.

## Rules

Kinds: page-available, access-login, access-role, field-required, field-range, field-length, field-format, field-pattern, field-options, ui-copy, api-access. Each has evidence and a confidence. IDs are stable across re-discovery; human decisions are kept; rules no longer observed become `stale`.

Decide with `npx qeh rules set <ids...> --app <app> --status approved|rejected|defect-suspected --by human:<name>`.

## From rules to tests

`npx qeh plan --app <app> --draft-cases` drafts one case per approved rule in `cases/discovery/` using the generic steps in `tests/steps/qeh-web.steps.ts`, and writes `specs/coverage-plan.md` (`status: proposed`). `--characterization` also drafts cases for unapproved rules; they render tagged `@characterization` and are not requirements. Rejected, defect-suspected and stale rules withdraw their cases.
