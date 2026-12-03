# qeh:generated case=TC-101 rules=none source=testrail:C101 hash=a186e511ee0b7851
# Rendered from apps/todo/cases/testrail-todomvc/todos/basics/TC-101-add-todos.case.yaml. Edit the case, not this file. Hand-edited scenarios must carry the manual-edit tag.
@TC-101 @priority-high
Feature: Todos > Basics

  @testrail
  Scenario: TC-101 Add todos
    Given The todo app is open
    When Add the todo "Buy milk"
    Then The list shows "Buy milk"
    When Add the todo "Walk the dog"
    Then The counter shows "2 items left"
