# qeh:generated case=TC-104 rules=none source=testrail:C104 hash=e4d8b087f45d260d
# Rendered from apps/todo/cases/testrail-todomvc/todos/filters/TC-104-clear-completed-todos.case.yaml. Edit the case, not this file. Hand-edited scenarios must carry the manual-edit tag.
@TC-104 @priority-low
Feature: Todos > Filters

  @testrail
  Scenario: TC-104 Clear completed todos
    Given The todo app is open
    When Add the todo "Old task"
    And Mark "Old task" as completed
    And Clear the completed todos
    Then The list is empty
