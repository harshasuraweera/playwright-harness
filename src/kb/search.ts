import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Chunk } from './markdown.ts';
import { currentVersion, kbDir } from './status.ts';

// Local BM25 retrieval over the version-matched KB (FR-KB-04). No network, no model.

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'is', 'it', 'for', 'on', 'with', 'by', 'be', 'as', 'this', 'that', 'how', 'do', 'i', 'can', 'use']);

export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const word of text.match(/[A-Za-z_$][A-Za-z0-9_$]*|\d+/g) ?? []) {
    const lower = word.toLowerCase();
    if (!STOP.has(lower)) out.push(lower);
    const parts = word.split(/(?<=[a-z0-9])(?=[A-Z])|_/).filter(Boolean);
    if (parts.length > 1) for (const p of parts) if (!STOP.has(p.toLowerCase())) out.push(p.toLowerCase());
  }
  return out;
}

export interface Hit {
  score: number;
  heading: string;
  file: string;
  url: string;
  kind: string;
  trust: number;
  snippet: string;
}

const cache = new Map<string, { chunks: Chunk[]; docs: Map<string, number>[]; heads: Set<string>[]; df: Map<string, number>; avg: number }>();

function load(file: string) {
  let idx = cache.get(file);
  if (idx) return idx;
  const chunks: Chunk[] = JSON.parse(readFileSync(file, 'utf8'));
  const df = new Map<string, number>();
  let total = 0;
  const docs = chunks.map((c) => {
    const tf = new Map<string, number>();
    const toks = tokenize(c.text);
    total += toks.length;
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    return tf;
  });
  const heads = chunks.map((c) => new Set(tokenize(c.heading)));
  idx = { chunks, docs, heads, df, avg: total / Math.max(1, chunks.length) };
  cache.set(file, idx);
  return idx;
}

function snippet(text: string, terms: string[], size = 700): string {
  const lower = text.toLowerCase();
  const pos = terms.map((t) => lower.indexOf(t)).filter((p) => p >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, pos - 150);
  return (start > 0 ? '…' : '') + text.slice(start, start + size).trim() + (start + size < text.length ? '…' : '');
}

export function search(root: string, query: string, opts: { limit?: number; version?: string; kind?: string } = {}): { version: string; hits: Hit[] } {
  const version = opts.version ?? currentVersion(root);
  if (!version) throw new Error('no knowledge base built; run "qeh kb refresh"');
  const file = join(kbDir(root, version), 'chunks.json');
  if (!existsSync(file)) throw new Error(`knowledge base for ${version} has no chunks.json; run "qeh kb refresh"`);
  const { chunks, docs, heads, df, avg } = load(file);
  const terms = [...new Set(tokenize(query))];
  const n = chunks.length;
  const k1 = 1.2;
  const b = 0.5; // weaker length normalisation so tiny reference stubs do not outrank guides
  const scored: { i: number; score: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (opts.kind && chunks[i]!.kind !== opts.kind) continue;
    const tf = docs[i]!;
    let len = 0;
    for (const v of tf.values()) len += v;
    let score = 0;
    for (const t of terms) {
      const f = tf.get(t) ?? 0;
      const inHead = heads[i]!.has(t);
      if (!f && !inHead) continue;
      const idf = Math.log(1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
      score += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * len) / avg))) + (inHead ? idf * 1.5 : 0);
    }
    if (score > 0) scored.push({ i, score: score * (1 + (6 - chunks[i]!.trust) * 0.03) });
  }
  scored.sort((x, y) => y.score - x.score);
  const hits = scored.slice(0, opts.limit ?? 5).map(({ i, score }) => {
    const c = chunks[i]!;
    return { score: Math.round(score * 100) / 100, heading: c.heading, file: c.file, url: c.url, kind: c.kind, trust: c.trust, snippet: snippet(c.text, terms) };
  });
  return { version, hits };
}
