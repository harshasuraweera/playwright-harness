// Step library for the TodoMVC reference app. One definition serves Playwright specs and Gherkin features.
import { expect } from '@playwright/test';
import { defineStep } from '@harshasuraweera/playwright-harness/steps';

const input = 'What needs to be done?';

export const appIsOpen = defineStep('The todo app is open', async ({ page, baseURL }) => {
  await page.goto(baseURL!);
  await expect(page.getByPlaceholder(input)).toBeVisible();
});

export const addTodo = defineStep<[string]>('Add the todo {string}', async ({ page }, text) => {
  await page.getByPlaceholder(input).fill(text);
  await page.getByPlaceholder(input).press('Enter');
});

export const listShows = defineStep<[string]>('The list shows {string}', async ({ page }, text) => {
  await expect(page.getByTestId('todo-title').filter({ hasText: text })).toBeVisible();
});

export const listShowsOnly = defineStep<[string]>('The list shows only {string}', async ({ page }, text) => {
  await expect(page.getByTestId('todo-title')).toHaveText([text]);
});

export const listIsEmpty = defineStep('The list is empty', async ({ page }) => {
  await expect(page.getByTestId('todo-item')).toHaveCount(0);
});

export const counterShows = defineStep<[string]>('The counter shows {string}', async ({ page }, text) => {
  await expect(page.getByTestId('todo-count')).toHaveText(text);
});

export const markCompleted = defineStep<[string]>('Mark {string} as completed', async ({ page }, text) => {
  await page.getByTestId('todo-item').filter({ hasText: text }).getByRole('checkbox').check();
});

export const shownCompleted = defineStep<[string]>('{string} is shown as completed', async ({ page }, text) => {
  await expect(page.getByTestId('todo-item').filter({ hasText: text })).toHaveClass(/completed/);
});

export const chooseFilter = defineStep<[string]>('Choose the filter {string}', async ({ page }, name) => {
  await page.getByRole('link', { name, exact: true }).click();
});

export const clearCompleted = defineStep('Clear the completed todos', async ({ page }) => {
  await page.getByRole('button', { name: 'Clear completed' }).click();
});

export const renameTodo = defineStep<[string, string]>('Rename {string} to {string}', async ({ page }, from, to) => {
  await page.getByTestId('todo-item').filter({ hasText: from }).dblclick();
  const edit = page.getByTestId('todo-item').getByRole('textbox', { name: 'Edit' });
  await edit.fill(to);
  await edit.press('Enter');
});

export const deleteTodo = defineStep<[string]>('Delete {string}', async ({ page }, text) => {
  const item = page.getByTestId('todo-item').filter({ hasText: text });
  await item.hover();
  await item.getByRole('button', { name: 'Delete' }).click();
});
