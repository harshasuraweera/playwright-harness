# Agent overlays

Add `<agent-name>.md` here (for example `qe-generator.md`) to extend a harness agent with workspace-specific instructions. `npx qeh agents build` appends it to the composed agent under "Workspace additions". Overlays survive harness upgrades and Playwright agent syncs; never edit `.claude/agents/qe-*.md` directly.
