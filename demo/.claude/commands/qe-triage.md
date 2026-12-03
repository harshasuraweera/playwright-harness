---
description: Triage the latest failing run - classify, group, draft defects, and route test defects to healing
argument-hint: "<app> [run-id]"
---

Triage failures. Arguments: $ARGUMENTS

Use the qe-triager agent on the given run (default: the latest). Report each group with its category, confidence, evidence and the tests in it. For suspected product defects, show me the draft report and the dry-run `npx qeh triage-file` command; file only after I approve. For test defects, offer `/qe-heal` with the case IDs. Report the flake rate against the 2% budget and any quarantine proposals.
