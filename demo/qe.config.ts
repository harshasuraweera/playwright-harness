import { defineWorkspace } from '@harshasuraweera/playwright-harness';

// Workspace profile: defaults shared by every app under apps/. Each app.config.ts can override them.
export default defineWorkspace({
  schemaVersion: 1,
  defaults: {
    style: 'playwright',
    kb: { maxAgeDays: 14, strict: false },
    approvals: { rules: 'required', plan: 'required', baselines: 'required', heals: 'required' },
    execution: { retries: { local: 0, ci: 2 } },
    ci: { providers: ['github'], shards: 1 },
    results: { keepRuns: 20 },
  },
});
