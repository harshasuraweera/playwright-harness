// pattern: steps-and-tags
// title: Tags, annotations and test.step for traceability
// topics: tags, annotations, test.step, traceability, grep, case ID, describe
import { expect, test } from '@playwright/test';

// Tags drive selection (qeh run --profile smoke greps for @smoke); annotations carry case and rule IDs.
test.describe('cart', { tag: '@regression' }, () => {
  test(
    'TC-1042 quantity boundary is enforced',
    { tag: ['@smoke', '@TC-1042'], annotation: [{ type: 'case', description: 'TC-1042' }, { type: 'rule', description: 'BR-0042' }] },
    async ({ page }) => {
      await page.setContent(`<label>Quantity <input type="number" min="1" max="99" value="1"></label>`);
      const qty = page.getByLabel('Quantity');
      await test.step('accepts the upper bound', async () => {
        await qty.fill('99');
        expect(await qty.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(true);
      });
      await test.step('rejects one above the upper bound', async () => {
        await qty.fill('100');
        expect(await qty.evaluate((el: HTMLInputElement) => el.checkValidity())).toBe(false);
      });
    },
  );
});
