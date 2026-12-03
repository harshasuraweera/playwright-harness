---
name: performance-lighthouse
description: How the performance scope measures pages with Lighthouse, how budgets and the tolerance band work, and how to read medians and trends. Use when setting budgets or explaining a performance verdict.
---

# Performance with Lighthouse

- `scopes.performance`: `runs` per page and profile (default 5), `profiles` (mobile, desktop), `budgets`, `tolerancePct` (default 10).
- Budget keys: `lcp`, `fcp`, `tbt`, `ttfb` (ms), `cls`, `transferKb`, and category scores 0-100: `performance`, `accessibility`, `best-practices`, `seo`.
- Each page is measured `runs` times and judged on the median. Over budget but within budget x (1 + tolerance) is a low-severity warning; beyond it a high-severity breach.
- Signed-in pages are measured with the role's session cookies (Lighthouse storage reset is disabled).
- Mobile uses Lighthouse's simulated throttling, so local results are comparable between runs, not to field data.
- `results/history/performance.json` keeps medians per run; an LCP rise of more than 20% against the previous run is called out.
- Server-side load testing (k6) is a later extension; this scope is client-side only.
