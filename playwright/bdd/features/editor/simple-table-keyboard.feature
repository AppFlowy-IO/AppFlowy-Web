@simple_table_keyboard
Feature: Keyboard selection in a simple table with surrounding paragraphs
  Scenario: Replace a heading, navigate, then deliberately delete and recover the full document
    Given a task table sits between two paragraphs
    When I select the text in the first task cell with the keyboard
    Then the browser selection contains only "Task"
    When I replace the selected heading with "Item"
    And I tab to Owner and back to Item
    And I press Backspace at the beginning of Item
    Then the task table and both surrounding paragraphs remain intact
    When I select the whole table document
    Then both paragraphs and every task cell are selected
    When I delete the selected task document
    Then the body contains no task table or surrounding paragraphs
    When I undo the editor change
    Then the task table and both surrounding paragraphs remain intact
    When I reopen the task document
    Then the task table and both surrounding paragraphs remain intact

  Scenario: Arrow keys go through a nested list before they leave its cell
    Given the first task cell holds "Plan" with "Draft" and "Send" nested below it
    When I put the caret at the start of "Plan"
    Then "ArrowDown" moves the caret to "Draft", "Send" and then "Launch"
    And "ArrowUp" moves the caret to "Send", "Draft" and then "Plan"
