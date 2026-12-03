import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { init, scaffoldApp } from '../src/commands/init.ts';
import { listApps, loadAppConfig } from '../src/config/load.ts';

function fresh() {
  const dir = mkdtempSync(join(tmpdir(), 'qeh-init-'));
  const result = init(dir, {
    app: 'shop', url: 'https://staging.shop.example/', envName: 'staging', envClass: 'non-prod',
    style: 'playwright', playwrightVersion: '1.65.2', install: false, force: false,
  });
  return { dir, result };
}

test('init scaffolds the documented layout with a valid config', async () => {
  const { dir, result } = fresh();
  assert.notEqual(result.status, 'fail', JSON.stringify(result.errors));
  for (const p of ['CLAUDE.md', 'qe.config.ts', '.mcp.json', '.claude/settings.json', '.gitignore', '.env.example',
    'apps/shop/app.config.ts', 'apps/shop/playwright.config.ts', 'apps/shop/tests/seed.spec.ts', 'apps/shop/cases', 'apps/shop/auth']) {
    assert.ok(existsSync(join(dir, p)), p);
  }
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  assert.equal(pkg.devDependencies['@playwright/test'], '1.65.2');
  const cfg = await loadAppConfig(dir, 'shop');
  assert.equal(cfg.environments.staging!.class, 'non-prod');
  assert.equal(cfg.environments.staging!.mutable, false);
  assert.ok(!readFileSync(join(dir, 'CLAUDE.md'), 'utf8').includes('{{'));
});

test('init refuses a non-empty folder and an existing workspace', () => {
  const { dir } = fresh();
  const again = init(dir, { app: 'x', url: 'https://x.example', envName: 's', envClass: 'local', style: 'playwright', playwrightVersion: '1.65.2', install: false, force: false });
  assert.equal(again.status, 'fail');
});

test('apps are isolated: adding one leaves the other untouched (AC-12)', async () => {
  const { dir } = fresh();
  const before = readFileSync(join(dir, 'apps/shop/app.config.ts'), 'utf8');
  scaffoldApp(dir, { app: 'admin', url: 'http://localhost:3000', envName: 'local', envClass: 'local', style: 'gherkin', force: false });
  assert.deepEqual(listApps(dir), ['admin', 'shop']);
  assert.equal(readFileSync(join(dir, 'apps/shop/app.config.ts'), 'utf8'), before);
  assert.ok(existsSync(join(dir, 'apps/admin/tests/features')));
  assert.equal((await loadAppConfig(dir, 'admin')).environments.local!.mutable, true);
  assert.throws(() => scaffoldApp(dir, { app: 'admin', url: 'http://x', envName: 'l', envClass: 'local', style: 'playwright', force: false }), /already exists/);
});
