import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { type Case, casePath, loadCases, serializeCase, slug } from '../cases/schema.ts';
import { json, readJson, sha256, writeIfChanged } from '../core/fsutil.ts';
import type { PrimitiveResult } from '../core/result.ts';
import { buildDrafts, finalize } from './build.ts';
import { detect, type Mapping, mappingYaml, parseMapping } from './mapping.ts';
import { readFile } from './readers.ts';

export interface Selection {
  sections?: string[];
  priorities?: string[];
  ids?: string[];
  tags?: string[];
}

export interface ImportOptions {
  app: string;
  file: string;
  mapping?: string;
  suite?: string;
  apply: boolean;
  approveMapping?: boolean;
  select?: Selection;
}

export interface ImportReport {
  input: string;
  checksum: string;
  format: string;
  preset: string;
  confidence: string;
  mapping: string;
  mappingApproved: boolean;
  suite: string;
  counts: {
    rows: number;
    cases: number;
    selected: number;
    added: number;
    changed: number;
    unchanged: number;
    requalified: number;
    removed: number;
    duplicates: number;
    needsClarification: number;
    emptySteps: number;
    ambiguousSteps: number;
    emptyRows: number;
    orphanSteps: number;
    maskedValues: number;
  };
  columns: { total: number; mapped: string[]; unmapped: string[]; mappedPct: number; valuesPreservedPct: number };
  duplicates: { id: string; rows: number[] }[];
  clarification: { id: string; issues: string[] }[];
  staleTests: string[];
  changes: { added: string[]; changed: string[]; removed: string[] };
}

function findTests(testsDir: string, ids: Set<string>): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(ts|feature)$/.test(e.name)) {
        const head = readFileSync(p, 'utf8').slice(0, 300);
        const m = /qeh:generated case=(TC-[A-Z0-9-]+)/.exec(head);
        if (m && ids.has(m[1]!)) out.push(p);
      }
    }
  };
  walk(testsDir);
  return out.sort();
}

function selected(c: Case, s?: Selection): boolean {
  if (!s) return true;
  if (s.ids?.length && !s.ids.some((x) => x === c.id || x === c.source.ref)) return false;
  if (s.priorities?.length && !s.priorities.includes(c.priority)) return false;
  if (s.tags?.length && !s.tags.some((t) => c.tags.includes(t))) return false;
  if (s.sections?.length && !s.sections.some((p) => c.section.join(' > ').toLowerCase().startsWith(p.toLowerCase()))) return false;
  return true;
}

