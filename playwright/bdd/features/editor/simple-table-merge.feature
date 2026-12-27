@simple_table_merge
Feature: Merge and separate simple table cells
  A merge shows each value once in reading order. Separating the cells puts
  each paragraph, including edits made while merged, back in its own cell.

  Background:
    Given a blank simple table test document is open
    When I open the slash menu
    And I select slash command "simpleTable"
    Then the document has 1 "simple_table" block

  Scenario: A reverse selection keeps its reading order through history and reload
    When I enter "Name" in simple table cell 0, 0
    And I enter "Status" in simple table cell 0, 1
    And I enter "Alice" in simple table cell 1, 0
    And I enter "Ready" in simple table cell 1, 1
    And I merge simple table cells from 1, 1 to 0, 0
    Then the merged simple table cell spans 2 by 2 and shows these lines
      | Name   |
      | Status |
      | Alice  |
      | Ready  |
    When I undo the editor change
    Then the original simple table cells are separate with these values
      | Name  | Status |
      | Alice | Ready  |
    When I redo the editor change
    And I reload the document containing the simple table
    Then the merged simple table cell spans 2 by 2 and shows these lines
      | Name   |
      | Status |
      | Alice  |
      | Ready  |
    When I move to the end of line 4 in the merged simple table cell
    And I type "!" without refocusing the editor
    Then the merged simple table cell spans 2 by 2 and shows these lines
      | Name   |
      | Status |
      | Alice  |
      | Ready! |
    When I reload the document containing the simple table
    And I unmerge the top left simple table cell
    Then the original simple table cells are separate with these values
      | Name  | Status |
      | Alice | Ready! |
    When I undo the editor change
    Then the merged simple table cell spans 2 by 2 and shows these lines
      | Name   |
      | Status |
      | Alice  |
      | Ready! |
    When I redo the editor change
    And I reload the document containing the simple table
    Then the original simple table cells are separate with these values
      | Name  | Status |
      | Alice | Ready! |

  Scenario Outline: Tab skips the covered cell in a <direction> merge
    When I enter "First" in simple table cell 0, 0
    And I enter "Second" in simple table cell <row>, <column>
    And I enter "Keep" in simple table cell 1, 1
    And I merge simple table cells from 0, 0 to <row>, <column>
    Then the merged simple table cell spans <height> by <width> and shows these lines
      | First  |
      | Second |
    When I move to the end of line 2 in the merged simple table cell
    And I press "Tab"
    And I type "Next" without refocusing the editor
    And I unmerge the top left simple table cell
    Then the original simple table cells are separate with these values
      | First  | <top right> |
      | <left> | Keep        |

    Examples:
      | direction  | row | column | height | width | top right | left   |
      | horizontal | 0   | 1      | 1      | 2     | Second    | Next   |
      | vertical   | 1   | 0      | 2      | 1     | Next      | Second |

  Scenario: A heading and a list stay what they are in a merged cell
    When I enter "Task" in simple table cell 0, 0
    And I enter "Plan" in simple table cell 0, 1
    And I type "# " at the start of simple table cell 0, 1
    And I enter "Draft" in simple table cell 1, 0
    And I type "- " at the start of simple table cell 1, 0
    And I merge simple table cells from 0, 0 to 1, 1
    Then the merged simple table cell spans 2 by 2 and shows these lines
      | Task  |
      | Plan  |
      | Draft |
    When I move to the end of line 3 in the merged simple table cell
    And I type "!" without refocusing the editor
    And I reload the document containing the simple table
    Then simple table cell 0, 0 shows the "heading" "Plan"
    And simple table cell 0, 0 shows the "bulleted_list" "Draft!"
    When I unmerge the top left simple table cell
    Then the original simple table cells are separate with these values
      | Task   | Plan |
      | Draft! |      |
    And simple table cell 0, 1 shows the "heading" "Plan"
    And simple table cell 1, 0 shows the "bulleted_list" "Draft!"

  Scenario: An empty merge has one editable line and saves typing in the first cell
    When I merge simple table cells from 0, 0 to 1, 1
    Then the merged simple table cell spans 2 by 2 and shows these lines
      | |
    When I move to the end of line 1 in the merged simple table cell
    And I type "Draft" without refocusing the editor
    And I unmerge the top left simple table cell
    Then the original simple table cells are separate with these values
      | Draft | |
      |       | |

  Scenario: Erasing the only value keeps the caret in its original cell
    When I enter "X" in simple table cell 1, 1
    And I merge simple table cells from 0, 0 to 1, 1
    Then the merged simple table cell spans 2 by 2 and shows these lines
      | X |
    When I move to the end of line 1 in the merged simple table cell
    And I press "Backspace"
    Then the merged simple table cell spans 2 by 2 and shows these lines
      | |
    When I type "Revised" without refocusing the editor
    And I unmerge the top left simple table cell
    Then the original simple table cells are separate with these values
      | |         |
      | | Revised |

  Scenario: An erased line disappears when the caret leaves it
    When I enter "Keep" in simple table cell 0, 0
    And I enter "X" in simple table cell 1, 1
    And I merge simple table cells from 0, 0 to 1, 1
    And I move to the end of line 2 in the merged simple table cell
    And I press "Backspace"
    Then the merged simple table cell spans 2 by 2 and shows these lines
      | Keep |
      |      |
    When I move to the end of line 1 in the merged simple table cell
    Then the merged simple table cell spans 2 by 2 and shows these lines
      | Keep |
    When I unmerge the top left simple table cell
    Then the original simple table cells are separate with these values
      | Keep | |
      |      | |

  Scenario Outline: A shared table protects both populated <axis> positions until unmerge
    When I click the simple table add-row-and-column corner button
    Then the simple table has one more row
    And the simple table has one more column in every row
    When I enter "Owner" in simple table cell 0, 0
    And I enter "Reviewer" in simple table cell 1, 1
    And I enter "Outside" in simple table cell 2, 2
    And I merge simple table cells from 0, 0 to 1, 1
    And I open the simple table "<axis>" menu for index 0
    Then the simple table requires unmerging before deletion
    When I close the simple table menu
    And I open the simple table "<axis>" menu from the adjacent unmerged cell
    Then the simple table requires unmerging before deletion
    When I close the simple table menu
    And I unmerge the top left simple table cell
    And I open the simple table "<axis>" menu for index 1
    Then the simple table allows deletion
    When I close the simple table menu
    Then the original simple table cells are separate with these values
      | Owner |          |         |
      |       | Reviewer |         |
      |       |          | Outside |

    Examples:
      | axis   |
      | row    |
      | column |
