import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type * as TS from 'typescript';
import { loadTypeScript } from '../kb/api-surface.ts';
import { kbStatus } from '../kb/status.ts';
import { type Check, type PrimitiveResult, worst } from '../core/result.ts';

// Compile gate (FR-KB-05, gates G1 and G9): type-check against the installed Playwright declarations,
// so invented or removed APIs fail before any test runs, and flag calls to deprecated APIs.

export interface GateIssue {
  file: string;
  line: number;
  col: number;
  kind: 'type-error' | 'deprecated';
  code?: number;
  message: string;
}

export interface CompileOptions {
  app?: string;
  files?: string[]; // limit reporting to these files (absolute or workspace-relative)
  extraRoots?: string[]; // files outside tsconfig "include" to check as well
}

function deprecatedUsages(ts: typeof TS, checker: TS.TypeChecker, sf: TS.SourceFile): { node: TS.Node; message: string }[] {
  const found: { node: TS.Node; message: string }[] = [];
  const tagOf = (decl: TS.Node | undefined) => {
    const tag = decl && ts.getJSDocDeprecatedTag(decl);
    return tag ? (ts.getTextOfJSDocComment(tag.comment) ?? '').replace(/\s+/g, ' ').trim() || 'deprecated' : undefined;
  };
  const visit = (node: TS.Node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const sig = checker.getResolvedSignature(node);
      const msg = tagOf(sig?.declaration);
      if (msg) found.push({ node: ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression, message: msg });
    } else if (ts.isPropertyAccessExpression(node) && !(ts.isCallExpression(node.parent) && node.parent.expression === node)) {
      const decls = checker.getSymbolAtLocation(node.name)?.declarations ?? [];
      const msgs = decls.map(tagOf);
      if (decls.length && msgs.every(Boolean)) found.push({ node: node.name, message: msgs[0]! });
    } else if (ts.isPropertyAssignment(node) && ts.isObjectLiteralExpression(node.parent)) {
      // Deprecated options in object literals, e.g. a context option passed to defineConfig.
      const contextual = checker.getContextualType(node.parent);
      // Optional option parameters are contextually typed as `T | undefined`; strip the undefined first.
      const prop = contextual && ts.isIdentifier(node.name) ? checker.getPropertyOfType(checker.getNonNullableType(contextual), node.name.text) : undefined;
      const decls = prop?.declarations ?? [];
      const msgs = decls.map(tagOf);
      if (decls.length && msgs.every(Boolean)) found.push({ node: node.name, message: msgs[0]! });
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

export function compileIssues(root: string, opts: CompileOptions = {}): GateIssue[] {
  const ts = loadTypeScript(root);
  const configPath = join(root, 'tsconfig.json');
  if (!existsSync(configPath)) throw new Error('tsconfig.json is missing from the workspace');
  const read = ts.readConfigFile(configPath, ts.sys.readFile);
  if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, root);
  const program = ts.createProgram([...parsed.fileNames, ...(opts.extraRoots ?? [])], { ...parsed.options, noEmit: true });
  const checker = program.getTypeChecker();

  const norm = (f: string) => resolve(root, f).toLowerCase();
  const only = opts.files?.map(norm);
  const appPrefix = opts.app ? norm(join('apps', opts.app)) : undefined;
  const inScope = (file: string) => {
    const n = norm(file);
    if (/[\\/]node_modules[\\/]/.test(n) || !n.startsWith(norm(root))) return false;
    if (only) return only.includes(n);
    return !appPrefix || n.startsWith(appPrefix);
  };

  const issues: GateIssue[] = [];
  const at = (sf: TS.SourceFile, pos: number) => sf.getLineAndCharacterOfPosition(pos);
  for (const d of ts.getPreEmitDiagnostics(program)) {
    if (d.category !== ts.DiagnosticCategory.Error) continue;
    if (!d.file) {
      issues.push({ file: 'tsconfig.json', line: 0, col: 0, kind: 'type-error', code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, ' ') });
      continue;
    }
    if (!inScope(d.file.fileName)) continue;
    const p = at(d.file, d.start ?? 0);
    issues.push({ file: relative(root, d.file.fileName).replace(/\\/g, '/'), line: p.line + 1, col: p.character + 1, kind: 'type-error', code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, ' ') });
  }
  for (const sf of program.getSourceFiles()) {
    if (sf.isDeclarationFile || !inScope(sf.fileName)) continue;
    for (const u of deprecatedUsages(ts, checker, sf)) {
      const p = at(sf, u.node.getStart(sf));
      issues.push({ file: relative(root, sf.fileName).replace(/\\/g, '/'), line: p.line + 1, col: p.character + 1, kind: 'deprecated', message: `${u.node.getText(sf)} is deprecated: ${u.message}` });
    }
  }
  return issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

export async function compileGate(root: string, opts: CompileOptions = {}): Promise<PrimitiveResult<{ issues: GateIssue[] }>> {
  const issues = compileIssues(root, opts);
  const checks: Check[] = issues.map((i) => ({
    id: i.kind === 'type-error' ? `G1:TS${i.code}` : 'G9:deprecated',
    status: 'fail',
    message: `${i.file}:${i.line}:${i.col} ${i.message}`,
    hint: i.kind === 'deprecated' ? 'Look up the replacement with "qeh kb search"' : undefined,
  }));
  if (issues.length === 0) checks.push({ id: 'G1', status: 'ok', message: 'type-check passed against the installed Playwright declarations' });

  const kb = kbStatus(root);
  checks.push({ id: 'G9:kb-version', status: kb.status === 'fail' ? 'fail' : kb.status, message: kb.message });
  return { primitive: 'gate compile', status: worst(checks.map((c) => c.status)), data: { issues }, checks };
}
