import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileIssues } from '../commands/gate.ts';
import { readJson } from '../core/fsutil.ts';
import { type Check, type PrimitiveResult, worst } from '../core/result.ts';
import { currentVersion, kbDir } from './status.ts';

interface JsonReport {
  suites: { file: string; specs: { title: string; ok: boolean }[]; suites?: JsonReport['suites'] }[];
  stats: { expected: number; unexpected: number; flaky: number };
}

function specs(suites: JsonReport['suites'], out: { file: string; title: string; ok: boolean }[] = []) {
  for (const s of suites ?? []) {
    for (const sp of s.specs ?? []) out.push({ file: s.file, title: sp.title, ok: sp.ok });
    specs(s.suites ?? [], out);
  }
  return out;
}

// Every verified pattern is type-checked and run as a real test against the pinned version (FR-KB-11).
export function verifyPatterns(root: string): PrimitiveResult<{ passed: number; failed: number }> {
  const version = currentVersion(root);
  if (!version) return { primitive: 'kb verify', status: 'fail', errors: ['no knowledge base built; run "qeh kb refresh"'] };
  const dir = join(kbDir(root, version), 'patterns');
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.spec.ts')).map((f) => join(dir, f)) : [];
  if (files.length === 0) return { primitive: 'kb verify', status: 'fail', errors: [`no patterns in ${dir}`] };

  const checks: Check[] = [];
  const issues = compileIssues(root, { extraRoots: files, files });
  for (const i of issues) checks.push({ id: `compile:${i.kind}`, status: 'fail', message: `${i.file}:${i.line} ${i.message}` });

  const out = mkdtempSync(join(tmpdir(), 'qeh-verify-'));
  try {
    const cli = createRequire(join(root, 'package.json')).resolve('@playwright/test/cli');
    const res = spawnSync(process.execPath, [cli, 'test', '--config', join(dir, 'patterns.config.ts')], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, QEH_OUT: out },
    });
    const report = readJson<JsonReport>(join(out, 'results.json'));
    if (!report) {
      checks.push({ id: 'run', status: 'fail', message: `patterns did not run: ${(res.stderr || res.stdout).trim().slice(0, 500)}` });
      return { primitive: 'kb verify', status: 'fail', checks };
    }
    const all = specs(report.suites);
    for (const s of all) checks.push({ id: `pattern:${s.file.replace(/\.spec\.ts$/, '')}`, status: s.ok ? 'ok' : 'fail', message: s.title });
    const failed = all.filter((s) => !s.ok).length;
    return { primitive: 'kb verify', status: worst(checks.map((c) => c.status)), data: { passed: all.length - failed, failed }, checks };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
