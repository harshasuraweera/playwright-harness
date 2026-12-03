import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type * as TS from 'typescript';

// The installed type declarations are the ground truth for what compiles (FR-KB-01, source 1).

// The workspace's TypeScript is preferred (it matches what the compile gate checks); the harness's own copy is
// a fallback for tools that only parse source, such as the step-library reader in the harness tests.
export function loadTypeScript(root: string): typeof TS {
  try {
    return createRequire(join(root, 'package.json'))('typescript');
  } catch {
    try {
      return createRequire(import.meta.url)('typescript');
    } catch {
      throw new Error('typescript is not installed in the workspace; run "npm install"');
    }
  }
}

export function packageDir(root: string, name: string): string {
  const req = createRequire(join(root, 'package.json'));
  try {
    return dirname(req.resolve(`${name}/package.json`));
  } catch {
    const fallback = join(root, 'node_modules', name);
    if (existsSync(fallback)) return fallback;
    throw new Error(`${name} is not installed in the workspace`);
  }
}

export interface Member {
  kind: 'method' | 'property';
  overloads: number;
  deprecated?: string; // set when every overload is deprecated
  deprecatedOverloads?: number;
}

export interface ApiSurface {
  playwright: string;
  files: string[];
  types: Record<string, Record<string, Member>>;
  deprecatedOptions: Record<string, string>;
}

export function typeDeclarationFiles(root: string): string[] {
  return [
    join(packageDir(root, 'playwright-core'), 'types', 'types.d.ts'),
    join(packageDir(root, 'playwright'), 'types', 'test.d.ts'),
  ].filter((f) => existsSync(f));
}

export function extractSurface(root: string, version: string): ApiSurface {
  const ts = loadTypeScript(root);
  const files = typeDeclarationFiles(root);
  const types: ApiSurface['types'] = {};
  const options: Record<string, string> = {};

  const deprecation = (node: TS.Node): string | undefined => {
    const tag = ts.getJSDocDeprecatedTag(node);
    if (!tag) return undefined;
    return (ts.getTextOfJSDocComment(tag.comment) ?? 'deprecated').replace(/\s+/g, ' ').trim() || 'deprecated';
  };

  const addMembers = (typeName: string, members: TS.NodeArray<TS.TypeElement | TS.ClassElement>) => {
    const bucket = (types[typeName] ??= {});
    const counts: Record<string, { total: number; dep: number; msg?: string; kind: Member['kind'] }> = {};
    for (const m of members) {
      if (!m.name || !(ts.isIdentifier(m.name) || ts.isStringLiteral(m.name))) continue;
      const name = m.name.text;
      const kind = ts.isMethodSignature(m) || ts.isMethodDeclaration(m) ? 'method' : 'property';
      const c = (counts[name] ??= { total: 0, dep: 0, kind });
      c.total++;
      const msg = deprecation(m);
      if (msg) { c.dep++; c.msg ??= msg; }
      // Deprecated options inside inline option objects, e.g. Page.click({ noWaitAfter }).
      if (ts.isMethodSignature(m) || ts.isMethodDeclaration(m)) {
        for (const p of m.parameters) {
          if (!p.type || !ts.isTypeLiteralNode(p.type)) continue;
          for (const o of p.type.members) {
            const om = o.name && ts.isIdentifier(o.name) ? deprecation(o) : undefined;
            if (om) options[`${typeName}.${name}(${(p.name as TS.Identifier).text}.${(o.name as TS.Identifier).text})`] = om;
          }
        }
      }
    }
    for (const [name, c] of Object.entries(counts)) {
      const prev = bucket[name];
      const overloads = (prev?.overloads ?? 0) + c.total;
      const dep = (prev?.deprecatedOverloads ?? 0) + c.dep;
      bucket[name] = {
        kind: c.kind,
        overloads,
        ...(dep && dep === overloads ? { deprecated: c.msg ?? prev?.deprecated } : {}),
        ...(dep && dep < overloads ? { deprecatedOverloads: dep } : {}),
      };
    }
  };

  const visit = (node: TS.Node) => {
    if (ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) {
      if (node.name) addMembers(node.name.text, node.members);
    } else if (ts.isTypeAliasDeclaration(node) && ts.isTypeLiteralNode(node.type)) {
      addMembers(node.name.text, node.type.members);
    } else if (ts.isModuleDeclaration(node) || ts.isModuleBlock(node) || ts.isSourceFile(node)) {
      ts.forEachChild(node, visit);
    }
  };
  for (const file of files) {
    const sf = ts.createSourceFile(file, ts.sys.readFile(file) ?? '', ts.ScriptTarget.Latest, true);
    visit(sf);
  }
  const sorted = Object.fromEntries(Object.keys(types).sort().map((k) => [k, Object.fromEntries(Object.entries(types[k]!).sort(([a], [b]) => a.localeCompare(b)))]));
  const deprecatedOptions = Object.fromEntries(Object.entries(options).sort(([a], [b]) => a.localeCompare(b)));
  return { playwright: version, files: files.map((f) => f.slice(root.length + 1).replace(/\\/g, '/')), types: sorted, deprecatedOptions };
}

export interface Deprecation {
  symbol: string;
  status: 'deprecated' | 'removed' | 'partially-deprecated';
  message: string;
  since?: string;
}

export function deprecationsFrom(surface: ApiSurface, previous?: ApiSurface): Deprecation[] {
  const out: Deprecation[] = [];
  for (const [type, members] of Object.entries(surface.types)) {
    for (const [name, m] of Object.entries(members)) {
      if (m.deprecated) out.push({ symbol: `${type}.${name}`, status: 'deprecated', message: m.deprecated });
      else if (m.deprecatedOverloads) out.push({ symbol: `${type}.${name}`, status: 'partially-deprecated', message: `${m.deprecatedOverloads} of ${m.overloads} overloads are deprecated` });
    }
  }
  for (const [symbol, message] of Object.entries(surface.deprecatedOptions ?? {})) out.push({ symbol, status: 'deprecated', message });
  if (previous) {
    for (const [type, members] of Object.entries(previous.types)) {
      if (!surface.types[type]) continue; // whole-type renames are reported by the compile gate
      for (const name of Object.keys(members)) {
        if (!surface.types[type]![name]) {
          out.push({ symbol: `${type}.${name}`, status: 'removed', message: `present in ${previous.playwright}, absent in ${surface.playwright}`, since: surface.playwright });
        }
      }
    }
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export function surfaceDiff(prev: ApiSurface, cur: ApiSurface): { added: string[]; removed: string[] } {
  const flat = (s: ApiSurface) => new Set(Object.entries(s.types).flatMap(([t, ms]) => Object.keys(ms).map((m) => `${t}.${m}`)));
  const a = flat(prev);
  const b = flat(cur);
  return { added: [...b].filter((x) => !a.has(x)).sort(), removed: [...a].filter((x) => !b.has(x)).sort() };
}
