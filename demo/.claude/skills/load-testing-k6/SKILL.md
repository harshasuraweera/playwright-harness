---
name: load-testing-k6
description: How the load scope runs server-side load tests with k6 - targets, thresholds, safety limits per environment, and how to read the results. Use when setting up or explaining a load test.
---

# Load testing with k6

- Enable `scopes.load` in `app.config.ts`: `vus`, `duration`, `rampUp`, `thresholds` (`p95` in ms, `errorRate` as a fraction), optional `role` (a signed-in session) and `targets` (paths). Run with `npx qeh audit --app <app> --scopes load`.
- Default targets: GET API operations without path parameters and the discovered pages, limited to what the load role may open; a refused request is not a load result.
- Safety (section 14): refused in production-class environments; outside local environments `vus` and `duration` are capped by `scopes.load.limits` (default 50 virtual users, 10 minutes). Targets must be on the allowlist.
- Runtime: a local `k6` binary, else the pinned `grafana/k6` image through Docker or nerdctl. A target on this machine is reached from the container as `host.docker.internal`; the app must listen on an interface the container can reach.
- Findings: p95 or error rate over threshold is high; a single endpoint over the p95 threshold is medium; dropped iterations mean the load generator, not the target, was the limit.
- The script (`load.js`), the raw k6 summary and the metrics are in the run's `load/` folder; `results/history/load.json` keeps metrics per run for trends.
- This is a capacity check against budgets, not a soak or chaos test; agree target load with the system's owners first.
