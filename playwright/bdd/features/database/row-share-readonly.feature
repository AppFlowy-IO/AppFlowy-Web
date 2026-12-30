@database @permissions
Feature: A full-page database row has a read-only Share menu

  Scenario: A database owner cannot change database permissions from a single row
    Given I am signed in for side peek testing
    And I have created a grid named "Row access" with rows "Audit, Findings"
    When I open the row "Audit" in the peek from the grid
    And I switch the open row to "Full page"
    Then the full row page for "Audit" is open
    When I open the share panel
    Then I can inspect the row audience without editing the containing database
