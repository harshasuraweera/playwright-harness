import { createInterface } from 'node:readline';
import type { Command } from 'commander';
import { type CommandTool, commandTools, runTool, toArgv } from './catalog.ts';
import { compileGate } from '../commands/gate.ts';
import { redact } from '../core/redact.ts';
import { search } from '../kb/search.ts';
import { kbStatus } from '../kb/status.ts';

// Minimal MCP server over stdio (newline-delimited JSON-RPC 2.0) exposing qeh primitives to agents.

const TOOLS = [
  {
    name: 'kb_search',
    description: 'Search the version-matched Playwright knowledge base (docs, API surface from type declarations, release notes, verified patterns). Call before using any Playwright API not yet verified in this session.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'API name or topic, e.g. "getByRole name option" or "page.clock"' },
        limit: { type: 'number', description: 'maximum hits (default 5)' },
        kind: { type: 'string', enum: ['docs', 'types', 'release-notes', 'pattern', 'cheatsheet'] },
      },
      required: ['query'],
    },
  },
  { name: 'kb_status', description: 'Knowledge base version, age and whether it matches the installed Playwright.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'gate_compile',
    description: 'Type-check workspace tests against the installed Playwright declarations and flag deprecated API usage (gates G1 and G9).',
    inputSchema: { type: 'object', properties: { app: { type: 'string' }, files: { type: 'array', items: { type: 'string' } } } },
  },
];

type Req = { jsonrpc: '2.0'; id?: number | string; method: string; params?: Record<string, unknown> };

async function call(root: string, name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case 'kb_search':
      return search(root, String(args.query ?? ''), { limit: Number(args.limit ?? 5), kind: args.kind as string | undefined });
    case 'kb_status':
      return kbStatus(root);
    case 'gate_compile':
      return compileGate(root, { app: args.app as string | undefined, files: args.files as string[] | undefined });
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

export function serveMcp(root: string, version: string, program?: Command, cli?: string): void {
  const commands: CommandTool[] = program && cli ? commandTools(program) : [];
  const byName = new Map(commands.map((t) => [t.name, t]));
  const send = (msg: unknown) => process.stdout.write(JSON.stringify(msg) + '\n');
  const rl = createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let req: Req;
    try {
      req = JSON.parse(line);
    } catch {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
    }
    if (req.id === undefined) return; // notifications
    const reply = (result: unknown) => send({ jsonrpc: '2.0', id: req.id, result });
    try {
      switch (req.method) {
        case 'initialize':
          return reply({
            protocolVersion: (req.params?.protocolVersion as string) ?? '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'qeh', version },
          });
        case 'ping':
          return reply({});
        case 'tools/list':
          return reply({ tools: [...TOOLS, ...commands.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))] });
        case 'tools/call': {
          const p = req.params as { name: string; arguments?: Record<string, unknown> };
          const tool = byName.get(p.name);
          if (tool) {
            const res = await runTool(cli!, root, toArgv(tool, p.arguments ?? {}));
            const text = res.stdout.trim() || res.stderr.trim() || `exit code ${res.code}`;
            return reply({ content: [{ type: 'text', text: redact(text) }], isError: res.code === 1 });
          }
          try {
            const result = await call(root, p.name, p.arguments ?? {});
            return reply({ content: [{ type: 'text', text: redact(JSON.stringify(result, null, 2)) }] });
          } catch (e) {
            return reply({ content: [{ type: 'text', text: (e as Error).message }], isError: true });
          }
        }
        default:
          return send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: `method not found: ${req.method}` } });
      }
    } catch (e) {
      send({ jsonrpc: '2.0', id: req.id, error: { code: -32603, message: (e as Error).message } });
    }
  });
}
