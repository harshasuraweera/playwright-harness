import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HARNESS_ROOT } from '../commands/init.ts';

// Minimal logic-less templates: {{name}}, {{#each list}}…{{/each}}, {{#if name}}…{{else}}…{{/if}}.
// A line holding only a block tag is removed with its newline, so templates read like the output.

type Node = { t: 'text'; v: string } | { t: 'var'; v: string } | { t: 'each' | 'if'; v: string; body: Node[]; alt: Node[] };

function parse(src: string): Node[] {
  const cleaned = src.replace(/\r\n/g, '\n').replace(/^[ \t]*(\{\{(?:[#/][^}]*|else)\}\})[ \t]*\n/gm, '$1');
  const root: Node[] = [];
  const stack: { node: Node & { body: Node[]; alt: Node[] }; inAlt: boolean }[] = [];
  const target = () => (stack.length ? (stack.at(-1)!.inAlt ? stack.at(-1)!.node.alt : stack.at(-1)!.node.body) : root);
  const re = /\{\{([#/]?)(?:(each|if|else)\b)?\s*([\w.]*)\s*\}\}/g;
  let last = 0;
  for (let m = re.exec(cleaned); m; m = re.exec(cleaned)) {
    if (m.index > last) target().push({ t: 'text', v: cleaned.slice(last, m.index) });
    last = re.lastIndex;
    const [, sigil, kw, name] = m;
    if (sigil === '#') {
      const node = { t: kw as 'each' | 'if', v: name!, body: [], alt: [] };
      target().push(node);
      stack.push({ node, inAlt: false });
    } else if (sigil === '/') {
      if (stack.pop()?.node.t !== kw) throw new Error(`template: unexpected {{/${kw}}}`);
    } else if (kw === 'else') {
      if (!stack.length) throw new Error('template: {{else}} outside a block');
      stack.at(-1)!.inAlt = true;
    } else target().push({ t: 'var', v: name! });
  }
  if (stack.length) throw new Error(`template: unclosed {{#${stack.at(-1)!.node.t}}}`);
  if (last < cleaned.length) root.push({ t: 'text', v: cleaned.slice(last) });
  return root;
}

function lookup(scopes: unknown[], name: string): unknown {
  for (let i = scopes.length - 1; i >= 0; i--) {
    const s = scopes[i];
    if (name === 'this') return s;
    if (s && typeof s === 'object' && name.split('.')[0]! in (s as object)) {
      return name.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], s);
    }
  }
  return undefined;
}

function exec(nodes: Node[], scopes: unknown[]): string {
  let out = '';
  for (const n of nodes) {
    if (n.t === 'text') out += n.v;
    else if (n.t === 'var') {
      const v = lookup(scopes, n.v);
      if (v === undefined) throw new Error(`template: unknown variable "${n.v}"`);
      out += String(v);
    } else if (n.t === 'if') {
      const v = lookup(scopes, n.v);
      out += exec(Array.isArray(v) ? (v.length ? n.body : n.alt) : v ? n.body : n.alt, scopes);
    } else {
      for (const item of (lookup(scopes, n.v) as unknown[]) ?? []) out += exec(n.body, [...scopes, item]);
    }
  }
  return out;
}

export function renderTemplate(src: string, view: object): string {
  return exec(parse(src), [view]);
}

// Workspace templates/<style>/<name> override the harness defaults without forking (FR-TD-05).
export function loadTemplate(root: string, style: string, name: string): { source: string; overridden: boolean } {
  const local = join(root, 'templates', style, name);
  if (existsSync(local)) return { source: readFileSync(local, 'utf8'), overridden: true };
  return { source: readFileSync(join(HARNESS_ROOT, 'templates', style, name), 'utf8'), overridden: false };
}
