---
description: Run an application's tests by profile, style, browser or case, and summarise the results
argument-hint: "<app> [profile|--grep @TC-101] [--style both]"
---

Run tests. Arguments: $ARGUMENTS

Run `npx qeh run --app <app> <options> --json` (profiles: smoke, pr, regression, nightly, audit). Then read the run's `summary.md` and `results.json` and report: verdict, passed, failed, flaky (passed only on retry), skipped and fixme counts, and for each failure the case ID, failing step and trace path. Suggest `/qe-heal` for failures that look like test problems; call out failures that look like product defects.
