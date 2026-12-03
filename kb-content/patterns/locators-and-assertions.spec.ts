// pattern: locators-and-assertions
// title: Role, label and test-id locators with web-first assertions
// topics: locators, getByRole, getByLabel, getByTestId, filter, expect, toBeVisible, toHaveText, toHaveCount
import { expect, test } from '@playwright/test';

test('locate by role, label and test id; assert with web-first assertions', async ({ page }) => {
  await page.setContent(`
    <h1>Checkout</h1>
    <label for="email">Email</label><input id="email" type="text">
    <button>Pay now</button>
    <ul><li>Apple <button>Remove</button></li><li>Pear <button>Remove</button></li></ul>
    <p data-testid="total">Total: 3.50</p>
  `);

  await expect(page.getByRole('heading', { name: 'Checkout' })).toBeVisible();
  await page.getByLabel('Email').fill('synthetic-buyer');
  await expect(page.getByLabel('Email')).toHaveValue('synthetic-buyer');
  await expect(page.getByRole('button', { name: 'Pay now' })).toBeEnabled();
  await expect(page.getByTestId('total')).toHaveText('Total: 3.50');

  // Narrow a list with filter() instead of positional selectors.
  const items = page.getByRole('listitem');
  await expect(items).toHaveCount(2);
  await items.filter({ hasText: 'Pear' }).getByRole('button', { name: 'Remove' }).click();
});
