// Official sources for the knowledge base, in trust order (FR-KB-01). Requests are rate-limited
// and carry no credentials (FR-KB-14); GITHUB_TOKEN is used only to lift the anonymous API limit.

export const PW_REPO = 'microsoft/playwright';
export const TRUST = { types: 1, docs: 2, 'release-notes': 3, site: 4, companion: 5, community: 6, pattern: 2 } as const;
export type SourceKind = keyof typeof TRUST;

const MIN_INTERVAL_MS = 200; // at most 5 requests per second
let last = 0;

async function throttle(): Promise<void> {
  const wait = last + MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
}

export async function fetchText(url: string, timeoutMs = 30_000): Promise<string> {
  await throttle();
  const headers: Record<string, string> = { 'user-agent': 'qeh-kb' };
  if (url.startsWith('https://api.github.com/') && process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${url} returned ${res.status}`);
  return res.text();
}

export interface TreeEntry {
  path: string;
  sha: string;
  size: number;
}

export async function docsTree(tag: string): Promise<TreeEntry[]> {
  const body = JSON.parse(await fetchText(`https://api.github.com/repos/${PW_REPO}/git/trees/${tag}?recursive=1`));
  if (body.truncated) throw new Error(`git tree for ${tag} is truncated`);
  return (body.tree as (TreeEntry & { type: string })[])
    .filter((e) => e.type === 'blob' && e.path.startsWith('docs/src/') && e.path.endsWith('.md'))
    .map(({ path, sha, size }) => ({ path, sha, size }));
}

export const rawUrl = (tag: string, path: string) => `https://raw.githubusercontent.com/${PW_REPO}/${tag}/${path}`;
export const blobUrl = (tag: string, path: string) => `https://github.com/${PW_REPO}/blob/${tag}/${path}`;

// Probe for an llms.txt style index; recorded, never depended on.
export async function probeLlmsTxt(): Promise<string | null> {
  for (const url of ['https://playwright.dev/llms.txt', 'https://playwright.dev/llms-full.txt']) {
    try {
      await throttle();
      const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
      if (res.ok) return url;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}
