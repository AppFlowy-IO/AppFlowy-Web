@simple_table_merge_clipboard
Feature: Copying and cutting merged table cells
  Background:
    Given a simple table with a link in B2

  Scenario Outline: Cutting column <column> through a merge keeps uncopied content
    When I merge the range "A2:B2"
    And I cut column "<column>" through the merged row with the keyboard
    Then the clipboard column contains "<top>", "<middle>" and "<bottom>" without the Echo link
    And the table keeps the uncopied cells after cutting column "<column>"
    When I undo the table cut with the keyboard
    Then the original rows and merged link are restored together

    Examples:
      | column | top   | middle | bottom |
      | A      | Alpha | Delta  | Golf   |
      | B      | Beta  |        | Hat    |

  Scenario: A merged table survives a page round trip and fills an existing grid
    When I merge the range "A1:B2"
    And I copy the whole merged table and paste it on the second page
    Then the new table has independent cells and shows the linked merge once
    When I reopen the second page and copy its merged table
    And I unmerge the top-left group
    Then the pasted table restores each original value and the rich link in B2
    When I return to the source table
    Then its original cells still show the linked merge once
    When I unmerge the top-left group
    And I paste the copied merge over the original grid
    Then the original grid keeps its cells with one rich value in A1 and empty covered slots

  Scenario: Text selected in a merged cell is cut without the rest of the cell
    When I merge the range "A1:B2"
    And I select from "ta" in "Beta" to "Del" in "Delta" with the mouse
    Then 0 table cells are highlighted as a range
    When I cut the selection with the keyboard
    Then the clipboard contains only the lines "ta" and "Del"
    And the merged cell shows "Alpha", "Be", "ta" and "Echo" next to "Gamma"
    When I undo the table cut with the keyboard
    And I type "x" over the selected text
    Then the merged cell shows "Alpha", "Bex", "ta" and "Echo" next to "Gamma"
    When I unmerge the top-left group
    Then the table contains these values
      | Alpha | Bex  | Gamma |
      | ta    | Echo | Fox   |
      | Golf  | Hat  | Ink   |

  Scenario: A selection that ends in a merged cell takes all of that cell
    When I merge the range "B1:C2"
    And I select from "Alpha" in "Alpha" to "Ec" in "Echo" with the mouse
    Then 2 table cells are highlighted as a range
    When I cut the selection with the keyboard
    Then the clipboard contains "Alpha" and a cell with "Beta", "Gamma", "Echo" and "Fox"
    And the table contains these values
      |       |     |     |
      | Delta |     |     |
      | Golf  | Hat | Ink |
    When I undo the table cut with the keyboard
    Then the table contains these values
      | Alpha | BetaGammaEchoFox |     |
      | Delta |                  |     |
      | Golf  | Hat              | Ink |
