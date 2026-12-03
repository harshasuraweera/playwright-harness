---
name: cross-browser-mobile
description: How the compatibility scope runs the functional suite across browsers and devices, separates browser-specific failures, and sweeps responsive breakpoints. Use when configuring the browser matrix or investigating a browser-only failure.
---

# Cross-browser and mobile

- `scopes.compatibility.browsers` (chromium, firefox, webkit, chrome, msedge) and `devices` (Playwright descriptor names such as "Pixel 7", "iPhone 15") become Playwright projects. Locally only the first browser runs in `qeh run`; CI and the compatibility scope run the whole matrix.
- A test failing on some projects but not others is a high-severity browser-specific finding; a test failing everywhere is reported as medium and belongs to the functional scope.
- `breakpoints` (default 320, 768, 1024, 1440 px): every audit page is opened at each width and must not overflow horizontally.
- Install browsers with `npx playwright install <browser>` locally; CI takes them from the Playwright image.
- When a browser-only failure appears, check the knowledge base for engine differences before changing a locator, and never skip the test for that browser without a ticket.
