# qeh:generated case=TC-102 rules=none source=testrail:C102 hash=f1f811d2cc42f4ef
# Rendered from apps/todo/cases/testrail-todomvc/todos/basics/TC-102-complete-a-todo.case.yaml. Edit the case, not this file. Hand-edited scenarios must carry the manual-edit tag.
@TC-102 @priority-critical
Feature: Todos > Basics

  @testrail
  Scenario: TC-102 Complete a todo
    Given The todo app is open
    When Add the todo "Pay rent"
    Then The list shows "Pay rent"
    When Mark "Pay rent" as completed
    Then "Pay rent" is shown as completed
