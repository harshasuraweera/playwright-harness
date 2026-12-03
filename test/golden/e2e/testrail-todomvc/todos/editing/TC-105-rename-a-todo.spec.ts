// qeh:generated case=TC-105 rules=none source=testrail:C105 hash=c05dc04bfd41f4af
// Rendered from apps/todo/cases/testrail-todomvc/todos/editing/TC-105-rename-a-todo.case.yaml. Edit the case or the step library, not this file. Hand-edited tests must carry the manual-edit tag.
import { test } from '@playwright/test';
import { addTodo, appIsOpen, listShows, renameTodo } from '../../../../steps/todo.steps.ts';

test.describe("Todos > Editing", () => {
  test("TC-105 Rename a todo", { tag: ["@TC-105","@priority-medium"], annotation: [{"type":"case","description":"TC-105"},{"type":"source","description":"testrail:C105"}] }, async ({ baseURL, page }) => {
    await test.step("Given The todo app is open", async () => {
      await appIsOpen.fn({ baseURL, page });
    });
    await test.step("When Add the todo \"Buy mlik\"", async () => {
      await addTodo.fn({ page }, "Buy mlik");
    });
    await test.step("When Rename \"Buy mlik\" to \"Buy milk\"", async () => {
      await renameTodo.fn({ page }, "Buy mlik", "Buy milk");
    });
    await test.step("Then The list shows \"Buy milk\"", async () => {
      await listShows.fn({ page }, "Buy milk");
    });
  });
});
