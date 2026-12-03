---
description: Repair failing tests within the healing rules, or classify them as suspected product defects; each heal becomes a pull request
argument-hint: "<app> [case IDs or run ID]"
---

Heal failing tests. Arguments: $ARGUMENTS

Use the qe-healer agent on each failing case (from the given run, or the latest failing run in `apps/<app>/results/`). It may change only locators, web-first waits, test data, setup order and page objects; it never weakens assertions or expected values, and stops after three attempts per test. Afterwards use the qe-reviewer agent on the changed files. Report per case: healed (with branch and PR), product defect suspected (with evidence), or not healed (with what was tried).
