@simple_table_growth @DTB06
Feature: Expand a wide planning table without losing the reading position
  The bottom control keeps the current columns in view.
  The corner control also reveals the newly added column.

  Scenario Outline: Use the <control> control when a new row <fit>
    Given an isolated wide planning table is followed by ten context paragraphs
    When I position the planning table so a new row "<fit>"
    And I scroll the wide simple table horizontally through its cells
    And I click the "<control>" control on the wide planning table
    Then only the overflowing part of the new row scrolls into view
    And the "<control>" addition preserves all planning entries and adds only empty cells
    When I visit another page and reopen the roster draft
    Then the "<control>" addition preserves all planning entries and adds only empty cells

    Examples:
      | control | fit       |
      | bottom  | fits      |
      | bottom  | overflows |
      | corner  | fits      |
      | corner  | overflows |
