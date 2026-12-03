import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { redact } from './redact.ts';
import type { PrimitiveResult } from './result.ts';

// Structured logs (NFR-OBS-01): one JSON line per primitive run and per agent tool call, redacted, in the
// workspace's .qeh/logs/ (git-ignored locally; upload it as a CI artifact when you need the audit trail).

const day = () => new Date().toISOString().slice(0, 10);

function append(root: string, file: string, entry: Record<string, unknown>): void {
  try {
    const dir = join(root, '.qeh', 'logs');
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `${file}-${day()}.jsonl`), `${redact(JSON.stringify(entry))}\n`);
  } catch {
    /* logging never breaks a primitive */
  }
}

export function logPrimitive(root: string, result: PrimitiveResult, durationMs: number, argv: string[]): void {
  append(root, 'qeh', {
    at: new Date().toISOString(),
    primitive: result.primitive,
    status: result.status,
    durationMs,
    argv,
    failed: (result.checks ?? []).filter((c) => c.status === 'fail').map((c) => c.id),
    warnings: result.warnings?.length ?? 0,
    errors: result.errors ?? [],
    ci: !!process.env.CI,
  });
}

interface HookInput { session_id?: string; tool_name?: string; tool_input?: Record<string, unknown>; tool_response?: unknown; hook_event_name?: string }

// The agent log records which tool each session used on what, so decisions can be traced afterwards.
export function logToolCall(root: string, input: HookInput): void {
  const ti = input.tool_input ?? {};
  const target = ti.command ?? ti.file_path ?? ti.url ?? ti.pattern ?? ti.path ?? ti.query ?? ti.prompt ?? '';
  const failed = typeof input.tool_response === 'object' && input.tool_response !== null && 'is_error' in input.tool_response ? Boolean((input.tool_response as { is_error?: boolean }).is_error) : undefined;
  append(root, 'agent', {
    at: new Date().toISOString(),
    session: input.session_id ?? null,
    tool: input.tool_name ?? null,
    target: String(target).slice(0, 300),
    ...(failed !== undefined ? { failed } : {}),
  });
}
