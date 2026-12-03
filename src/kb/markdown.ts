// Turns Playwright's multi-language docs into JavaScript/TypeScript-only Markdown and search chunks.

const OTHER_LANG_FILE = /-(python|java|csharp)\.md$/;
const KEEP_FENCE = /^(js|ts|javascript|typescript|tsx|jsx|bash|sh|shell|json|yaml|yml|html|css|txt|text|ini|dockerfile|xml|toml|diff)?$/i;
const JS_LANGS = /\b(js|javascript)\b/;

export function isJsDoc(path: string): boolean {
  return !OTHER_LANG_FILE.test(path);
}

function fileLangs(md: string): string | undefined {
  const fm = /^---\n([\s\S]*?)\n---/.exec(md);
  const m = fm && /^langs?:\s*(.+)$/m.exec(fm[1]!);
  return m?.[1];
}

// Drops whole files, heading sections ("* langs: python") and code fences that are not for JavaScript.
export function filterForJs(md: string): string | null {
  const text = md.replace(/\r\n/g, '\n');
  const langs = fileLangs(text);
  if (langs && !JS_LANGS.test(langs)) return null;

  const out: string[] = [];
  const lines = text.split('\n');
  let skipLevel = 0; // heading level of a section being dropped
  let inFence = false;
  let dropFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = /^\s*(```+)\s*([^\s`]*)/.exec(line);
    if (fence && !inFence) {
      inFence = true;
      dropFence = !KEEP_FENCE.test(fence[2] ?? '');
      if (!skipLevel && !dropFence) out.push(line);
      continue;
    }
    if (inFence) {
      if (/^\s*```+\s*$/.test(line)) {
        inFence = false;
        if (!skipLevel && !dropFence) out.push(line);
      } else if (!skipLevel && !dropFence) out.push(line);
      continue;
    }
    const heading = /^(#{1,6})\s/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      if (skipLevel && level <= skipLevel) skipLevel = 0;
      if (!skipLevel) {
        const marker = lines.slice(i + 1, i + 4).find((l) => /^\* langs:/.test(l));
        if (marker && !JS_LANGS.test(marker)) {
          skipLevel = level;
          continue;
        }
      }
    }
    if (!skipLevel) out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// API docs share parameter text through %%-id-%% placeholders defined as "## id" sections in api/params.md.
export function parseParams(md: string): Map<string, string> {
  const params = new Map<string, string>();
  for (const part of md.split(/^## /m).slice(1)) {
    const nl = part.indexOf('\n');
    params.set(part.slice(0, nl).trim(), part.slice(nl + 1).replace(/^\* since: .+$/m, '').trim());
  }
  return params;
}

export function expandParams(md: string, params: Map<string, string>): string {
  return md
    .split('\n')
    .map((line) => {
      const m = /%%-([\w-]+)-%%/.exec(line);
      if (!m) return line;
      const body = params.get(m[1]!) ?? '';
      return /^#{1,6}\s/.test(line) ? `${line.replace(/\s*=\s*%%-[\w-]+-%%/, '')}\n${body}` : line.replace(m[0], body);
    })
    .join('\n');
}

export interface Chunk {
  id: string;
  file: string;
  heading: string;
  text: string;
  url: string;
  kind: string;
  trust: number;
}

export function docTitle(md: string, fallback: string): string {
  const fm = /^---\n([\s\S]*?)\n---/.exec(md);
  const t = fm && /^title:\s*"?(.+?)"?$/m.exec(fm[1]!);
  return t?.[1] ?? /^#\s+(.+)$/m.exec(md)?.[1] ?? fallback;
}

// Split at ## and ### headings; each chunk keeps its heading path for context.
export function chunk(md: string, file: string, url: string, kind: string, trust: number): Chunk[] {
  const title = docTitle(md, file);
  const body = md.replace(/^---\n[\s\S]*?\n---\n/, '').replace(/^import .+$/gm, '');
  const chunks: Chunk[] = [];
  let h2 = '';
  let heading = title;
  let buf: string[] = [];
  let inFence = false;
  const flush = () => {
    const text = buf.join('\n').trim();
    if (text) chunks.push({ id: `${file}#${chunks.length}`, file, heading, text, url, kind, trust });
    buf = [];
  };
  for (const line of body.split('\n')) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const m = !inFence && /^(#{2,3})\s+(.+)$/.exec(line);
    if (m) {
      flush();
      if (m[1] === '##') { h2 = m[2]!; heading = `${title} > ${h2}`; } else heading = `${title} > ${h2 ? h2 + ' > ' : ''}${m[2]}`;
    }
    buf.push(line);
  }
  flush();
  return chunks;
}
