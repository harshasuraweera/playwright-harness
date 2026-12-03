---
name: test-design-techniques
description: Applying equivalence partitioning, boundary values, decision tables, state transitions, pairwise and error guessing to derive test cases, and recording the technique in each case. Use when planning coverage or proposing new cases.
---

# Test-design techniques

Record the technique in the case (`technique:`) so reviewers can see why it exists.

| Technique | Use when | Derive |
| --- | --- | --- |
| `equivalence` | Inputs fall into classes treated alike | One case per valid class, one per invalid class |
| `boundary` | Ordered ranges (length, amount, date, count) | min-1, min, min+1, max-1, max, max+1 |
| `decision-table` | Outcome depends on combinations of conditions | One case per rule column; merge rules with identical outcomes |
| `state-transition` | Objects have a lifecycle (order, account, session) | Every valid transition once; the most likely invalid transitions |
| `pairwise` | Many independent parameters (browser x locale x role) | All pairs of values, not all combinations |
| `error-guessing` | Known failure patterns | Empty input, duplicates, concurrency, expired session, network error |

## Depth from config

- `happy`: the main success path per flow.
- `negative`: plus invalid inputs and permission denials.
- `negative+boundary`: plus boundary values for every constrained field.

## Risk first

Order work by impact (authentication, payment, data change, personal data) times likelihood of change. Smoke covers the top risks only; regression covers every approved rule.
