import { z } from 'zod';
import { SECRET_REF } from '../core/secrets.ts';

export const CONFIG_SCHEMA_VERSION = 1;

const secretRef = z
  .string()
  .regex(SECRET_REF, 'must be a secret reference such as env:NAME, never a literal value');

export const EnvClass = z.enum(['local', 'non-prod', 'production']);
export const Style = z.enum(['playwright', 'gherkin', 'both']);
export const Browser = z.enum(['chromium', 'firefox', 'webkit', 'chrome', 'msedge']);

const Environment = z.strictObject({
  baseUrl: z.url(),
  class: EnvClass,
  mutable: z.boolean(),
  allowlist: z.array(z.string()), // extra hosts beyond the baseUrl host (NFR-SAF-01)
  rateLimitPerSecond: z.number().positive(),
});

const Role = z.strictObject({
  username: secretRef,
  password: secretRef,
  totp: secretRef.optional(),
});

const Scopes = z.strictObject({
  functional: z.strictObject({
    enabled: z.boolean(),
    levels: z.array(z.enum(['smoke', 'regression', 'exhaustive'])),
    depth: z.enum(['happy', 'negative', 'negative+boundary']),
  }),
  api: z.strictObject({
    enabled: z.boolean(),
    baseUrl: z.string().optional(), // absolute, or a path joined to the environment's baseUrl; default: the spec's first server
    roles: z.array(z.string()).optional(), // roles to test authenticated operations with; default: all roles
  }),
  performance: z.strictObject({
    enabled: z.boolean(),
    runs: z.number().int().min(1),
    profiles: z.array(z.enum(['mobile', 'desktop'])),
    // lcp, cls, tbt, ttfb (ms or unitless), transferKb, and Lighthouse category scores 0-100 (performance, accessibility, best-practices, seo)
    budgets: z.record(z.string(), z.number()),
    tolerancePct: z.number().min(0), // within budget * (1 + tolerance) is a warning, beyond it a breach
  }),
  accessibility: z.strictObject({
    enabled: z.boolean(),
    standard: z.enum(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']),
    baseline: z.string(),
    keyboard: z.boolean(),
    reflow: z.boolean(),
  }),
  compatibility: z.strictObject({
    enabled: z.boolean(),
    browsers: z.array(Browser).min(1),
    devices: z.array(z.string()),
    breakpoints: z.array(z.number().int().positive()),
  }),
  visual: z.strictObject({ enabled: z.boolean(), maxDiffPixelRatio: z.number().min(0).max(1), mask: z.array(z.string()) }),
  // Server-side load tests with k6 (FR-PERF-05). Refused in production; capped in non-production (section 14).
  load: z.strictObject({
    enabled: z.boolean(),
    vus: z.number().int().positive(),
    duration: z.string().regex(/^\d+[smh]$/, 'like "1m"'),
    rampUp: z.string().regex(/^\d+[smh]$/),
    thresholds: z.strictObject({ p95: z.number().positive(), errorRate: z.number().min(0).max(1) }),
    targets: z.array(z.string()), // paths; default: GET API operations without parameters, then the audit pages
    role: z.string().optional(), // session to load-test signed-in endpoints with
    limits: z.strictObject({ vus: z.number().int().positive(), duration: z.string().regex(/^\d+[smh]$/) }), // caps outside local environments
    image: z.string(),
  }),
  security: z.strictObject({
    enabled: z.boolean(),
    mode: z.enum(['passive', 'active']),
    allowlist: z.array(z.string()),
    scopeFile: z.string(),
    failOn: z.enum(['low', 'medium', 'high']),
    // Optional OWASP ZAP baseline scan in a container (FR-SEC-05); pin an exact image tag (NFR-DET-01).
    zap: z.strictObject({ enabled: z.boolean(), image: z.string() }),
  }),
});

const Approval = z.enum(['required', 'optional']);

export const EffectiveAppConfig = z
  .strictObject({
    schemaVersion: z.literal(CONFIG_SCHEMA_VERSION),
    name: z.string().regex(/^[a-z][a-z0-9-]*$/, 'use lower-case letters, digits and dashes'),
    language: z.literal('typescript'),
    style: Style,
    defaultEnvironment: z.string(),
    environments: z.record(z.string(), Environment),
    roles: z.record(z.string(), Role),
    inputs: z.strictObject({
      cases: z.strictObject({ file: z.string(), mapping: z.string().optional() }).optional(),
      api: z.strictObject({ openapi: z.string() }).optional(),
    }),
    scopes: Scopes,
    discovery: z.strictObject({
      maxPages: z.number().int().positive(), // per role
      depth: z.number().int().positive(),
      minutes: z.number().positive(), // time budget per role
      roles: z.array(z.string()),
      loginUrl: z.string(), // path or URL of the sign-in form; empty: follow the app from the first start path
      logoutUrl: z.string(), // used only by the security scope's session checks
      startPaths: z.array(z.string()).min(1),
      exclude: z.array(z.string()), // regular expressions on the URL path
      allowProduction: z.boolean(), // read-only discovery of a production-class environment (FR-DIS-14)
    }),
    // Stored sessions per role: reused for sessionHours; a missing session fails in CI, warns locally (or
    // prompts for a manual sign-in with run --interactive).
    auth: z.strictObject({ sessionHours: z.number().positive() }),
    approvals: z.strictObject({ rules: Approval, plan: Approval, baselines: Approval, heals: Approval }),
    kb: z.strictObject({ maxAgeDays: z.number().int().positive(), strict: z.boolean() }),
    execution: z.strictObject({
      retries: z.strictObject({ local: z.number().int().min(0), ci: z.number().int().min(0) }),
      workers: z.union([z.number().int().positive(), z.string().regex(/^\d+%$/)]).optional(),
    }),
    ci: z.strictObject({
      providers: z.array(z.enum(['github', 'gitlab', 'jenkins'])),
      shards: z.number().int().positive(),
      retentionDays: z.number().int().positive(),
      branch: z.string(), // the main branch: merges run regression
    }),
    // Gherkin output (FR-TD-04): feature keywords in this language (Cucumber dialect code, e.g. en, de, fr).
    gherkin: z.strictObject({ language: z.string().regex(/^[a-z]{2,3}(-[a-z0-9]+)*$/i) }),
    // Impact selection (FR-EXE-06): application source paths (globs from the repository root) to routes or tags.
    impact: z.strictObject({
      map: z.array(z.strictObject({ paths: z.array(z.string()).min(1), routes: z.array(z.string()).optional(), tags: z.array(z.string()).optional() })),
    }),
    // Test data (FR-DATA-03..06): how the sweeper finds and removes leftovers created by tests, through the API.
    data: z.strictObject({
      olderThanHours: z.number().positive(),
      sweep: z.array(z.strictObject({
        list: z.string().regex(/^GET \S+$/, 'like "GET /api/items"'),
        delete: z.string().regex(/^DELETE \S*\{id\}\S*$/, 'like "DELETE /api/items/{id}"'),
        idField: z.string(),
        nameField: z.string(),
        role: z.string().optional(),
      })),
    }),
    // Trackers (FR-IMP-11, FR-TRI-04). Tokens are secret references only.
    trackers: z.strictObject({
      testrail: z.strictObject({ url: z.url(), user: secretRef, token: secretRef }).optional(),
      jira: z.strictObject({ url: z.url(), user: secretRef, token: secretRef, project: z.string(), issueType: z.string() }).optional(),
      github: z.strictObject({ repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/).optional(), labels: z.array(z.string()) }).optional(),
    }),
    results: z.strictObject({ keepRuns: z.number().int().positive() }),
    // Pages the audit scopes visit; default: discovered routes (least-privileged role) or "/".
    audit: z.strictObject({ pages: z.array(z.strictObject({ path: z.string(), role: z.string().optional() })) }),
    // What fails the build per scope (FR-CI-08); "warn" reports without failing.
    policy: z.strictObject({
      functional: z.enum(['fail', 'warn']),
      api: z.enum(['fail', 'warn']),
      performance: z.enum(['fail', 'warn']),
      accessibility: z.enum(['fail', 'warn']),
      compatibility: z.enum(['fail', 'warn']),
      visual: z.enum(['fail', 'warn']),
      security: z.enum(['fail', 'warn']),
      load: z.enum(['fail', 'warn']),
    }),
    models: z.record(z.string(), z.enum(['strongest', 'balanced', 'fast'])),
    profiles: z.record(
      z.string(),
      z.strictObject({ tags: z.array(z.string()).optional(), scopes: z.array(z.string()).optional() }),
    ),
  })
  .superRefine((cfg, ctx) => {
    if (!cfg.environments[cfg.defaultEnvironment]) {
      ctx.addIssue({
        code: 'custom',
        path: ['defaultEnvironment'],
        message: `"${cfg.defaultEnvironment}" is not one of the environments: ${Object.keys(cfg.environments).join(', ') || '(none)'}`,
      });
    }
    for (const role of cfg.discovery.roles) {
      if (!cfg.roles[role]) {
        ctx.addIssue({ code: 'custom', path: ['discovery', 'roles'], message: `role "${role}" is not defined under roles` });
      }
    }
    for (const [name, env] of Object.entries(cfg.environments)) {
      if (env.class === 'production' && env.mutable) {
        ctx.addIssue({
          code: 'custom',
          path: ['environments', name, 'mutable'],
          message: 'a production-class environment can never be mutable (section 14)',
        });
      }
    }
  });

export type AppConfig = z.infer<typeof EffectiveAppConfig>;
export type EnvironmentConfig = AppConfig['environments'][string];

type DeepPartial<T> = T extends unknown[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T;

// What users write. Environments may omit fields that have safe defaults.
export type EnvironmentInput = Pick<EnvironmentConfig, 'baseUrl' | 'class'> & Partial<EnvironmentConfig>;
export type AppInput = DeepPartial<Omit<AppConfig, 'name' | 'environments'>> & {
  name: string;
  environments: Record<string, EnvironmentInput>;
};
export type WorkspaceInput = {
  schemaVersion?: number;
  defaults?: DeepPartial<Omit<AppConfig, 'name' | 'environments' | 'roles' | 'inputs' | 'defaultEnvironment'>>;
};

export function defineApp(config: AppInput): AppInput {
  return config;
}

export function defineWorkspace(config: WorkspaceInput): WorkspaceInput {
  return config;
}
