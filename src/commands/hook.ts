import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { compileIssues } from './gate.ts';
import { listApps, loadAppConfig } from '../config/load.ts';
import { guardScan, hostAllowed } from './guard.ts';

// Claude Code hooks. Exit code 2 blocks (PreToolUse) or reports back (PostToolUse) with stderr shown to the agent.

function hookInput(): { tool_input?: { command?: string; file_path?: string; url?: string } } | undefined {
  try {
    return JSON.parse(readFileSync(0, 'utf8'));
  } catch {
    return undefined;
  }
}

// PreToolUse on Bash: block "git commit" when staged files hold secrets or forbidden paths.
export function preBashHook(root: string): number {
  const command = hookInput()?.tool_input?.command ?? '';
  if (!/\bgit\b[^|;&]*\bcommit\b/.test(command)) return 0;
  const result = guardScan(root, true);
  if (result.status !== 'fail') return 0;
  const lines = (result.checks ?? []).filter((c) => c.status === 'fail').map((c) => `- ${c.id}: ${c.message}`);
  process.stderr.write(`qeh guard blocked this commit:\n${lines.join('\n')}\nUnstage these files or move secrets to .env.\n`);
  return 2;
}

// PreToolUse on browser navigation tools of the Playwright MCP servers: no navigation reaches a host
// outside the allowlist of some app environment (NFR-SAF-01), even when an agent is mistaken or manipulated.
export async function preNavigateHook(root: string, input = hookInput()): Promise<number> {
  const url = input?.tool_input?.url;
  if (!url || /^(about:|data:)/.test(url)) return 0;
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return 0; // relative navigation stays on the current origin
  }
  const allowed: string[] = [];
  for (const app of listApps(root)) {
    try {
      const cfg = await loadAppConfig(root, app);
      for (const env of Object.values(cfg.environments)) if (hostAllowed(env, target.href)) return 0;
      allowed.push(...Object.values(cfg.environments).flatMap((e) => [new URL(e.baseUrl).host, ...e.allowlist]));
    } catch {
      /* an invalid config allows nothing */
    }
  }
  process.stderr.write(`qeh guard blocked navigation to ${target.host}: not in any environment allowlist (${[...new Set(allowed)].join(', ') || 'none'}). Add it to app.config.ts only if the team owns it.\n`);
  return 2;
}

// PostToolUse on Write/Edit: compile an edited test file against the installed Playwright declarations,
// so an invented, removed or deprecated API is reported the moment it is written (FR-KB-04, FR-KB-05).
export function postEditHook(root: string): number {
  const file = hookInput()?.tool_input?.file_path;
  if (!file) return 0;
  const rel = relative(root, resolve(root, file)).replace(/\\/g, '/');
  if (!/^apps\/[^/]+\/.+\.ts$/.test(rel)) return 0;
  let issues;
  try {
    issues = compileIssues(root, { files: [rel] });
  } catch {
    return 0; // never block editing because the gate itself could not start
  }
  if (issues.length === 0) return 0;
  const lines = issues.map((i) => `- ${i.file}:${i.line}:${i.col} ${i.message}`);
  process.stderr.write(`qeh compile gate found problems in ${rel}:\n${lines.join('\n')}\nCheck the API with "npx qeh kb search <api>" and fix before continuing.\n`);
  return 2;
}
