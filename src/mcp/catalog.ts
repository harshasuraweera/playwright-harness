import { spawn } from 'node:child_process';
import type { Command } from 'commander';

// Every CLI command as an MCP tool, derived from the commander definitions so the tool list never drifts
// from the CLI. A call runs `qeh --json <command>` in the workspace without a terminal: a command that
// needs a person returns BLOCKED with `needs`, which the assistant relays to the user (see CLAUDE.md).

export interface CommandTool {
  name: string;
  description: string;
  inputSchema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
  path: string[];
  args: { name: string; variadic: boolean }[];
  options: { key: string; flag: string; kind: 'boolean' | 'value' | 'list'; negate: boolean }[];
}

// Interactive or internal commands that make no sense as a tool call.
const SKIP = new Set(['mcp', 'hook', 'where', 'auth login', 'kb search', 'kb status', 'gate compile']); // the last three are built-in tools

const APPROVE = {
  type: 'array',
  items: { type: 'string' },
  description: 'approval ids from a BLOCKED result. Pass an id ONLY after the user explicitly approved that exact item in this conversation; never on your own judgement',
};

type Internal = { _hidden?: boolean; _actionHandler?: unknown };

export function commandTools(program: Command): CommandTool[] {
  const out: CommandTool[] = [];
  const walk = (cmd: Command, path: string[]) => {
    for (const sub of cmd.commands) {
      const p = [...path, sub.name()];
      const id = p.join(' ');
      const internal = sub as unknown as Internal;
      if (internal._hidden || SKIP.has(id)) continue;
      if (sub.commands.length) walk(sub, p);
      if (!internal._actionHandler) continue;
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      const args = sub.registeredArguments.map((a) => ({ name: a.name(), variadic: a.variadic }));
      for (const a of sub.registeredArguments) {
        properties[a.name()] = a.variadic ? { type: 'array', items: { type: 'string' }, description: a.description || a.name() } : { type: 'string', description: a.description || a.name() };
        if (a.required) required.push(a.name());
      }
      const options: CommandTool['options'] = [];
      for (const o of sub.options) {
        if (!o.long) continue;
        const key = o.attributeName();
        const kind = o.variadic ? 'list' : o.required || o.optional ? 'value' : 'boolean';
        const schema: Record<string, unknown> = kind === 'list' ? { type: 'array', items: { type: 'string' } } : { type: kind === 'boolean' ? 'boolean' : 'string' };
        if (o.argChoices) (kind === 'list' ? (schema.items as Record<string, unknown>) : schema).enum = o.argChoices;
        schema.description = `${o.description}${o.defaultValue !== undefined && typeof o.defaultValue !== 'boolean' ? ` (default ${String(o.defaultValue)})` : ''}`;
        properties[key] = schema;
        if (o.mandatory) required.push(key);
        options.push({ key, flag: o.long, kind, negate: o.negate });
      }
      if (id === 'run') properties.extra = { type: 'array', items: { type: 'string' }, description: 'arguments passed to Playwright after --' };
      properties.approve = APPROVE;
      out.push({
        name: `qeh_${p.join('_').replace(/[^a-z0-9_]/gi, '_')}`,
        description: `npx qeh ${id}: ${sub.description()}`,
        inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}) },
        path: p, args, options,
      });
    }
  };
  walk(program, []);
  return out;
}

export function toArgv(tool: CommandTool, input: Record<string, unknown>): string[] {
  const argv = ['--json'];
  const approve = input.approve as string[] | undefined;
  if (approve?.length) argv.push('--approve', ...approve.map(String));
  argv.push(...tool.path);
  for (const a of tool.args) {
    const v = input[a.name];
    if (v === undefined) continue;
    argv.push(...(Array.isArray(v) ? v.map(String) : [String(v)]));
  }
  for (const o of tool.options) {
    const v = input[o.key];
    if (v === undefined || v === null) continue;
    if (o.kind === 'boolean') {
      if (o.negate ? v === false : v === true) argv.push(o.flag);
      continue;
    }
    const list = Array.isArray(v) ? v.map(String) : [String(v)];
    if (o.kind === 'list') argv.push(o.flag, ...list);
    else argv.push(o.flag, list[0]!);
  }
  const extra = input.extra as string[] | undefined;
  if (extra?.length) argv.push('--', ...extra.map(String));
  return argv;
}

// Runs the CLI as a child so long commands, process.exitCode and Playwright output stay isolated.
export function runTool(cli: string, root: string, argv: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [cli, ...argv], { cwd: root, env: { ...process.env, QEH_QUIET: '1', QEH_VIA: 'mcp' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('close', (code) => resolve({ code, stdout, stderr: stderr.slice(-4000) }));
  });
}
