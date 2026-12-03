import { redact } from './redact.ts';

// Every primitive returns this envelope so agents and CI read the same data (FR-AGT-07).
export type Status = 'ok' | 'warn' | 'fail';

export interface Check {
  id: string;
  status: Status;
  message: string;
  hint?: string;
}

export interface PrimitiveResult<T = unknown> {
  primitive: string;
  status: Status;
  data?: T;
  checks?: Check[];
  artifacts?: string[];
  warnings?: string[];
  errors?: string[];
}

export function worst(statuses: Status[]): Status {
  if (statuses.includes('fail')) return 'fail';
  if (statuses.includes('warn')) return 'warn';
  return 'ok';
}

export function emit(result: PrimitiveResult, asJson: boolean): void {
  if (asJson) {
    process.stdout.write(redact(JSON.stringify(result, null, 2)) + '\n');
  } else {
    const lines = [`${result.primitive}: ${result.status.toUpperCase()}`];
    for (const c of result.checks ?? []) {
      lines.push(`  [${c.status}] ${c.id}: ${c.message}${c.hint ? `\n         hint: ${c.hint}` : ''}`);
    }
    for (const w of result.warnings ?? []) lines.push(`  warning: ${w}`);
    for (const e of result.errors ?? []) lines.push(`  error: ${e}`);
    for (const a of result.artifacts ?? []) lines.push(`  artifact: ${a}`);
    process.stdout.write(redact(lines.join('\n')) + '\n');
  }
  if (result.status === 'fail') process.exitCode = 1;
}
