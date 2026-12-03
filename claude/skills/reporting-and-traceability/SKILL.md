---
name: reporting-and-traceability
description: Where run results, summaries and traceability live, and how to report them. Use when summarising a run, answering coverage questions, or linking rules, cases, tests and results.
---

# Reporting and traceability

## Results

Each run writes `apps/<app>/results/<env>/<run-id>/`: `manifest.json` (versions, seeds, scopes, git SHA) and per scope `summary.md`, `summary.json`, `junit.xml`, `results.json`, the HTML report and failure artifacts. `results/history/<run-id>.json` keeps the summary index; raw artifacts are git-ignored and pruned to the configured number of runs.

## Reading a run

1. Verdict per scope from `summary.json` (`ok`, `warn` for flaky only, `fail`).
2. A test that passed only on retry is flaky and must be reported, never hidden.
3. For failures, cite the test title (it starts with the case ID), the failing step, and the trace path.

## Traceability

- Business rule `BR-…` -> case `TC-…` -> rendered test file -> result, linked by IDs in headers, tags and annotations.
- `apps/<app>/model/traceability.md` lists every rendered case, its rules, whether all steps are implemented, and its test files.
- Coverage answers come from these files and `npx qeh cases list --json`, not from guessing.
