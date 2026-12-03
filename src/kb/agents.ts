import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { json, readJson, writeIfChanged } from '../core/fsutil.ts';

// Agent-definition sync (FR-KB-10): regenerate Playwright's agents into a temporary folder on every
// refresh and keep them as reference copies in knowledge/agents/playwright/. The workspace agents
// (.claude/agents/qe-*.md) are composed from these copies plus harness overlays by "qeh agents build",
// so upstream files are never edited and upstream changes flow in on each version bump.

export const UPSTREAM_DIR = join('knowledge', 'agents', 'playwright');

export interface AgentSync {
  added: string[];
  updated: string[];
  unchanged: string[];
  removed: string[];
  mcpAdded: string[];
}

export function syncAgents(root: string, version: string): AgentSync {
  const result: AgentSync = { added: [], updated: [], unchanged: [], removed: [], mcpAdded: [] };
  const tmp = mkdtempSync(join(tmpdir(), 'qeh-agents-'));
  try {
    const cli = createRequire(join(root, 'package.json')).resolve('@playwright/test/cli');
    const res = spawnSync(process.execPath, [cli, 'init-agents', '--loop=claude'], { cwd: tmp, encoding: 'utf8' });
    if (res.status !== 0) throw new Error(`playwright init-agents failed: ${(res.stderr || res.stdout).trim()}`);

    const srcDir = join(tmp, '.claude', 'agents');
    const destDir = join(root, UPSTREAM_DIR);
    const names = existsSync(srcDir) ? readdirSync(srcDir).filter((f) => f.endsWith('.md')).sort() : [];
    for (const name of names) {
      const dest = join(destDir, name);
      const existed = existsSync(dest);
      if (writeIfChanged(dest, readFileSync(join(srcDir, name), 'utf8'))) (existed ? result.updated : result.added).push(name);
      else result.unchanged.push(name);
    }
    for (const old of existsSync(destDir) ? readdirSync(destDir).filter((f) => f.endsWith('.md') && !names.includes(f)) : []) {
      rmSync(join(destDir, old));
      result.removed.push(old);
    }
    writeIfChanged(join(root, 'knowledge', 'agents.lock.json'), json({ playwright: version, files: names }));

    // The upstream agents call the "playwright-test" MCP server; add it once, keep user edits.
    const upstreamMcp = readJson<{ mcpServers?: Record<string, unknown> }>(join(tmp, '.mcp.json'));
    const mcpFile = join(root, '.mcp.json');
    const mcp = readJson<{ mcpServers: Record<string, unknown> }>(mcpFile) ?? { mcpServers: {} };
    for (const [name, server] of Object.entries(upstreamMcp?.mcpServers ?? {})) {
      if (!mcp.mcpServers[name]) {
        mcp.mcpServers[name] = server;
        result.mcpAdded.push(name);
      }
    }
    if (result.mcpAdded.length) writeIfChanged(mcpFile, json(mcp));
    return result;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
