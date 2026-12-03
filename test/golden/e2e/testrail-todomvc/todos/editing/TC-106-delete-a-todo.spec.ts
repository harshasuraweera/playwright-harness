// qeh:generated case=TC-106 rules=none source=testrail:C106 hash=bbfa4941e7f90738
// Rendered from apps/todo/cases/testrail-todomvc/todos/editing/TC-106-delete-a-todo.case.yaml. Edit the case or the step library, not this file. Hand-edited tests must carry the manual-edit tag.
import { test } from '@playwright/test';
import { addTodo, appIsOpen, deleteTodo, listIsEmpty } from '../../../../steps/todo.steps.ts';

test.describe("Todos > Editing", () => {
  test("TC-106 Delete a todo", { tag: ["@TC-106","@priority-medium"], annotation: [{"type":"case","description":"TC-106"},{"type":"source","description":"testrail:C106"}] }, async ({ baseURL, page }) => {
    await test.step("Given The todo app is open", async () => {
      await appIsOpen.fn({ baseURL, page });
    });
    await test.step("When Add the todo \"Throw away\"", async () => {
      await addTodo.fn({ page }, "Throw away");
    });
    await test.step("When Delete \"Throw away\"", async () => {
      await deleteTodo.fn({ page }, "Throw away");
    });
    await test.step("Then The list is empty", async () => {
      await listIsEmpty.fn({ page });
    });
  });
});