function reportMarkdown(r: ImportReport): string {
  const c = r.counts;
  const lines = [
    `# Import report: ${r.input}`,
    '',
    `Format ${r.format}, preset ${r.preset} (${r.confidence} confidence), mapping \`${r.mapping}\`, suite \`${r.suite}\`, checksum \`${r.checksum.slice(0, 12)}\`.`,
    '',
    '| Rows | Cases | Selected | Added | Changed | Unchanged | Removed | Duplicates | Needs clarification |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    `| ${c.rows} | ${c.cases} | ${c.selected} | ${c.added} | ${c.changed} | ${c.unchanged} | ${c.removed} | ${c.duplicates} | ${c.needsClarification} |`,
    '',
    `Columns: ${r.columns.mapped.length} of ${r.columns.total} mapped to canonical fields (${r.columns.mappedPct}%); values preserved ${r.columns.valuesPreservedPct}% (unmapped columns are kept under \`extra\`).`,
    '',
    `Unmapped columns: ${r.columns.unmapped.length ? r.columns.unmapped.map((x) => `\`${x}\``).join(', ') : 'none'}.`,
    '',
    `Steps without content: ${c.emptySteps}. Ambiguous steps: ${c.ambiguousSteps}. Empty rows: ${c.emptyRows}. Step rows without a case: ${c.orphanSteps}. Masked values: ${c.maskedValues}.`,
    '',
  ];
  if (r.duplicates.length) lines.push('## Duplicates (first occurrence kept)', '', ...r.duplicates.map((d) => `- ${d.id}: rows ${d.rows.join(', ')}`), '');
  if (r.clarification.length) lines.push('## Needs clarification', '', ...r.clarification.map((x) => `- ${x.id}: ${x.issues.join('; ')}`), '');
  if (r.staleTests.length) lines.push('## Tests linked to changed or removed cases (stale)', '', ...r.staleTests.map((t) => `- ${t}`), '');
  return lines.join('\n');
}

export async function importCases(root: string, opts: ImportOptions): Promise<PrimitiveResult<ImportReport>> {
  const appDir = join(root, 'apps', opts.app);
  if (!existsSync(join(appDir, 'app.config.ts'))) return { primitive: 'import', status: 'fail', errors: [`app "${opts.app}" not found`] };
  const inputsDir = join(appDir, 'inputs');
  const warnings: string[] = [];

  // Originals live untouched in inputs/ and are checksummed (FR-ORG-04).
  let input = resolve(root, opts.file);
  if (!existsSync(input)) input = resolve(inputsDir, opts.file);
  if (!existsSync(input)) return { primitive: 'import', status: 'fail', errors: [`input file not found: ${opts.file}`] };
  const relToInputs = relative(inputsDir, input);
  if (relToInputs.startsWith('..') || isAbsolute(relToInputs)) {
    const copy = join(inputsDir, basename(input));
    if (existsSync(copy) && sha256(readFileSync(copy, 'latin1')) !== sha256(readFileSync(input, 'latin1'))) {
      return { primitive: 'import', status: 'fail', errors: [`inputs/${basename(input)} already exists with different content; rename the file`] };
    }
    if (opts.apply) { mkdirSync(inputsDir, { recursive: true }); copyFileSync(input, copy); }
    warnings.push(`original copied to apps/${opts.app}/inputs/${basename(input)}`);
    input = opts.apply ? copy : input;
  }
  const inputRel = `inputs/${basename(input)}`;
  const checksum = sha256(readFileSync(input, 'latin1'));

  const read = readFile(input);
  warnings.push(...read.warnings);
  const mappingFile = opts.mapping ? resolve(appDir, opts.mapping) : join(inputsDir, `${basename(input, extname(input))}.mapping.yaml`);
  const detection = detect(read.format, read.sheets);
  let mapping: Mapping;
  if (existsSync(mappingFile)) mapping = parseMapping(readFileSync(mappingFile, 'utf8'), relative(root, mappingFile));
  else {
    mapping = detection.mapping;
    // The proposed mapping is the reviewable artifact behind the "approve mapping" gate.
    const build0 = buildDrafts(read.sheets, mapping, inputRel);
    writeIfChanged(mappingFile, mappingYaml(mapping, build0.unmapped));
    warnings.push(`proposed mapping written to ${relative(root, mappingFile)}; review it and set approved: true`);
  }
  if (opts.apply && !mapping.approved) {
    if (!opts.approveMapping) {
      return { primitive: 'import', status: 'fail', errors: [`mapping ${relative(root, mappingFile)} is not approved; review it and set "approved: true", or pass --approve-mapping`], warnings };
    }
    mapping.approved = true;
    const text = readFileSync(mappingFile, 'utf8').replace(/^approved: false$/m, 'approved: true');
    writeIfChanged(mappingFile, text);
  }

  const suite = slug(opts.suite ?? basename(input, extname(input)), 40);
  const built = buildDrafts(read.sheets, mapping, inputRel);
  const rows = read.sheets.reduce((n, s) => n + s.rows.length, 0);

  // Duplicates keep the first occurrence (FR-IMP-06).
  const seen = new Map<string, number[]>();
  const cases: Case[] = [];
  for (const d of built.drafts) {
    const c = finalize(d);
    const prior = seen.get(c.id);
    if (prior) { prior.push(d.row); continue; }
    seen.set(c.id, [d.row]);
    cases.push(c);
  }
  const duplicates = [...seen].filter(([, r]) => r.length > 1).map(([id, r]) => ({ id, rows: r }));
  const chosen = cases.filter((c) => selected(c, opts.select));

  // Diff-aware merge against the cases already in the workspace (FR-IMP-08).
  const casesRoot = join(appDir, 'cases');
  const existing = new Map(loadCases(casesRoot, suite).cases.map((f) => [f.case.id, f]));
  const writes: { path: string; text: string; remove?: string }[] = [];
  const changes = { added: [] as string[], changed: [] as string[], removed: [] as string[] };
  let unchanged = 0;
  const requalified: string[] = [];
  for (const c of chosen) {
    const prev = existing.get(c.id);
    const target = casePath(c, suite).replace(/\\/g, '/');
    if (!prev) {
      writes.push({ path: target, text: serializeCase(c) });
      changes.added.push(c.id);
      continue;
    }
    const p = prev.case;
    if (p.sourceHash === c.sourceHash && p.status !== 'removed') {
      // Same source content; only refresh the derived quality verdict when the rules now judge it differently.
      const sameIssues = JSON.stringify(p.issues ?? []) === JSON.stringify(c.issues ?? []);
      const derivedStatus = p.status === 'needs-clarification' || c.status === 'needs-clarification' ? c.status : p.status;
      if (sameIssues && derivedStatus === p.status) { unchanged++; continue; }
      const { issues: _old, ...rest } = p;
      writes.push({ path: prev.path, text: serializeCase({ ...rest, ...(c.issues ? { issues: c.issues } : {}), status: derivedStatus }) });
      requalified.push(c.id);
      continue;
    }
    const merged: Case = {
      ...c,
      scope: p.scope,
      tags: [...new Set([...p.tags, ...c.tags])].sort(),
      rules: p.rules,
      ...(p.data ? { data: p.data } : {}),
      ...(p.technique ? { technique: p.technique } : {}),
      ...(p.automation ? { automation: p.automation } : {}),
      // Changed content invalidates an earlier approval; manual-only stays a human decision.
      status: c.status === 'needs-clarification' ? 'needs-clarification' : p.status === 'manual-only' ? 'manual-only' : 'imported',
    };
    writes.push({ path: target, text: serializeCase(merged), remove: prev.path !== target ? prev.path : undefined });
    changes.changed.push(c.id);
  }
  if (!opts.select) {
    const ids = new Set(cases.map((c) => c.id));
    for (const [id, f] of existing) {
      if (ids.has(id) || f.case.source.file !== inputRel || f.case.status === 'removed') continue;
      writes.push({ path: f.path, text: serializeCase({ ...f.case, status: 'removed' }) });
      changes.removed.push(id);
    }
  }

  const testsDir = join(appDir, 'tests');
  const staleTests = findTests(testsDir, new Set([...changes.changed, ...changes.removed])).map((p) => relative(root, p).replace(/\\/g, '/'));
  const mappedCols = [...new Set(Object.values(mapping.map))].filter((c) => c && read.sheets.some((s) => s.columns.includes(c!) || mapping.format === 'xml' || mapping.format === 'json')) as string[];
  const totalCols = mappedCols.length + built.unmapped.length;
  const report: ImportReport = {
    input: inputRel,
    checksum,
    format: read.format,
    preset: mapping.preset,
    confidence: detection.confidence,
    mapping: relative(appDir, mappingFile).replace(/\\/g, '/'),
    mappingApproved: mapping.approved,
    suite,
    counts: {
      rows,
      cases: cases.length,
      selected: chosen.length,
      added: changes.added.length,
      changed: changes.changed.length,
      unchanged,
      requalified: requalified.length,
      removed: changes.removed.length,
      duplicates: duplicates.reduce((n, d) => n + d.rows.length - 1, 0),
      needsClarification: chosen.filter((c) => c.status === 'needs-clarification').length,
      emptySteps: chosen.filter((c) => c.issues?.some((i) => i.code === 'missing-steps')).length,
      ambiguousSteps: chosen.reduce((n, c) => n + (c.issues?.filter((i) => i.code === 'ambiguous-step').length ?? 0), 0),
      emptyRows: built.emptyRows,
      orphanSteps: built.orphanSteps,
      maskedValues: built.maskedValues,
    },
    columns: {
      total: totalCols,
      mapped: mappedCols.sort(),
      unmapped: built.unmapped,
      mappedPct: totalCols ? Math.round((mappedCols.length / totalCols) * 1000) / 10 : 100,
      valuesPreservedPct: 100,
    },
    duplicates,
    clarification: chosen.filter((c) => c.status === 'needs-clarification').map((c) => ({ id: c.id, issues: (c.issues ?? []).filter((i) => i.severity === 'blocking').map((i) => (i.step ? `step ${i.step}: ` : '') + i.message) })),
    staleTests,
    changes,
  };

  const artifacts: string[] = [];
  if (opts.apply) {
    for (const w of writes) {
      if (w.remove) rmSync(join(casesRoot, w.remove), { force: true });
      if (writeIfChanged(join(casesRoot, w.path), w.text)) artifacts.push(`apps/${opts.app}/cases/${w.path}`);
    }
    // Reports are rewritten only when something changed, so a no-op re-import leaves the tree untouched.
    const suiteDir = join(casesRoot, suite);
    const checksums = join(inputsDir, 'checksums.json');
    writeIfChanged(checksums, json({ ...(readJson<Record<string, string>>(checksums) ?? {}), [basename(input)]: checksum }));
    if (writes.length || !existsSync(join(suiteDir, 'import-report.json'))) {
      writeIfChanged(join(suiteDir, 'import-report.json'), json(report));
      writeIfChanged(join(suiteDir, 'import-report.md'), reportMarkdown(report));
      writeIfChanged(join(suiteDir, 'clarifications.md'), ['# Cases needing clarification', '', 'Fix these in the source tool and re-import, or edit the case file and set its status.', '', ...report.clarification.map((x) => `- [ ] ${x.id}: ${x.issues.join('; ')}`), ''].join('\n'));
      if (staleTests.length) writeIfChanged(join(suiteDir, 'stale-tests.json'), json(staleTests));
    }
    for (const d of new Set(writes.filter((w) => w.remove).map((w) => dirname(join(casesRoot, w.remove!))))) {
      try { if (!readdirSync(d).length) rmSync(d, { recursive: true }); } catch { /* ignore */ }
    }
  }

  const status = report.counts.needsClarification || duplicates.length || warnings.length ? 'warn' : 'ok';
  const k = report.counts;
  const checks = [
    { id: 'detected', status: 'ok' as const, message: `${report.format}, preset ${report.preset} (${report.confidence} confidence), suite ${suite}` },
    { id: 'rows', status: 'ok' as const, message: `${k.rows} rows -> ${k.cases} cases (${k.selected} selected); ${k.added} added, ${k.changed} changed, ${k.unchanged} unchanged, ${k.removed} removed, ${k.requalified} re-checked` },
    { id: 'columns', status: 'ok' as const, message: `${report.columns.mapped.length}/${report.columns.total} columns mapped (${report.columns.mappedPct}%); unmapped kept under extra: ${report.columns.unmapped.join(', ') || 'none'}` },
    { id: 'quality', status: (k.needsClarification ? 'warn' : 'ok') as 'warn' | 'ok', message: `${k.needsClarification} need clarification, ${k.duplicates} duplicates, ${k.emptySteps} without steps, ${k.ambiguousSteps} ambiguous steps, ${k.maskedValues} values masked` },
    ...(staleTests.length ? [{ id: 'stale-tests', status: 'warn' as const, message: `${staleTests.length} linked test file(s) are now stale` }] : []),
  ];
  return {
    primitive: opts.apply ? 'import' : 'import (dry run)',
    status,
    checks,
    data: report,
    warnings: opts.apply ? warnings : [...warnings, 'dry run: nothing written; pass --apply to write cases'],
    artifacts: artifacts.slice(0, 20).concat(artifacts.length > 20 ? [`… and ${artifacts.length - 20} more`] : []),
  };
}
