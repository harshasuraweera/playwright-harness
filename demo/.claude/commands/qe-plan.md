---
description: Build a risk-ranked coverage plan for an application or suite, for human approval
argument-hint: "<app> [suite]"
---

Plan coverage. Arguments: $ARGUMENTS

Use the qe-planner agent to write `apps/<app>/specs/<suite>-plan.md` with `status: proposed`, from the canonical cases, the scope settings in `app.config.ts`, and a read-only exploration of the app. Then summarise for me: the risk ranking, coverage per flow with techniques, and the proposed new cases. Do not approve the plan; I will set `status: approved` myself.
