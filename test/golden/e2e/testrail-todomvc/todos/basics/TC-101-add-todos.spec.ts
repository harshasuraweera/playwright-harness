// qeh:generated case=TC-101 rules=none source=testrail:C101 hash=a465182491cf87bd
// Rendered from apps/todo/cases/testrail-todomvc/todos/basics/TC-101-add-todos.case.yaml. Edit the case or the step library, not this file. Hand-edited tests must carry the manual-edit tag.
import { test } from '@playwright/test';
import { addTodo, appIsOpen, counterShows, listShows } from '../../../../steps/todo.steps.ts';

test.describe("Todos > Basics", () => {
  test("TC-101 Add todos", { tag: ["@TC-101","@priority-high"], annotation: [{"type":"case","description":"TC-101"},{"type":"source","description":"testrail:C101"}] }, async ({ baseURL, page }) => {
    await test.step("Given The todo app is open", async () => {
      await appIsOpen.fn({ baseURL, page });
    });
    await test.step("When Add the todo \"Buy milk\"", async () => {
      await addTodo.fn({ page }, "Buy milk");
    });
    await test.step("Then The list shows \"Buy milk\"", async () => {
      await listShows.fn({ page }, "Buy milk");
    });
    await test.step("When Add the todo \"Walk the dog\"", async () => {
      await addTodo.fn({ page }, "Walk the dog");
    });
    await test.step("Then The counter shows \"2 items left\"", async () => {
      await counterShows.fn({ page }, "2 items left");
    });
  });
});
