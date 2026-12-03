---
description: Render cases into tests, implement missing steps, review them and run the quality gates
argument-hint: "<app> [case IDs...]"
---

Generate tests. Arguments: $ARGUMENTS

1. `npx qeh kb status --strict --json`; if it fails, stop and offer a knowledge-base refresh through the qe-librarian agent.
2. `npx qeh render --app <app> --json`.
3. If `model/unbound-steps.md` lists steps, use the qe-generator agent to implement them, then render again.
4. Use the qe-reviewer agent (never the generator) to review the changed step, page and fixture files and record verdicts.
5. `npx qeh gate all --app <app> --cases <new or changed case IDs> --json`.
6. Report: cases rendered, steps implemented, gate results by gate ID, and which files need a human review because they serve critical cases.
