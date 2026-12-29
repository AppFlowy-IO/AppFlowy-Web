Feature: Slash menu keyboard input

  Scenario: Slash menu ignores the opening slash when text input follows keydown
    Given a new document is open for keyboard input
    When the keyboard commits the slash after its keydown handler returns
    Then the slash menu command "heading1" is visible
    And the slash menu command "todoList" is visible
    When I search the slash menu for "heading 1"
    Then the slash menu command "heading1" is visible
    And the slash menu command "todoList" is hidden
    When I select slash command "heading1"
    And I type "Meeting notes" in the editor
    Then a "heading" block contains "Meeting notes"
    And the editor does not contain "/"
