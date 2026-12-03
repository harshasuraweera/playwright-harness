// pattern: clock
// title: Control time with page.clock for time-dependent behaviour
// topics: clock, time, setFixedTime, install, fastForward, date, deterministic
import { expect, test } from '@playwright/test';

const html = `<p id="d"></p><script>document.querySelector('#d').textContent = new Date().toISOString().slice(0, 10);</script>`;

test('fixed time makes date output deterministic', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-01-15T10:00:00Z'));
  await page.route('https://clock.qeh.test/', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('https://clock.qeh.test/');
  await expect(page.locator('#d')).toHaveText('2026-01-15');
});

test('install the clock and fast-forward timers', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-01-15T10:00:00Z') });
  await page.route('https://clock.qeh.test/', (route) =>
    route.fulfill({ contentType: 'text/html', body: `<p id="s">active</p><script>setTimeout(() => document.querySelector('#s').textContent = 'Session expired', 15 * 60 * 1000);</script>` }),
  );
  await page.goto('https://clock.qeh.test/');
  await page.clock.fastForward('15:00');
  await expect(page.getByText('Session expired')).toBeVisible();
});
