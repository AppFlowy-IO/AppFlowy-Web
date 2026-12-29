@two-people-one-page @retries:0
Feature: Two people write in the same page
  AppFlowy-Premium 1777, 1780, 1797 and 1798. Ada and Ben have browsers of their own. What one of
  them types reaches the other only through the server.

  Background:
    Given Ada and Ben have the same empty page open

  Scenario: Undo of a new line keeps what the other person typed on it
    When Ada types "# Plan sample"
    Then both read
      | Plan sample |
    When Ada presses Enter before " sample"
    Then both read
      | Plan   |
      | sample |
    When Ben types " East" at the end of "sample"
    Then both read
      | Plan        |
      | sample East |
    When Ada presses Undo
    Then both read
      | Plan sample East |
    When Ada presses Redo
    Then both read
      | Plan        |
      | sample East |
    When Ada presses Undo
    Then both read
      | Plan sample East |
    # A new edit clears Redo. That used to be the only way to get the text back.
    When Ada types "New " at the start of "Plan sample East"
    And Ada presses Redo
    Then both read
      | New Plan sample East |
    And Ben reads the same after a reload

  Scenario: Undo of a joined line puts what the other person typed back on its line
    When Ada types "Red"
    And Ada presses Enter
    And Ada types "Blue"
    Then both read
      | Red  |
      | Blue |
    When Ada presses Backspace at the start of "Blue"
    Then both read
      | RedBlue |
    When Ben types " Green" at the end of "RedBlue"
    Then both read
      | RedBlue Green |
    When Ada presses Undo
    Then both read
      | Red        |
      | Blue Green |
    And Ben reads the same after a reload

  Scenario: Undo of an indent keeps what the other person typed in the item
    When Ada types "- Parent"
    And Ada presses Enter
    And Ada types "Item"
    And Ada presses Tab
    Then Ben sees 1 nested list item
    When Ben types " West" at the end of "Item"
    Then both read
      | Parent    |
      | Item West |
    When Ada presses Undo
    Then Ben sees 0 nested list items
    And both read
      | Parent    |
      | Item West |
    And Ben reads the same after a reload

  Scenario: Letters stay in order when both type in one line at the same time
    When Ada and Ben type at the two ends of each new line at the same time
      | line     | ms per key |
      | Signal 1 | 110        |
      | Signal 2 | 80         |
      | Signal 3 | 65         |
      | Signal 4 | 110        |
      | Signal 5 | 80         |
      | Signal 6 | 65         |
    Then both read
      | LEFT Signal 1 RIGHT |
      | LEFT Signal 2 RIGHT |
      | LEFT Signal 3 RIGHT |
      | LEFT Signal 4 RIGHT |
      | LEFT Signal 5 RIGHT |
      | LEFT Signal 6 RIGHT |
    And Ben reads the same after a reload

  Scenario Outline: Letters stay in order when both type in one <block> block at the same time
    When Ada adds a <block> block with the text "Signal"
    And Ada and Ben type at the two ends of "Signal" 3 times at the same time
    Then both read
      | LEFT LEFT LEFT Signal RIGHT RIGHT RIGHT |
    And Ben reads the same after a reload

    Examples:
      | block   |
      | callout |
      | code    |
