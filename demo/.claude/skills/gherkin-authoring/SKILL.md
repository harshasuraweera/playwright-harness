---
name: gherkin-authoring
description: Writing and reviewing canonical case steps so they read well as Gherkin and bind cleanly to the step library. Use when proposing cases, rewording steps for clarification, or when an app's style is gherkin or both.
---

# Gherkin authoring

Features are rendered from canonical cases: preconditions become `Given`, actions `When`, expected results `Then`, with repeats as `And`. Write the case text so the rendered scenario reads as a specification.

- Declarative, not imperative: "Add the todo \"Buy milk\"", not "Type Buy milk in the input and press Enter".
- Business language only: no selectors, URLs, waits or technical IDs.
- One behaviour per scenario; one action per step. Split "Open the cart and pay" into two steps.
- Quote variable values so they bind as `{string}` parameters: `Choose the filter "Active"`.
- Expected results are observable and specific: "The counter shows \"2 items left\"", not "it works".
- Keep step wording consistent across cases; the same behaviour must use the same sentence so one definition serves it.
- Keywords follow `gherkin.language` in config (Cucumber dialect codes: en, de, fr, es, nl and others); a non-English feature starts with `# language: <code>`. Write the case text itself in the same language.
