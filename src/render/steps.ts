import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { CucumberExpression, ParameterTypeRegistry } from '@cucumber/cucumber-expressions';
import type * as TS from 'typescript';
import { loadTypeScript } from '../kb/api-surface.ts';

// Reads the step library statically (no execution) and binds canonical step text to definitions with
// the same Cucumber Expressions library playwright-bdd uses, so both styles bind identically.

export interface StepDef {
  name: string; // exported constant
  file: string; // workspace-relative, posix
  pattern: string;
  fixtures: string[];
  line: number;
  asserts: boolean; // body calls expect(...), used by gate G2
  expression: CucumberExpression;
}

// True when a function body contains an expect(...) call (expect.poll, expect.soft and chains included).
export function hasExpect(ts: typeof TS, node: TS.Node): boolean {
  let found = false;
  const visit = (n: TS.Node) => {
    if (found) return;
    if (ts.isCallExpression(n)) {
      let e: TS.Expression = n.expression;
      while (ts.isPropertyAccessExpression(e)) e = e.expression;
      if (ts.isIdentifier(e) && e.text === 'expect') { found = true; return; }
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

export interface Binding {
  def: StepDef;
  args: unknown[];
}

export function stepFiles(stepsDir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) walk(join(d, e.name));
      else if (e.name.endsWith('.steps.ts')) out.push(join(d, e.name));
    }
  };
  walk(stepsDir);
  return out.sort();
}

export function readStepLibrary(root: string, stepsDir: string): { defs: StepDef[]; errors: string[] } {
  const ts = loadTypeScript(root);
  const registry = new ParameterTypeRegistry();
  const defs: StepDef[] = [];
  const errors: string[] = [];
  for (const file of stepFiles(stepsDir)) {
    const rel = relative(root, file).replace(/\\/g, '/');
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt) || !stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      for (const decl of stmt.declarationList.declarations) {
        const init = decl.initializer;
        if (!init || !ts.isCallExpression(init) || !ts.isIdentifier(init.expression) || init.expression.text !== 'defineStep') continue;
        const line = sf.getLineAndCharacterOfPosition(decl.getStart(sf)).line + 1;
        const where = `${rel}:${line}`;
        const [pat, fn] = init.arguments;
        if (!pat || !(ts.isStringLiteral(pat) || ts.isNoSubstitutionTemplateLiteral(pat))) { errors.push(`${where}: the pattern must be a string literal`); continue; }
        if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) { errors.push(`${where}: the step body must be an inline function`); continue; }
        const first = fn.parameters[0];
        let fixtures: string[] = [];
        if (first) {
          if (!ts.isObjectBindingPattern(first.name)) { errors.push(`${where}: destructure the fixtures in the first parameter, e.g. async ({ page }) => …`); continue; }
          fixtures = first.name.elements.map((e) => ((e.propertyName ?? e.name) as TS.Identifier).text).sort();
        }
        try {
          defs.push({ name: (decl.name as TS.Identifier).text, file: rel, pattern: pat.text, fixtures, line, asserts: hasExpect(ts, fn.body), expression: new CucumberExpression(pat.text, registry) });
        } catch (e) {
          errors.push(`${where}: ${(e as Error).message.split('\n')[0]}`);
        }
      }
    }
  }
  const seen = new Map<string, StepDef>();
  for (const d of defs) {
    const prev = seen.get(d.pattern);
    if (prev) errors.push(`${d.file}:${d.line}: pattern "${d.pattern}" is already defined at ${prev.file}:${prev.line}`);
    else seen.set(d.pattern, d);
  }
  return { defs, errors };
}

export function bind(text: string, defs: StepDef[]): { binding?: Binding; ambiguous?: StepDef[] } {
  const hits: Binding[] = [];
  for (const def of defs) {
    const m = def.expression.match(text);
    if (m) hits.push({ def, args: m.map((a) => a.getValue(null)) });
  }
  if (hits.length > 1) return { ambiguous: hits.map((h) => h.def) };
  return { binding: hits[0] };
}

// Canonical step text as both styles see it: one line, no leading Gherkin keyword, no trailing period.
export function normalizeStepText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().replace(/^(given|when|then|and|but)\s+/i, '').replace(/\.$/, '').trim();
}
