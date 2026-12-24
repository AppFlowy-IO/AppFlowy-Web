@database-interactions @grid
Feature: Move between cells after leaving a Number editor
  Scenario: Escape keeps keyboard navigation available even after a property menu
    Given a narrow grid with 0 above 49 and "Birch" to its right
    When I dismiss the editor for 49 with Escape
    Then the selected grid cell is "49"
    And the following keys move focus without opening a cell editor
      | key        | value |
      | ArrowRight | Birch |
      | ArrowLeft  | 49    |
      | ArrowUp    | 0     |
      | ArrowDown  | 49    |
    When I replace the selected number with "999" and cancel with Escape
    Then the selected grid cell is "49"

    When I open the adjacent property menu, scroll to its last action and press Escape
    And I dismiss the editor for 49 with Escape
    Then the selected grid cell is "49"
    And the following keys move focus without opening a cell editor
      | key        | value |
      | ArrowRight | Birch |
      | ArrowLeft  | 49    |
      | ArrowUp    | 0     |
      | ArrowDown  | 49    |
    When I replace the selected number with "999" and cancel with Escape
    Then the selected grid cell is "49"
