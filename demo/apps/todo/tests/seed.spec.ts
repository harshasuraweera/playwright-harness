// qeh:generated case=SEED rules=none
// Seed test: proves the workspace, browser and target are wired up. Playwright's agents use it as their starting context.
import { expect, test } from '@playwright/test';

test('seed: application is reachable', { tag: '@smoke' }, async ({ page, baseURL }) => {
  const response = await page.goto(baseURL!);
  expect(response?.status(), 'base URL should not return an error status').toBeLessThan(400);
  await expect(page).toHaveTitle(/\S/);
});
