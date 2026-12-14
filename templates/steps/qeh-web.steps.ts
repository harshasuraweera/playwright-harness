// qeh:managed generic web steps. Installed by "qeh plan --draft-cases" for cases drafted from business rules.
// Reuse these wordings in cases; add app-specific steps in your own *.steps.ts files.
import { existsSync, readFileSync } from 'node:fs';
import { expect, type Locator, type Page } from '@playwright/test';
import { defineStep } from '@harshasuraweera/playwright-harness/steps';

const lastStatus = new WeakMap<Page, number>();

// Fields are found by label prefix: a <select> inside its <label> carries the selected option in its accessible name.
function field(page: Page, label: string): Locator {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return page.getByLabel(new RegExp(`^${escaped}(\\s|$)`));
}

export const signedInAs = defineStep<[string]>('I am signed in as {string}', async ({ context }, role) => {
  // Sessions per role are created by "qeh run" (and "qeh discover") in auth/<role>.json.
  const file = `auth/${role}.json`;
  if (!existsSync(file)) throw new Error(`no session for role "${role}" (${file}); run "qeh run" with credentials in .env`);
  await context.addCookies(JSON.parse(readFileSync(file, 'utf8')).cookies);
});

export const openPage = defineStep<[string]>('I open the {string} page', async ({ page }, path) => {
  const res = await page.goto(path);
  lastStatus.set(page, res?.status() ?? 0);
});

export const pageShowsHeading = defineStep<[string]>('The page shows the heading {string}', async ({ page }, name) => {
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
});

export const askedToSignIn = defineStep('I am asked to sign in', async ({ page }) => {
  await expect(page.locator('input[type="password"]')).toBeVisible();
});

export const accessDenied = defineStep('Access is denied', async ({ page }) => {
  expect([401, 403], 'response status of the page').toContain(lastStatus.get(page));
});

export const enterValue = defineStep<[string, string]>('I enter {string} in the {string} field', async ({ page }, value, label) => {
  await field(page, label).fill(value);
});

export const clearField = defineStep<[string]>('I clear the {string} field', async ({ page }, label) => {
  await field(page, label).fill('');
});

export const fieldRejected = defineStep<[string]>('The {string} field is rejected', async ({ page }, label) => {
  const input = field(page, label);
  await expect.poll(() => input.evaluate((el) => (el as HTMLInputElement).checkValidity())).toBe(false);
});

export const fieldAccepted = defineStep<[string]>('The {string} field is accepted', async ({ page }, label) => {
  const input = field(page, label);
  await expect.poll(() => input.evaluate((el) => (el as HTMLInputElement).checkValidity())).toBe(true);
});

export const fieldMaxLength = defineStep<[string, number]>('The {string} field holds at most {int} characters', async ({ page }, label, max) => {
  const input = field(page, label);
  await expect.poll(async () => (await input.inputValue()).length).toBeLessThanOrEqual(max);
});

export const fieldOptions = defineStep<[string, string]>('The {string} field offers {string}', async ({ page }, label, options) => {
  await expect(field(page, label).locator('option')).toHaveText(options.split(', '));
});
