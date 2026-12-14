// Public API of @harshasuraweera/playwright-harness, imported by workspace and app config files.
export { defineApp, defineWorkspace, CONFIG_SCHEMA_VERSION } from './config/schema.ts';
export type { AppConfig, AppInput, EnvironmentConfig, EnvironmentInput, WorkspaceInput } from './config/schema.ts';
export { loadAppConfig, resolveAppConfig, findWorkspaceRoot, listApps } from './config/load.ts';
export { hostAllowed, actionAllowed } from './commands/guard.ts';
export type { PrimitiveResult, Check, Status } from './core/result.ts';
