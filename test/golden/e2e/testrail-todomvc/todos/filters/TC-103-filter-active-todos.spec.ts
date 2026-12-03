// qeh:generated case=TC-103 rules=none source=testrail:C103 hash=7be90cdfa563fa17
// Rendered from apps/todo/cases/testrail-todomvc/todos/filters/TC-103-filter-active-todos.case.yaml. Edit the case or the step library, not this file. Hand-edited tests must carry the manual-edit tag.
import { test } from '@playwright/test';
import { addTodo, appIsOpen, chooseFilter, listShowsOnly, markCompleted } from '../../../../steps/todo.steps.ts';

test.describe("Todos > Filters", () => {
  test("TC-103 Filter active todos", { tag: ["@TC-103","@priority-medium"], annotation: [{"type":"case","description":"TC-103"},{"type":"source","description":"testrail:C103"}] }, async ({ baseURL, page }) => {
    await test.step("Given The todo app is open", async () => {
      await appIsOpen.fn({ baseURL, page });
    });
    await test.step("When Add the todo \"Buy milk\"", async () => {
      await addTodo.fn({ page }, "Buy milk");
    });
    await test.step("When Add the todo \"Walk the dog\"", async () => {
      await addTodo.fn({ page }, "Walk the dog");
    });
    await test.step("When Mark \"Buy milk\" as completed", async () => {
      await markCompleted.fn({ page }, "Buy milk");
    });
    await test.step("When Choose the filter \"Active\"", async () => {
      await chooseFilter.fn({ page }, "Active");
    });
    await test.step("Then The list shows only \"Walk the dog\"", async () => {
      await listShowsOnly.fn({ page }, "Walk the dog");
    });
  });
});
