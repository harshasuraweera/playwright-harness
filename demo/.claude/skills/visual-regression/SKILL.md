---
name: visual-regression
description: How visual comparison works - baselines, masks, thresholds and the explicit, reviewed update flow. Use when a visual check fails or baselines need changing.
---

# Visual regression

- Each audit page is captured full-page at 1280x800 with animations disabled and `scopes.visual.mask` selectors masked (dates, ads, live counters), then compared with `apps/<app>/baselines/<page>[.<role>].chromium.png`.
- More than `maxDiffPixelRatio` (default 1%) differing pixels, or a size change, is a high-severity finding; the new image and a diff image are saved in the run's `visual/` folder.
- Baselines change only with `npx qeh audit --app <app> --scopes visual --update-baselines`, and the new images are reviewed in a pull request. Never update baselines to make a failing check pass without that review.
- Create baselines inside the pinned CI container so fonts and rendering match the environment that compares them.
