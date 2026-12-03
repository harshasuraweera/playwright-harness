import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { init } from '../src/commands/init.ts';

export function workspace(app = 'shop'): string {
  const dir = mkdtempSync(join(tmpdir(), 'qeh-ws-'));
  const r = init(dir, { app, url: 'https://staging.shop.example/', envName: 'staging', envClass: 'non-prod', style: 'playwright', playwrightVersion: '1.65.2', install: false, force: false });
  if (r.status === 'fail') throw new Error(r.errors?.join('; '));
  return dir;
}

// Minimal .xlsx writer (stored zip entries, inline strings), enough to exercise the reader.
export function xlsx(sheets: { name: string; rows: string[][] }[]): Buffer {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const col = (i: number) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
  const files: [string, string][] = [
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ['xl/workbook.xml', `<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0"?><Relationships>${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`],
    ...sheets.map((s, i) => [
      `xl/worksheets/sheet${i + 1}.xml`,
      `<?xml version="1.0"?><worksheet><sheetData>${s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => (v === '' ? '' : `<c r="${col(ci)}${ri + 1}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`)).join('')}</row>`).join('')}</sheetData></worksheet>`,
    ] as [string, string]),
  ];
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content, 'utf8');
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(data.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    central.push(cen, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

export const HEADER = ['ID', 'Title', 'Section', 'Section Hierarchy', 'Template', 'Type', 'Priority', 'References', 'Preconditions', 'Steps (Step)', 'Steps (Expected Result)', 'Created By', 'Automation Type'];
const PRIOS = ['Critical', 'High', 'Medium', 'Low'];

// A TestRail-style export with separated steps, one row per step.
export function testRailRows(n: number): string[][] {
  const rows: string[][] = [HEADER];
  for (let i = 1; i <= n; i++) {
    const area = ['Checkout', 'Cart', 'Account', 'Search'][i % 4]!;
    rows.push([`C${1000 + i}`, `Case ${i} for ${area}`, area, `Shop > ${area}`, 'Test Case (Steps)', 'Functional', PRIOS[i % 4]!, `SHOP-${i}`, 'User is signed in', `Open the ${area} page number ${i}`, `The ${area} page shows item ${i}`, 'Jane Tester', i % 2 ? 'Automated' : 'Manual']);
    rows.push(['', '', '', '', '', '', '', '', '', `Submit form ${i}`, `Confirmation ${i} is displayed`, '', '']);
  }
  return rows;
}

export function toCsv(rows: string[][]): string {
  return '﻿' + rows.map((r) => r.map((v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(',')).join('\r\n') + '\r\n';
}

export function testRailXml(n: number): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const areas = ['Checkout', 'Cart', 'Account', 'Search'];
  const sections = areas.map((area, a) => {
    const cases: string[] = [];
    for (let i = 1; i <= n; i++) {
      if (i % 4 !== a) continue;
      cases.push(`<case><id>C${1000 + i}</id><title>${esc(`Case ${i} for ${area}`)}</title><template>Test Case (Steps)</template><type>Functional</type><priority>${PRIOS[i % 4]}</priority><references>SHOP-${i}</references>
        <custom><automation_type><id>1</id><value>${i % 2 ? 'Automated' : 'Manual'}</value></automation_type><preconds>User is signed in</preconds>
        <steps_separated><step><index>1</index><content>Open the ${area} page number ${i}</content><expected>The ${area} page shows item ${i}</expected></step>
        <step><index>2</index><content>Submit form ${i}</content><expected>Confirmation ${i} is displayed</expected></step></steps_separated></custom></case>`);
    }
    return `<section><name>${area}</name><cases>${cases.join('')}</cases></section>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?><suite><id>S1</id><name>Shop</name><sections><section><name>Shop</name><sections>${sections.join('')}</sections></section></sections></suite>`;
}
