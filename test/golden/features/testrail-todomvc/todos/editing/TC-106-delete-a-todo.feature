# qeh:generated case=TC-106 rules=none source=testrail:C106 hash=38546733ff2220cc
# Rendered from apps/todo/cases/testrail-todomvc/todos/editing/TC-106-delete-a-todo.case.yaml. Edit the case, not this file. Hand-edited scenarios must carry the manual-edit tag.
@TC-106 @priority-medium
Feature: Todos > Editing

  @testrail
  Scenario: TC-106 Delete a todo
    Given The todo app is open
    When Add the todo "Throw away"
    And Delete "Throw away"
    Then The list is empty
