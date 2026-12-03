---
name: triage-and-defect-writing
description: How failures are classified and grouped, what a good defect report contains, and how flakes and quarantines are handled. Use when triaging a failing run or writing a defect.
---

# Triage and defect writing

## Categories

| Category | Typical evidence |
| --- | --- |
| product-defect | server error; the page shows an error state; a value differs from the case's expected result |
| test-defect | strict-mode violation, broken step code, element missing while the page renders normally |
| environment | network or DNS errors, gateway 502/503/504, browser launch failures, missing sessions or credentials |
| data | conflicts with existing or exhausted test data (409, duplicates, out of stock) |
| flaky | passed only on retry |

Failures sharing a normalised error signature and step are one group, so one root cause is one report. "Element not found" is decided from the error-context snapshot: an error state on the page is a product defect; an intact page means the locator or step changed.

## A defect report

Title: the observable symptom, not the assertion ("Admin page shows 'Something went wrong' in Firefox"). Then severity, environment and build, numbered steps from the case, expected (from the case), actual (what the page or response showed), evidence links (trace, video, screenshot, snapshot) and the case and rule IDs. `npx qeh triage-file` adds a signature marker so the same root cause is never filed twice.

## Flakes

A test that passes only on retry is reported, never hidden. The workspace flake budget is 2% of tests over the last 20 runs. Quarantine is a proposal with an owner and an expiry; quarantined tests keep running and reporting.
