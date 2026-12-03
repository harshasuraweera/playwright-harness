// pattern: fixtures
// title: Custom fixtures with setup and teardown through test.extend
// topics: fixtures, test.extend, teardown, use, page object fixture, test data cleanup
import { test as base, expect, type Page } from '@playwright/test';

type Item = { id: string; name: string };

class Store {
  readonly items = new Map<string, Item>();
  create(name: string): Item {
    const item = { id: `qeh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, name };
    this.items.set(item.id, item);
    return item;
  }
  remove(id: string): void {
    this.items.delete(id);
  }
}

const test = base.extend<{ store: Store; item: Item; listPage: Page }>({
  store: async ({}, use) => {
    await use(new Store());
  },
  // Each test gets uniquely named data, removed in teardown after use() returns.
  item: async ({ store }, use) => {
    const item = store.create('synthetic item');
    await use(item);
    store.remove(item.id);
  },
  listPage: async ({ page, item }, use) => {
    await page.setContent(`<ul><li>${item.name}</li></ul>`);
    await use(page);
  },
});

test('fixture provides data and a prepared page', async ({ listPage, item, store }) => {
  await expect(listPage.getByRole('listitem')).toHaveText(item.name);
  expect(store.items.has(item.id)).toBe(true);
});
