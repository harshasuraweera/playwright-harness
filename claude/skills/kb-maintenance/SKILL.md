---
name: kb-maintenance
description: Refreshing, verifying and explaining the Playwright knowledge base, and syncing Playwright's agent definitions. Use on Playwright upgrades, stale-knowledge warnings or the weekly refresh.
---

# Knowledge-base maintenance

- `npx qeh kb refresh` rebuilds `knowledge/playwright/<version>/` from the installed type declarations, the official docs at the matching Git tag, release notes and the harness patterns. Unchanged pages are skipped; an unreachable source keeps the previous content with a warning.
- The same refresh regenerates Playwright's agents into `knowledge/agents/playwright/` and recomposes the `qe-*` agents. Workspace customisations belong in `.claude/agent-overlays/<agent>.md`.
- `--pr` commits the refresh on a branch for review; `knowledge/CHANGES.md` is the pull-request body.
- `npx qeh kb verify` runs every pattern against the installed version. Treat a failure as a behaviour change to report.
- Strict mode (`kb.strict: true` in config) blocks generation when the knowledge base is older than `kb.maxAgeDays` or built for another version.
