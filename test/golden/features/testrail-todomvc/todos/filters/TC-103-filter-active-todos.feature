# qeh:generated case=TC-103 rules=none source=testrail:C103 hash=5a08170aa7ece256
# Rendered from apps/todo/cases/testrail-todomvc/todos/filters/TC-103-filter-active-todos.case.yaml. Edit the case, not this file. Hand-edited scenarios must carry the manual-edit tag.
@TC-103 @priority-medium
Feature: Todos > Filters

  @testrail
  Scenario: TC-103 Filter active todos
    Given The todo app is open
    When Add the todo "Buy milk"
    And Add the todo "Walk the dog"
    And Mark "Buy milk" as completed
    And Choose the filter "Active"
    Then The list shows only "Walk the dog"
