import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import type { Need, PrimitiveResult } from './result.ts';
import { registerSecret } from './redact.ts';

// Human-in-the-loop preflight. A command that lacks data, or reaches a step a person must sign off,
// returns `needs` before it changes anything. In a terminal the CLI asks for each one and runs the
// command again; elsewhere (CI, --json, no TTY) the command stops as BLOCKED with the list, exit code 2.
// Approvals can be given up front with --approve <id...> or QEH_APPROVE=id,id (a person writing the
// pipeline is the approver); every approval is appended to .qeh/approvals.log.

const answers = new Map<string, string>();
const approvals = new Set<string>((process.env.QEH_APPROVE ?? '').split(',').map((s) => s.trim()).filter(Boolean));

export function approve(ids: string[]): void {
  for (const id of ids) approvals.add(id);
}

export function approved(id: string): boolean {
  return approvals.has(id) || approvals.has('*');
}

export function answer(id: string): string | undefined {
  return answers.get(id);
}

export function secretNeed(ref: string, what: string): Need {
  const name = ref.slice(ref.indexOf(':') + 1);
  return { id: `secret:${name}`, kind: 'secret', question: `Value for ${name} (${what})`, env: name, hint: `saved to .env, which is git-ignored` };
}

export function approvalNeed(id: string, question: string, hint?: string): Need {
  return { id: `approve:${id}`, kind: 'approval', question, ...(hint ? { hint } : {}) };
}

// Returns a BLOCKED result when any need is still open; undefined when the command can proceed.
export function blocked(primitive: string, needs: Need[]): PrimitiveResult | undefined {
  const open = needs.filter((n) => (n.kind === 'approval' ? !approved(n.id) : n.env ? !process.env[n.env] : !answers.has(n.id)));
  return open.length ? { primitive, status: 'fail', needs: open, errors: [`${open.length} item(s) need a person before ${primitive} can continue`] } : undefined;
}

export function canAsk(asJson: boolean): boolean {
  return !asJson && !!process.stdin.isTTY && !process.env.CI;
}

function saveEnv(root: string, name: string, value: string): void {
  const file = join(root, '.env');
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith(`${name}=`)) : [];
  lines.push(`${name}=${JSON.stringify(value)}`);
  writeFileSync(file, lines.join('\n') + '\n');
}

export function record(root: string | undefined, id: string, primitive: string, via = 'terminal'): void {
  if (!root) return;
  mkdirSync(join(root, '.qeh'), { recursive: true });
  appendFileSync(join(root, '.qeh', 'approvals.log'), JSON.stringify({ at: new Date().toISOString(), by: userInfo().username, via, id, primitive }) + '\n');
}

// One question per readline; secrets are read without echo.
async function prompt(question: string, secret = false): Promise<string> {
  if (secret) process.stderr.write(question);
  const output = secret ? new Writable({ write: (_c, _e, cb) => cb() }) : process.stderr;
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return (await rl.question(secret ? '' : question)).trim();
  } finally {
    rl.close();
    if (secret) process.stderr.write('\n');
  }
}

// Asks a person for every open need. Returns false when they decline an approval or give no value.
export async function ask(root: string | undefined, result: PrimitiveResult): Promise<boolean> {
  process.stderr.write(`\n${result.primitive} needs your input before it continues:\n`);
  for (const n of result.needs ?? []) {
    if (n.hint) process.stderr.write(`  (${n.hint})\n`);
    if (n.kind === 'approval') {
      if (!/^y(es)?$/i.test(await prompt(`  ${n.question} [y/N] `))) return false;
      approvals.add(n.id);
      record(root, n.id, result.primitive);
      continue;
    }
    const choices = n.choices?.length ? ` (${n.choices.join('/')})` : '';
    const value = await prompt(`  ${n.question}${choices}: `, n.kind === 'secret');
    if (!value || (n.choices?.length && !n.choices.includes(value))) return false;
    if (n.kind === 'secret') registerSecret(value);
    if (n.env) {
      process.env[n.env] = value;
      if (root && n.kind === 'secret') saveEnv(root, n.env, value);
    }
    answers.set(n.id, value);
  }
  return true;
}
