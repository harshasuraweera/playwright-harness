import { CONFIG_SCHEMA_VERSION } from './schema.ts';

// Layer 1 of the configuration precedence (section 13): harness defaults.
export const HARNESS_DEFAULTS = {
  schemaVersion: CONFIG_SCHEMA_VERSION,
  language: 'typescript',
  style: 'playwright',
  roles: {},
  inputs: {},
  scopes: {
    functional: { enabled: true, levels: ['smoke', 'regression'], depth: 'negative' },
    api: { enabled: false },
    performance: { enabled: false, runs: 5, profiles: ['mobile', 'desktop'], budgets: { lcp: 2500, cls: 0.1, tbt: 300 }, tolerancePct: 10 },
    accessibility: { enabled: false, standard: 'wcag22aa', baseline: 'a11y-baseline.json', keyboard: true, reflow: true },
    compatibility: { enabled: true, browsers: ['chromium'], devices: [], breakpoints: [320, 768, 1024, 1440] },
    visual: { enabled: false, maxDiffPixelRatio: 0.01, mask: [] },
    load: { enabled: false, vus: 10, duration: '1m', rampUp: '30s', thresholds: { p95: 800, errorRate: 0.01 }, targets: [], limits: { vus: 50, duration: '10m' }, image: 'grafana/k6:2.4.0' },
    security: { enabled: false, mode: 'passive', allowlist: [], scopeFile: 'security-scope.yaml', failOn: 'medium', zap: { enabled: false, image: 'ghcr.io/zaproxy/zaproxy:2.16.1' } },
  },
  discovery: { maxPages: 200, depth: 5, minutes: 10, roles: [], loginUrl: '/login', logoutUrl: '/logout', startPaths: ['/'], exclude: [], allowProduction: false },
  auth: { sessionHours: 12 },
  approvals: { rules: 'required', plan: 'required', baselines: 'required', heals: 'required' },
  kb: { maxAgeDays: 14, strict: false },
  execution: { retries: { local: 0, ci: 2 } },
  ci: { providers: ['github'], shards: 1, retentionDays: 14, branch: 'main' },
  trackers: {},
  data: { olderThanHours: 24, sweep: [] },
  impact: { map: [] },
  gherkin: { language: 'en' },
  results: { keepRuns: 20 },
  audit: { pages: [] },
  policy: { functional: 'fail', api: 'fail', performance: 'fail', accessibility: 'fail', compatibility: 'fail', visual: 'fail', security: 'fail', load: 'fail' },
  // Model policy per agent role (FR-AGT-06): strongest -> opus, balanced -> sonnet, fast -> haiku.
  models: {
    orchestrator: 'strongest', importer: 'balanced', analyst: 'strongest', planner: 'strongest', generator: 'balanced',
    reviewer: 'strongest', healer: 'balanced', triager: 'balanced', librarian: 'fast',
  },
  profiles: {
    smoke: { tags: ['@smoke'] },
    pr: { tags: ['@smoke'] },
    regression: { tags: ['@smoke', '@regression'] },
    nightly: {},
    audit: { scopes: ['performance', 'accessibility', 'security'] },
  },
};

export const ENVIRONMENT_DEFAULTS = {
  mutable: false,
  allowlist: [] as string[],
  rateLimitPerSecond: 5,
};
