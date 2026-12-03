---
name: playwright-core
description: How to look up and use Playwright APIs correctly for the installed version in this workspace. Use before writing or changing any Playwright code (locators, assertions, fixtures, config, network, clock).
---

# Playwright core

This skill is deliberately thin: the facts live in the knowledge base for the installed version, not here and not in your memory.

1. Version: `npx qeh kb status` names the installed Playwright version. Only APIs in that version exist.
2. Start with `knowledge/playwright/<version>/cheatsheet.md`: locator and assertion policy, recent breaking changes, deprecated APIs.
3. Look up anything you have not verified in this session: `mcp__qeh__kb_search` with the API name or topic (for example `getByRole exact`, `page.clock fastForward`, `storageState setup project`). Results carry a trust level: 1 type declarations, 2 official docs and verified patterns, 3 release notes. Prefer lower numbers when sources disagree.
4. Copy structure from `knowledge/playwright/<version>/patterns/*.spec.ts`; these run green against the installed version.
5. After writing code, the post-edit hook type-checks it against the installed declarations. A type error about a missing property means the API does not exist in this version: search again, do not cast it away.
