# qeh:generated case=TC-105 rules=none source=testrail:C105 hash=9c7621ee2e4ebe55
# Rendered from apps/todo/cases/testrail-todomvc/todos/editing/TC-105-rename-a-todo.case.yaml. Edit the case, not this file. Hand-edited scenarios must carry the manual-edit tag.
@TC-105 @priority-medium
Feature: Todos > Editing

  @testrail
  Scenario: TC-105 Rename a todo
    Given The todo app is open
    When Add the todo "Buy mlik"
    And Rename "Buy mlik" to "Buy milk"
    Then The list shows "Buy milk"
