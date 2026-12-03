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

// Harness-owned files: agents, skills, commands, settings, policy and config. Agents must not rewrite the harness's
// approach on their own; people change these, and corrections go through "qeh lessons add".
const PROTECTED = [
  /^\.claude\/(agents|skills|commands|agent-overlays)\//,
  /^\.claude\/(settings(\.local)?\.json|qeh\.lock\.json)$/,
  /^CLAUDE\.md$/,
  /^lessons\.md$/,
  /^qe\.config\.ts$/,
  /^\.mcp\.json$/,
  /^tsconfig\.json$/,
  /^knowledge\//,
  /^templates\//,
  /^ci\//,
  /^node_modules\//,
  /^apps\/[^/]+\/(app\.config\.ts|playwright\.config\.ts)$/,
];

export function isProtected(root: string, file: string): boolean {
  const rel = relative(root, resolve(root, file)).replace(/\\/g, '/');
  return PROTECTED.some((p) => p.test(rel));
}

const BLOCK_HINT = 'This file belongs to the harness and is changed only by people. To record a correction, run: npx qeh lessons add "<what to do differently>" [--scope <agent>]. Propose other changes to the person instead of making them.\n';

// PreToolUse on Write/Edit/MultiEdit/NotebookEdit: block edits to harness-owned files.
export function preEditHook(root: string, input = hookInput()): number {
  const file = input?.tool_input?.file_path ?? (input?.tool_input as { notebook_path?: string } | undefined)?.notebook_path;
  if (!file || !isProtected(root, file)) return 0;
  process.stderr.write(`qeh guard blocked editing ${file}. ${BLOCK_HINT}`);
  return 2;
}

// Shell commands that write to a protected path (redirection, in-place edits, moves, deletes, copies).
const WRITERS = /(^|\s)(rm|mv|cp|del|tee|touch|truncate|sed\s+-i\S*|perl\s+-\S*i|Remove-Item|Set-Content|Add-Content|Out-File|Move-Item|Copy-Item|New-Item|Clear-Content)(\s|$)/;

export function protectedShellTarget(root: string, command: string): string | undefined {
  const unquote = (t: string) => t.replace(/^["']|["']$/g, '');
  for (const m of command.matchAll(/>>?\s*([^\s|;&<>]+)/g)) if (isProtected(root, unquote(m[1]!))) return unquote(m[1]!);
  for (const segment of command.split(/[|;&]+/)) {
    if (!WRITERS.test(segment)) continue;
    for (const token of segment.trim().split(/\s+/).map(unquote)) if (!token.startsWith('-') && isProtected(root, token)) return token;
  }
  return undefined;
}

// PreToolUse on Bash: block writes to harness files, and "git commit" when staged files hold secrets or forbidden paths.
export function preBashHook(root: string): number {
  const command = hookInput()?.tool_input?.command ?? '';
  const target = protectedShellTarget(root, command);
  if (target) { process.stderr.write(`qeh guard blocked a shell write to ${target}. ${BLOCK_HINT}`); return 2; }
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
