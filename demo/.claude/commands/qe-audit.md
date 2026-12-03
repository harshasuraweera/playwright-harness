---
description: Run the non-functional audit (performance, accessibility, compatibility, visual, security) and report prioritised findings
argument-hint: "<app> [scopes]"
---

Audit an application. Arguments: $ARGUMENTS

Use the qe-auditor agent to run `npx qeh audit --app <app>` (with `--scopes` if I named any) and report per scope: the verdict after policy, the top findings grouped by cause with page, standard and evidence, and what needs a decision from me (budgets, baseline entries, the security scope file). If the security scope refused to run, tell me exactly what the scope file must contain; do not create it for me.
