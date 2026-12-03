// qeh:generated case=TC-104 rules=none source=testrail:C104 hash=4f08c0af1366bdd4
// Rendered from apps/todo/cases/testrail-todomvc/todos/filters/TC-104-clear-completed-todos.case.yaml. Edit the case or the step library, not this file. Hand-edited tests must carry the manual-edit tag.
import { test } from '@playwright/test';
import { addTodo, appIsOpen, clearCompleted, listIsEmpty, markCompleted } from '../../../../steps/todo.steps.ts';

test.describe("Todos > Filters", () => {
  test("TC-104 Clear completed todos", { tag: ["@TC-104","@priority-low"], annotation: [{"type":"case","description":"TC-104"},{"type":"source","description":"testrail:C104"}] }, async ({ baseURL, page }) => {
    await test.step("Given The todo app is open", async () => {
      await appIsOpen.fn({ baseURL, page });
    });
    await test.step("When Add the todo \"Old task\"", async () => {
      await addTodo.fn({ page }, "Old task");
    });
    await test.step("When Mark \"Old task\" as completed", async () => {
      await markCompleted.fn({ page }, "Old task");
    });
    await test.step("When Clear the completed todos", async () => {
      await clearCompleted.fn({ page });
    });
    await test.step("Then The list is empty", async () => {
      await listIsEmpty.fn({ page });
    });
  });
});
