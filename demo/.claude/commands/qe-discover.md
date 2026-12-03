---
description: Discover an application from its URL and credentials, propose business rules, and prepare a coverage plan for approval
argument-hint: "<app>"
---

Discover an application. Arguments: $ARGUMENTS

1. Use the qe-explorer agent to run discovery and explore what the crawler missed.
2. Use the qe-analyst agent to refine the rule hypotheses and flag suspected defects.
3. Show me the permission matrix, the top of the risk map and the rules to decide, grouped by page. Stop and wait for my decisions; I will record them with `npx qeh rules set`.
4. After I have decided: `npx qeh plan --app <app> --draft-cases`, `npx qeh render --app <app>`, then report the coverage plan (routes covered) and what needs my approval in `specs/coverage-plan.md`.
5. If the app has an API description or discovery inferred one, offer to run the qe-api-specialist agent.
