import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { redactTokens } from './redact.ts';
import { isZip, unzip, zip } from './zip.ts';

// Removes tokens and credentials from run artifacts before anything is uploaded (FR-RES-05, FR-EXE-04):
// traces and blob reports (zips, recursively), HAR files, the HTML report's embedded data, and text results.

const MASK = '[REDACTED]';
const HEADER_PAIR = /("name"\s*:\s*"(?:cookie|set-cookie|authorization|proxy-authorization|x-api-key|x-auth-token|x-csrf-token)"\s*,\s*"value"\s*:\s*")((?:[^"\\]|\\.)*)(")/gi;
const STORAGE_COOKIE = /("cookies"\s*:\s*\[)([\s\S]*?)(\])/g;
const TEXT_EXT = new Set(['.json', '.jsonl', '.md', '.txt', '.har', '.xml', '.trace', '.network', '.stacks', '.log', '.yaml', '.yml', '']);

export interface ScrubStats { files: number; replacements: number }

function looksText(b: Buffer): boolean {
  const n = Math.min(b.length, 2048);
  for (let i = 0; i < n; i++) if (b[i] === 0) return false;
  return true;
}

export function scrubText(text: string, secrets: string[]): { text: string; n: number } {
  let n = 0;
  let out = text.replace(HEADER_PAIR, (_m, a: string, v: string, z: string) => (v === MASK ? `${a}${v}${z}` : (n++, `${a}${MASK}${z}`)));
  out = out.replace(STORAGE_COOKIE, (_m, a: string, body: string, z: string) => {
    const masked = body.replace(/("value"\s*:\s*")((?:[^"\\]|\\.)*)(")/g, (_x, p: string, v: string, s: string) => (v === MASK ? `${p}${v}${s}` : (n++, `${p}${MASK}${s}`)));
    return `${a}${masked}${z}`;
  });
  for (const s of secrets) {
    if (s.length < 4) continue;
    const parts = out.split(s);
    if (parts.length > 1) { n += parts.length - 1; out = parts.join(MASK); }
  }
  const before = out;
  out = redactTokens(out);
  if (out !== before) n++;
  return { text: out, n };
}

function scrubBuffer(name: string, data: Buffer, secrets: string[], stats: ScrubStats): Buffer {
  if (isZip(data)) {
    let changed = false;
    const entries = unzip(data).map((e) => {
      const next = scrubBuffer(e.name, e.data, secrets, stats);
      if (next !== e.data) changed = true;
      return { name: e.name, data: next };
    });
    return changed ? zip(entries) : data;
  }
  if (!TEXT_EXT.has(extname(name).toLowerCase()) && !looksText(data)) return data;
  if (!looksText(data)) return data;
  const { text, n } = scrubText(data.toString('utf8'), secrets);
  if (!n) return data;
  stats.replacements += n;
  return Buffer.from(text, 'utf8');
}

// The HTML report embeds its data as a base64 zip in index.html.
function scrubHtmlReport(html: string, secrets: string[], stats: ScrubStats): string {
  return html.replace(/(data:application\/zip;base64,)([A-Za-z0-9+/=]+)/g, (_m, prefix: string, b64: string) => {
    const buf = Buffer.from(b64, 'base64');
    const next = scrubBuffer('report.zip', buf, secrets, stats);
    return `${prefix}${(next === buf ? buf : next).toString('base64')}`;
  });
}

export function scrubDir(dir: string, secrets: string[]): ScrubStats {
  const stats: ScrubStats = { files: 0, replacements: 0 };
  const values = [...new Set(secrets.filter((s) => s && s.length >= 4))].sort((a, b) => b.length - a.length);
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      const before = stats.replacements;
      const data = readFileSync(p);
      let next: Buffer | string = data;
      if (e.name.endsWith('.html')) next = scrubHtmlReport(data.toString('utf8'), values, stats);
      else if (isZip(data) || TEXT_EXT.has(extname(e.name).toLowerCase())) next = scrubBuffer(e.name, data, values, stats);
      if (stats.replacements > before) { writeFileSync(p, next); stats.files++; }
    }
  };
  walk(dir);
  return stats;
}
