import { defineApp } from '@harshasuraweera/playwright-harness';

// Application profile (section 13). Precedence: harness defaults < qe.config.ts < this file < QEH_* env vars < CLI flags.
// Secrets are references only (env:NAME); put the values in .env, never here.
export default defineApp({
  name: '{{APP}}',
  style: '{{STYLE}}',
  environments: {
    {{ENV_NAME}}: { baseUrl: '{{BASE_URL}}', class: '{{ENV_CLASS}}', mutable: {{MUTABLE}} },
  },
  roles: {
    // customer: { username: 'env:{{APP_UPPER}}_CUSTOMER_USER', password: 'env:{{APP_UPPER}}_CUSTOMER_PASS' },
  },
  scopes: {
    functional: { levels: ['smoke', 'regression'] },
    compatibility: { browsers: ['chromium', 'firefox', 'webkit'], devices: [] },
  },
});
