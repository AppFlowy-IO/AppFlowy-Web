@simple_table_sync
Feature: Editing a simple table on disconnected devices
  Two copies start with the same three rows. Each person can edit locally.
  Reconnecting must preserve the text of every surviving cell exactly once.

  Background:
    Given I have a three by three simple table
    And a colleague has an offline copy of my table

  Scenario Outline: A disconnected colleague removes an axis before seeing my merge
    When I merge the range "A1:B2"
    And my colleague deletes "<axis>" number <index> offline
    And our table changes sync
    Then both reopened tables retain every cell outside "<axis>" number <index>

    Examples:
      | axis   | index |
      | Row    | 1     |
      | Column | 1     |
      | Row    | 2     |
      | Column | 2     |

  Scenario: We merge and unmerge the same cells independently
    When I merge the range "A1:B2"
    And my colleague merges the same four cells offline
    And our table changes sync
    Then both editors display the four original values in one cell
    When we independently unmerge the top-left group
    And our table changes sync
    Then both reopened tables contain the original nine cells

  Scenario: Editing an original cell before receiving a merge
    When I merge the range "A1:B2"
    And my colleague appends " updated" to B2 offline
    And our table changes sync
    Then both editors show the new text once in the merged cell
    When I unmerge the top-left group
    And our table changes sync
    Then only B2 contains the edit after both editors reopen the table

  Scenario: Leaving a member empty does not bring back its old value
    When I merge the range "A1:B2"
    And I erase the last merged paragraph and move to C1
    And our table changes sync
    Then both editors show only the three nonempty paragraphs
    When I unmerge the top-left group
    And our table changes sync
    Then only B2 is empty after both editors reopen the table

  Scenario: A read-only colleague can see every merged value
    When my colleague switches to read-only mode
    And I merge the range "A1:B2"
    And our table changes sync
    Then both editors display the four original values in one cell
    And the read-only table has no editing controls
