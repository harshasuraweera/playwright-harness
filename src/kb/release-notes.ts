// Parses release-notes-js.md into new, deprecated and breaking items per version (FR-KB-03).

export interface ReleaseNote {
  version: string; // "1.65"
  new: string[];
  deprecated: string[];
  breaking: string[];
  announcements: string[];
}

function items(block: string): string[] {
  const out: string[] = [];
  let cur: string[] = [];
  let inFence = false;
  for (const line of block.split('\n')) {
    if (/^\s*```/.test(line)) { inFence = !inFence; cur.push(line); continue; }
    if (!inFence && /^[-*] /.test(line)) {
      if (cur.length) out.push(cur.join('\n').trim());
      cur = [line.replace(/^[-*] /, '')];
    } else if (cur.length) cur.push(line);
  }
  if (cur.length) out.push(cur.join('\n').trim());
  return out.filter(Boolean);
}

export function parseReleaseNotes(md: string): ReleaseNote[] {
  const notes: ReleaseNote[] = [];
  const parts = md.replace(/\r\n/g, '\n').split(/^## Version /m).slice(1);
  for (const part of parts) {
    const version = part.slice(0, part.indexOf('\n')).trim();
    const note: ReleaseNote = { version, new: [], deprecated: [], breaking: [], announcements: [] };
    for (const section of part.split(/^### /m).slice(1)) {
      const heading = section.slice(0, section.indexOf('\n')).replace(/^[^A-Za-z0-9]+/, '').trim();
      const title = heading.toLowerCase();
      const list = items(section.slice(section.indexOf('\n') + 1));
      if (title.includes('breaking')) note.breaking.push(...list);
      else if (title.includes('deprecat')) note.deprecated.push(...list);
      else if (title.includes('announcement')) note.announcements.push(...list);
      else if (title.includes('browser versions')) continue;
      else {
        note.new.push(...list.filter((i) => !/deprecat/i.test(i)));
        note.deprecated.push(...list.filter((i) => /deprecat/i.test(i)));
        if (list.length === 0) note.new.push(heading); // feature sections written as prose
      }
    }
    notes.push(note);
  }
  return notes;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

export const minor = (v: string) => v.split('.').slice(0, 2).join('.');

export function firstSentence(text: string): string {
  const line = text.split('\n')[0]!.replace(/\[`(?:method|option|property|event): ([^`]+)`\]/g, '`$1`').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  const m = /^(.+?[.!?])(\s|$)/.exec(line);
  return (m ? m[1]! : line).trim();
}
