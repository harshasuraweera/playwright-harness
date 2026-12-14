import { defineApp } from '@harshasuraweera/playwright-harness';

// Application profile (section 13). Precedence: harness defaults < qe.config.ts < this file < QEH_* env vars < CLI flags.
// Secrets are references only (env:NAME); put the values in .env, never here.
export default defineApp({
  name: 'todo',
  style: 'playwright',
  environments: {
    staging: { baseUrl: 'https://demo.playwright.dev/todomvc/', class: 'non-prod', mutable: false },
  },
  roles: {
    // customer: { username: 'env:TODO_CUSTOMER_USER', password: 'env:TODO_CUSTOMER_PASS' },
  },
  ci: { providers: ['github'], shards: 2, branch: 'main' },
  scopes: {
    functional: { levels: ['smoke', 'regression'] },
    compatibility: { browsers: ['chromium', 'firefox', 'webkit'], devices: [] },
  },
});
