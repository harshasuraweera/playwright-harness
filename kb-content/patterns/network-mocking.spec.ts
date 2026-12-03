// pattern: network-mocking
// title: Mock pages and API responses with page.route and route.fulfill
// topics: network, mocking, route, fulfill, API mock, third-party, waitForResponse
import { expect, test } from '@playwright/test';

test('serve a page and mock its API call', async ({ page }) => {
  await page.route('https://app.qeh.test/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<ul id="list"></ul><script>
        fetch('/api/items').then(r => r.json()).then(items => {
          document.querySelector('#list').innerHTML = items.map(i => '<li>' + i.name + '</li>').join('');
        });
      </script>`,
    }),
  );
  await page.route('**/api/items', (route) => route.fulfill({ json: [{ name: 'Mocked one' }, { name: 'Mocked two' }] }));

  const response = page.waitForResponse('**/api/items');
  await page.goto('https://app.qeh.test/');
  expect((await response).status()).toBe(200);
  await expect(page.getByRole('listitem')).toHaveText(['Mocked one', 'Mocked two']);
});

test('simulate a server error to cover the error state', async ({ page }) => {
  await page.route('https://app.qeh.test/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<p id="s">loading</p><script>
        fetch('/api/items').then(r => { document.querySelector('#s').textContent = r.ok ? 'ok' : 'Something went wrong'; });
      </script>`,
    }),
  );
  await page.route('**/api/items', (route) => route.fulfill({ status: 500, body: 'boom' }));
  await page.goto('https://app.qeh.test/');
  await expect(page.getByText('Something went wrong')).toBeVisible();
});
