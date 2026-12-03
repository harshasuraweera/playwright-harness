import { spawnSync } from 'node:child_process';

// Finds a way to run a containerised tool: Docker (Docker Desktop, Rancher with dockerd), or nerdctl
// (Rancher with containerd). Each runtime is asked for its engine, so a client without a daemon does not count.

export type Runtime = 'docker' | 'nerdctl';

let cached: Runtime | null | undefined;

export function containerRuntime(): Runtime | null {
  if (cached !== undefined) return cached;
  for (const rt of ['docker', 'nerdctl'] as const) {
    const r = spawnSync(rt, ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', timeout: 20_000 });
    if (r.status === 0 && r.stdout.trim()) return (cached = rt);
  }
  return (cached = null);
}

export function hasBinary(cmd: string): boolean {
  return spawnSync(cmd, ['version'], { encoding: 'utf8', timeout: 10_000 }).status === 0;
}

// A target on the developer's machine is reached from the container as host.docker.internal. Desktop runtimes
// (Docker Desktop, Rancher Desktop on Windows and macOS) resolve that name to the host themselves, and mapping it
// to "host-gateway" there points at the VM bridge instead; native Linux Docker needs the mapping.
export function containerUrl(url: string, platform: NodeJS.Platform = process.platform): { url: string; args: string[] } {
  const u = new URL(url);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) return { url: u.href, args: [] };
  u.hostname = 'host.docker.internal';
  return { url: u.href, args: platform === 'linux' ? ['--add-host=host.docker.internal:host-gateway'] : [] };
}
