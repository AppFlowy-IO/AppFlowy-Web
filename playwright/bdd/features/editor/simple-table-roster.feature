@simple_table_roster
Feature: Edit a simple table in an isolated document draft

  @DTB01
  Scenario: Extend a release roster and remove redundant entries without losing the originals
    Given I insert a simple table below "Release roster" in an isolated draft
    When I enter "Item" in simple table cell 0, 0
    And I enter "Owner" in simple table cell 0, 1
    And I enter "Launch" in simple table cell 1, 0
    And I enter "Nathan" in simple table cell 1, 1
    Then the draft table contains these rows
      | Item   | Owner  |
      | Launch | Nathan |
    When I open the simple table "row" menu for index 1
    And I choose "Insert below" in the draft table menu
    And I enter "Review" in simple table cell 2, 0
    And I enter "Annie" in simple table cell 2, 1
    Then the draft table contains these rows
      | Item   | Owner  |
      | Launch | Nathan |
      | Review | Annie  |
    When I duplicate the last "Row" and clear then delete the redundant entry
    And I open the simple table "column" menu for index 1
    And I choose "Insert right" in the draft table menu
    And I enter "Note" in simple table cell 0, 2
    And I enter "Friday" in simple table cell 1, 2
    And I enter "Monday" in simple table cell 2, 2
    Then the draft table contains these rows
      | Item   | Owner  | Note   |
      | Launch | Nathan | Friday |
      | Review | Annie  | Monday |
    When I duplicate the last "Column" and clear then delete the redundant entry
    And I open the simple table "row" menu for index 0
    And I enable the simple table "row" header switch
    And I close the simple table menu
    Then the draft keeps its cells with "row" headers
    When I open the simple table "column" menu for index 0
    And I enable the simple table "column" header switch
    And I close the simple table menu
    Then the draft keeps its cells with "both" headers
    When I open the simple table "row" menu for index 0
    And I click the simple table "row" header label
    And I close the simple table menu
    Then the draft keeps its cells with "column" headers
    When I visit another page and reopen the roster draft
    Then the draft keeps its cells with "column" headers

  @DTB02
  Scenario: Reopen a resized capacity plan and distribute its right-aligned columns evenly
    Given I insert a simple table below "Capacity plan" in an isolated draft
    When I enter "Workstream" in simple table cell 0, 0
    And I enter "Owner" in simple table cell 0, 1
    And I enter "Launch operations" in simple table cell 1, 0
    And I enter "Nathan" in simple table cell 1, 1
    And I open the simple table "row" menu for index 1
    And I choose "Insert below" in the draft table menu
    And I enter "Support" in simple table cell 2, 0
    And I enter "Annie" in simple table cell 2, 1
    Then the draft table contains these rows
      | Workstream        | Owner  |
      | Launch operations | Nathan |
      | Support           | Annie  |
    When I open the simple table "row" menu for index 0
    And I enable the simple table "row" header switch
    And I close the simple table menu
    Then the draft keeps its cells with "row" headers
    When I measure the capacity plan columns
    And I resize the first simple table column by 80 pixels
    Then the first column is wider and the owner column remains visible
    When I visit another page and reopen the roster draft
    Then the capacity plan retains both resized widths
    And the draft keeps its cells with "row" headers
    When I open the simple table block menu
    And I choose simple table block action "Align"
    And I choose simple table alignment "Center"
    Then all six capacity plan cells are aligned "center"
    When I open the simple table block menu
    And I choose simple table block action "Align"
    And I choose simple table alignment "Right"
    Then all six capacity plan cells are aligned "right"
    When I open the simple table block menu
    And I choose simple table block action "Distribute columns evenly"
    Then simple table columns have equal widths without changing the total width
    And all six capacity plan cells are aligned "right"
    When I visit another page and reopen the roster draft
    Then simple table columns have equal widths without changing the total width
    And all six capacity plan cells are aligned "right"
    And the draft keeps its cells with "row" headers
