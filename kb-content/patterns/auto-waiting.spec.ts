// pattern: auto-waiting
// title: Wait for state with assertions, never with fixed sleeps
// topics: auto-waiting, waitForTimeout, flaky, expect, toBeVisible, toBeHidden, toPass
import { expect, test } from '@playwright/test';

test('asynchronous UI is awaited through web-first assertions', async ({ page }) => {
  await page.setContent(`
    <button onclick="setTimeout(() => { document.querySelector('#msg').hidden = false; this.disabled = true; }, 300)">Save</button>
    <p id="msg" hidden>Saved</p>
  `);
  await page.getByRole('button', { name: 'Save' }).click();
  // The assertion retries until it passes or times out; no page.waitForTimeout().
  await expect(page.getByText('Saved')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
});

test('poll a non-UI condition with expect.poll', async ({ page }) => {
  await page.setContent(`<script>window.ready = false; setTimeout(() => window.ready = true, 200);</script>`);
  await expect.poll(() => page.evaluate(() => (window as unknown as { ready: boolean }).ready)).toBe(true);
});
