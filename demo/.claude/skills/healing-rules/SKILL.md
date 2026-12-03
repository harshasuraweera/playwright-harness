---
name: healing-rules
description: What a heal may and may not change, how to tell a broken test from a broken product, and how to deliver a heal. Use whenever a test fails and a fix is considered.
---

# Healing rules

## Test defect or product defect?

| Evidence | Verdict |
| --- | --- |
| Element exists with a new name, role or position; the flow still works for a user | Test defect: heal the locator |
| Timing: the element appears later than the step expects | Test defect: wait with a web-first assertion |
| Shared or leftover data makes the test depend on order | Test defect: unique data and cleanup |
| The app shows a different value than the case's expected result | Product defect suspected: do not heal |
| Server error, missing feature, broken navigation | Product defect suspected (or environment): do not heal |
| Fails only sometimes with no code change | Flaky: find the cause; never add retries |

## Allowed

Locators, web-first waits, test data, setup order, page-object updates, step-definition internals that keep the step's meaning.

## Forbidden

Removing or weakening assertions, changing expected values, blanket try/catch, more retries or longer timeouts as the fix, skipping or `fixme` without a ticket, `force: true` past an actionability check, editing rendered spec or feature files.

## Delivery

At most three attempts per test. Each heal is a branch and pull request with: the failing run ID, the root cause in one sentence, the evidence (trace step, snapshot), and the diff. Gates must pass before review.
