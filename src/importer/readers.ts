import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { XMLParser } from 'fast-xml-parser';

// Readers turn an export file into sheets of rows (FR-IMP-01). Rows from CSV and XLSX are flat
// (column -> text); rows from XML and JSON keep their nesting and are addressed by dotted paths.

export type Row = Record<string, unknown>;
export interface Sheet {
  name: string;
  columns: string[];
  rows: Row[];
}
export type Format = 'csv' | 'xlsx' | 'xml' | 'json';
export interface ReadResult {
  format: Format;
  sheets: Sheet[];
  warnings: string[];
}

const stripBom = (s: string) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);

// ---- CSV (RFC 4180: quotes, doubled quotes, newlines inside quotes) ----

export function parseCsv(text: string): string[][] {
  const src = stripBom(text);
  const firstLine = src.slice(0, src.search(/\r?\n|$/));
  const delim = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

function table(name: string, grid: string[][]): Sheet {
  const [header = [], ...body] = grid;
  const columns = header.map((h, i) => h.trim() || `Column ${i + 1}`);
  const rows = body.map((r) => Object.fromEntries(columns.map((c, i) => [c, (r[i] ?? '').replace(/\r\n/g, '\n')])));
  return { name, columns, rows };
}

// ---- XLSX (zip of SpreadsheetML parts) ----

function unzip(buf: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip archive (is this really an .xlsx file?)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map<string, Buffer>();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('corrupt zip central directory');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    const dataStart = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(dataStart, dataStart + size);
    files.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', parseTagValue: false, trimValues: false, isArray: (n) => ['row', 'c', 'si', 'r', 'sheet', 'Relationship'].includes(n) });

function text(node: unknown): string {
  if (node == null) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(text).join('');
  const o = node as Record<string, unknown>;
  if ('#text' in o) return String(o['#text']);
  if ('t' in o) return text(o.t);
  if ('r' in o) return text(o.r);
  return '';
}

function colIndex(ref: string): number {
  let n = 0;
  for (const ch of /^[A-Z]+/.exec(ref)![0]) n = n * 26 + ch.charCodeAt(0) - 64;
  return n - 1;
}

export function readXlsx(buf: Buffer): Sheet[] {
  const files = unzip(buf);
  const part = (name: string) => files.get(name)?.toString('utf8');
  const shared = (xml.parse(part('xl/sharedStrings.xml') ?? '<sst/>').sst?.si ?? []).map(text);
  const wb = xml.parse(part('xl/workbook.xml') ?? '');
  const rels: { '@Id': string; '@Target': string }[] = xml.parse(part('xl/_rels/workbook.xml.rels') ?? '').Relationships?.Relationship ?? [];
  const sheets: Sheet[] = [];
  for (const s of wb.workbook?.sheets?.sheet ?? []) {
    const rel = rels.find((r) => r['@Id'] === s['@r:id']);
    const target = rel ? rel['@Target'].replace(/^\/?xl\//, '').replace(/^\//, '') : undefined;
    const body = target && part(`xl/${target}`);
    if (!body) continue;
    const grid: string[][] = [];
    for (const row of xml.parse(body).worksheet?.sheetData?.row ?? []) {
      const cells: string[] = [];
      for (const c of row.c ?? []) {
        const i = colIndex(c['@r']);
        const t = c['@t'];
        let v = t === 's' ? shared[Number(text(c.v))] ?? '' : t === 'inlineStr' ? text(c.is) : t === 'b' ? (text(c.v) === '1' ? 'TRUE' : 'FALSE') : text(c.v);
        v = v.replace(/_x000D_/g, '');
        cells[i] = v;
      }
      grid.push(Array.from(cells, (x) => x ?? ''));
    }
    while (grid.length && grid[0]!.every((x) => !x)) grid.shift();
    if (grid.length) sheets.push(table(String(s['@name']), grid));
  }
  return sheets;
}

// ---- XML (TestRail suite export: suite > sections > section > cases > case, sections nest) ----

const trXml = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true, isArray: (n) => ['section', 'case', 'step'].includes(n) });

export function readTestRailXml(textIn: string): { sheet: Sheet; warnings: string[] } {
  const doc = trXml.parse(stripBom(textIn));
  const suite = doc.suite;
  if (!suite) throw new Error('unsupported XML layout: expected a TestRail <suite> export');
  const rows: Row[] = [];
  const warnings: string[] = [];
  const walk = (sections: unknown, path: string[]) => {
    for (const sec of ((sections as { section?: Row[] })?.section ?? []) as Row[]) {
      const here = [...path, String(sec.name ?? '')];
      for (const c of ((sec.cases as { case?: Row[] })?.case ?? []) as Row[]) {
        if (c.attachments) warnings.push(`attachments ignored for case ${c.id ?? '?'}`);
        const { attachments: _a, ...rest } = c;
        rows.push({ ...rest, _section: here, _suite: suite.name ?? '' });
      }
      walk(sec.sections, here);
    }
  };
  walk(suite.sections, []);
  return { sheet: { name: String(suite.name ?? 'suite'), columns: leafPaths(rows), rows }, warnings };
}

// Leaf paths of nested rows; arrays (such as separated steps) count as one leaf.
export function leafPaths(rows: Row[]): string[] {
  const set = new Set<string>();
  const visit = (v: unknown, prefix: string) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) visit(x, prefix ? `${prefix}.${k}` : k);
    else if (prefix) set.add(prefix);
  };
  for (const r of rows.slice(0, 2000)) visit(r, '');
  return [...set].sort();
}

export function getPath(row: Row, path: string): unknown {
  if (path in row) return row[path];
  return path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Row)[k] : undefined), row);
}

export function readFile(file: string): ReadResult {
  const ext = extname(file).toLowerCase();
  const buf = readFileSync(file);
  if (ext === '.xlsx' || buf.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) {
    return { format: 'xlsx', sheets: readXlsx(buf), warnings: [] };
  }
  const content = stripBom(buf.toString('utf8'));
  if (ext === '.xml' || content.trimStart().startsWith('<')) {
    const { sheet, warnings } = readTestRailXml(content);
    return { format: 'xml', sheets: [sheet], warnings };
  }
  if (ext === '.json' || /^[[{]/.test(content.trimStart())) {
    const data = JSON.parse(content);
    const rows: Row[] = Array.isArray(data) ? data : Array.isArray(data.cases) ? data.cases : [];
    if (!rows.length) throw new Error('JSON must be an array of cases or { "cases": [...] }');
    return { format: 'json', sheets: [{ name: 'cases', columns: leafPaths(rows), rows }], warnings: [] };
  }
  return { format: 'csv', sheets: [table('csv', parseCsv(content))], warnings: [] };
}
