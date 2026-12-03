---
description: Record a correction or instruction from the team so every session and agent reuses it
argument-hint: "<what to do differently> [--scope <agent>]"
---

Record a lesson. Arguments: $ARGUMENTS

If no text is given, take the most recent correction the person made in this conversation. Restate it as one imperative sentence in their words, keep any specifics (app, page, locator, rule), and run `npx qeh lessons add "<lesson>" --scope <agent or all> --json`. Use the agent the correction was about as scope, otherwise `all`. Report the lesson ID. Never edit `lessons.md` or any harness file directly.
