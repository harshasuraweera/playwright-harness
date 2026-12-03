---
name: accessibility-wcag
description: What the accessibility scope checks (axe-core at a WCAG level, keyboard, dialog focus, reflow), how the baseline of accepted violations works, and what needs manual review. Use when reading accessibility findings or fixing them.
---

# Accessibility (WCAG)

- axe-core runs on every audit page and on each dialog opened from a disclosure control, with the tags for `scopes.accessibility.standard` (default `wcag22aa`). Impact critical/serious is high, moderate medium, minor low.
- Keyboard: Tab through the page; a stuck focus is a trap (2.1.2), focus without a visible indicator fails 2.4.7; dialogs must take focus and return it to the trigger on Escape (2.4.3). A missing skip link is informational (landmarks can satisfy 2.4.1).
- Reflow: the page must not scroll horizontally at 320 px (1.4.10).
- Baseline (`a11y-baseline.json`): `npx qeh a11y-accept --app <app> --run <id> --owner <who> --expires YYYY-MM-DD --reason "<why>"` accepts the run's current violations; entries stop counting as accepted after they expire. Commit the change through a pull request.
- New violations fail the scope; baselined ones are listed but do not.
- Automated checks find only part of WCAG. Always list the manual-review items from the report: alternative text, reading order, custom widget keyboard use, form error messages, consistent navigation, hover content, timing and motion, screen-reader announcements.
