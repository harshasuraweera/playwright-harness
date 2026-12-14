import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import YAML from 'yaml';
import { HARNESS_ROOT } from '../core/paths.ts';
import { HARNESS_DEFAULTS } from '../config/defaults.ts';
import { loadWorkspaceConfig, merge } from '../config/load.ts';
import type { WorkspaceInput } from '../config/schema.ts';
import { json, readJson, sha256, writeIfChanged } from '../core/fsutil.ts';
import type { PrimitiveResult } from '../core/result.ts';
import { UPSTREAM_DIR } from '../kb/agents.ts';

// Installs the harness's agents, skills and slash commands into .claude/ (FR-AGT-01..08).
// Agents that extend a Playwright agent are composed from the upstream copy plus a harness overlay,
// plus an optional workspace overlay in .claude/agent-overlays/<name>.md. Models follow the model policy.

const SOURCE = join(HARNESS_ROOT, 'claude');
const LOCK = join('.claude', 'qeh.lock.json');
const MODEL: Record<string, string> = { strongest: 'opus', balanced: 'sonnet', fast: 'haiku' };

interface Front {
  name: string;
  description: string;
  tools?: string;
  model?: string; // a role in the model policy, e.g. "generator"
  upstream?: string;
  'tools-remove'?: string;
  'tools-add'?: string;
}

export function splitFrontmatter(text: string): { front: Record<string, unknown>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { front: {}, body: text };
  return { front: YAML.parse(m[1]!) ?? {}, body: m[2]! };
}

const list = (s: unknown) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

function frontmatter(obj: Record<string, string>): string {
  // Quote values so long descriptions with colons stay valid YAML.
  return `---\n${Object.entries(obj).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n')}\n---\n`;
}

export function composeAgent(root: string, source: string, models: Record<string, string>): { name: string; content: string; warnings: string[] } {
  const warnings: string[] = [];
  const { front, body } = splitFrontmatter(source) as { front: Front & Record<string, unknown>; body: string };
  let tools = list(front.tools);
  let text = body;
  if (front.upstream) {
    const file = join(root, UPSTREAM_DIR, `${front.upstream}.md`);
    if (existsSync(file)) {
      const up = splitFrontmatter(readFileSync(file, 'utf8'));
      const remove = new Set(list(front['tools-remove']));
      tools = [...new Set([...list(up.front.tools).filter((t) => !remove.has(t)), ...list(front['tools-add'])])];
      text = text.replace('{{upstream}}', `## Upstream Playwright instructions (${front.upstream})\n\nThe harness rules above take precedence wherever these differ.\n\n${up.body.trim()}`);
    } else {
      warnings.push(`${front.name}: upstream ${front.upstream} not synced yet; run "qeh kb refresh"`);
      tools = list(front['tools-add']);
      text = text.replace('{{upstream}}', '');
    }
  }
  text = `${text.trimEnd()}\n\n## Workspace lessons\n\nBefore acting, run \`npx qeh lessons list --agent ${front.name}\` and follow every lesson it returns; they are corrections from the team and override your own approach (never the golden rules). When the person corrects how you work, record it in their words with \`npx qeh lessons add "<lesson>" --scope ${front.name}\` (or \`--scope all\`). Never edit harness files (\`.claude/\`, \`CLAUDE.md\`, \`lessons.md\`, \`qe.config.ts\`, \`knowledge/\`, app configs); propose such changes to the person instead.\n`;
  const overlay = join(root, '.claude', 'agent-overlays', `${front.name}.md`);
  if (existsSync(overlay)) text = `${text.trimEnd()}\n\n## Workspace additions\n\n${readFileSync(overlay, 'utf8').trim()}\n`;
  const tier = front.model ? models[front.model] ?? 'balanced' : 'balanced';
  const out: Record<string, string> = { name: front.name, description: front.description, model: MODEL[tier] ?? 'sonnet' };
  if (tools.length) out.tools = tools.join(', ');
  return { name: front.name, content: `${frontmatter(out)}\n<!-- qeh:managed. Customise in .claude/agent-overlays/${front.name}.md, not here. -->\n${text.trim()}\n`, warnings };
}

function files(dir: string, base = dir, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) files(join(dir, e.name), base, out);
    else out.push(relative(base, join(dir, e.name)).replace(/\\/g, '/'));
  }
  return out.sort();
}

export interface BuildData {
  written: string[];
  unchanged: number;
  conflicts: string[];
}

export async function buildAgents(root: string): Promise<PrimitiveResult<BuildData>> {
  const ws: WorkspaceInput = await loadWorkspaceConfig(root).catch(() => ({}));
  const models = merge(HARNESS_DEFAULTS.models, ws.defaults?.models) as Record<string, string>;
  const outputs = new Map<string, string>();
  const warnings: string[] = [];
  for (const f of files(join(SOURCE, 'agents'))) {
    const a = composeAgent(root, readFileSync(join(SOURCE, 'agents', f), 'utf8'), models);
    warnings.push(...a.warnings);
    outputs.set(`.claude/agents/${a.name}.md`, a.content);
  }
  for (const kind of ['skills', 'commands']) {
    for (const f of files(join(SOURCE, kind))) outputs.set(`.claude/${kind}/${f}`, readFileSync(join(SOURCE, kind, f), 'utf8'));
  }

  // Managed files the user edited are kept; the new version is parked for review.
  const lock = readJson<Record<string, string>>(join(root, LOCK)) ?? {};
  const next: Record<string, string> = {};
  const data: BuildData = { written: [], unchanged: 0, conflicts: [] };
  for (const [rel, content] of outputs) {
    const dest = join(root, rel);
    const hash = sha256(content);
    if (existsSync(dest)) {
      // Git on Windows may check files out with CRLF; content and hashes compare as LF.
      const current = readFileSync(dest, 'utf8').replace(/\r\n/g, '\n');
      if (current === content) { data.unchanged++; next[rel] = hash; continue; }
      if (lock[rel] !== sha256(current)) {
        writeIfChanged(join(root, 'knowledge', 'agents', 'harness', rel.replace(/^\.claude\//, '')), content);
        data.conflicts.push(rel);
        if (lock[rel]) next[rel] = lock[rel]!;
        continue;
      }
    }
    writeIfChanged(dest, content);
    data.written.push(rel);
    next[rel] = hash;
  }
  writeIfChanged(join(root, LOCK), json(next));
  if (data.conflicts.length) warnings.push(`edited by hand, kept as is (new versions in knowledge/agents/harness/): ${data.conflicts.join(', ')}`);
  return { primitive: 'agents build', status: warnings.length ? 'warn' : 'ok', data, warnings };
}
