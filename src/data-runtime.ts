// Runtime entry "@harshasuraweera/playwright-harness/data" (FR-DATA-03): run-unique names for created data and cleanup on teardown.
// Names start with "qeh-<run id>-w<worker>-" so the sweeper can find leftovers and tell their age.

export const DATA_PREFIX = 'qeh-';

let counter = 0;

/** A unique, sweepable name such as "qeh-20261203T064149Z-e812-w0-order-3". */
export function uniqueName(base: string, worker: number | { workerIndex: number } = 0): string {
  const run = process.env.QEH_RUN_ID ?? `local${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`;
  const w = typeof worker === 'number' ? worker : worker.workerIndex;
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
  return `${DATA_PREFIX}${run}-w${w}-${slug}-${++counter}`;
}

/** Collects cleanup actions and runs them newest first; failures never fail the test but are reported. */
export class DataTracker {
  private readonly actions: { label: string; fn: () => Promise<unknown> }[] = [];
  readonly failures: string[] = [];

  track(label: string, fn: () => Promise<unknown>): void {
    this.actions.push({ label, fn });
  }

  async cleanupAll(): Promise<void> {
    for (const a of this.actions.reverse()) {
      try { await a.fn(); } catch (e) { this.failures.push(`${a.label}: ${(e as Error).message}`); }
    }
    this.actions.length = 0;
  }
}

/** Fixture definition for test.extend: `export const test = base.extend<{ qehData: DataTracker }>(dataFixtures)`. */
export const dataFixtures = {
  qehData: async ({}, use: (t: DataTracker) => Promise<void>) => {
    const tracker = new DataTracker();
    await use(tracker);
    await tracker.cleanupAll();
    if (tracker.failures.length) console.warn(`qeh: cleanup left data behind (the sweeper will remove it): ${tracker.failures.join('; ')}`);
  },
};
