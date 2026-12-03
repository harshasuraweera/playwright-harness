// qeh:generated case=TC-102 rules=none source=testrail:C102 hash=1a708db30b2eab45
// Rendered from apps/todo/cases/testrail-todomvc/todos/basics/TC-102-complete-a-todo.case.yaml. Edit the case or the step library, not this file. Hand-edited tests must carry the manual-edit tag.
import { test } from '@playwright/test';
import { addTodo, appIsOpen, listShows, markCompleted, shownCompleted } from '../../../../steps/todo.steps.ts';

test.describe("Todos > Basics", () => {
  test("TC-102 Complete a todo", { tag: ["@TC-102","@priority-critical"], annotation: [{"type":"case","description":"TC-102"},{"type":"source","description":"testrail:C102"}] }, async ({ baseURL, page }) => {
    await test.step("Given The todo app is open", async () => {
      await appIsOpen.fn({ baseURL, page });
    });
    await test.step("When Add the todo \"Pay rent\"", async () => {
      await addTodo.fn({ page }, "Pay rent");
    });
    await test.step("Then The list shows \"Pay rent\"", async () => {
      await listShows.fn({ page }, "Pay rent");
    });
    await test.step("When Mark \"Pay rent\" as completed", async () => {
      await markCompleted.fn({ page }, "Pay rent");
    });
    await test.step("Then \"Pay rent\" is shown as completed", async () => {
      await shownCompleted.fn({ page }, "Pay rent");
    });
  });
});
