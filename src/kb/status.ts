import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installedPlaywright } from '../commands/doctor.ts';
import type { Status } from '../core/result.ts';

export const kbRoot = (root: string) => join(root, 'knowledge', 'playwright');
export const kbDir = (root: string, version: string) => join(kbRoot(root), version);

export interface KbIndex {
  schemaVersion: number;
  playwright: string;
  tag: string;
  builtAt: string;
  harness: string;
  sources: { kind: string; trust: number; url: string; ref?: string; note?: string }[];
  pages: Record<string, { sha: string; hash: string; url: string; title: string }>;
  llmsTxt: string | null;
  counts: { pages: number; chunks: number; apiTypes: number; apiMembers: number; deprecations: number; patterns: number };
  warnings: string[];
}

export function currentVersion(root: string): string | undefined {
  const file = join(kbRoot(root), 'current.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).version : undefined;
}

export function readIndex(root: string, version: string): KbIndex | undefined {
  const file = join(kbDir(root, version), 'index.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined;
}

export interface KbPolicy {
  maxAgeDays: number;
  strict: boolean;
}

// Freshness check before any generation (FR-KB-07): warn when stale or mismatched, block in strict mode.
export function kbStatus(root: string, policy: KbPolicy = { maxAgeDays: 14, strict: false }, now = new Date()) {
  const installed = installedPlaywright(root);
  const version = currentVersion(root);
  const index = version ? readIndex(root, version) : undefined;
  const bad: Status = policy.strict ? 'fail' : 'warn';
  const base = { installed, version, builtAt: index?.builtAt, ageDays: undefined as number | undefined };
  if (!installed) return { ...base, status: 'fail' as Status, message: '@playwright/test is not installed' };
  if (!index) return { ...base, status: bad, message: `no knowledge base built; run "qeh kb refresh"` };
  // Age counts from the last successful check (local state) or, in a fresh clone, from the last content change.
  const stateFile = join(root, 'knowledge', '.state.json');
  const state = existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, 'utf8')) : undefined;
  const checked = state?.version === version ? Math.max(new Date(state.checkedAt).getTime(), new Date(index.builtAt).getTime()) : new Date(index.builtAt).getTime();
  const ageDays = Math.floor((now.getTime() - checked) / 86_400_000);
  if (version !== installed) {
    return { ...base, ageDays, status: bad, message: `knowledge base is for Playwright ${version} but ${installed} is installed; run "qeh kb refresh"` };
  }
  if (ageDays > policy.maxAgeDays) {
    return { ...base, ageDays, status: bad, message: `knowledge base is ${ageDays} days old (limit ${policy.maxAgeDays}); run "qeh kb refresh"` };
  }
  const warn = index.warnings.length ? ` with ${index.warnings.length} warning(s)` : '';
  return { ...base, ageDays, status: (index.warnings.length ? 'warn' : 'ok') as Status, message: `knowledge base for Playwright ${version}, checked ${ageDays} day(s) ago${warn}` };
}
