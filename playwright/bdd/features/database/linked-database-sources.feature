@database-interactions @embedded
Feature: Multiple database sources in the same document block
  Scenario: Adding a row to another source leaves the original grid unchanged
    Given I have grids named "Projects" and "Tasks"
    And a document embeds the "Projects" grid
    When I link "Tasks" as another source of the embedded grid
    Then the active database source is "Tasks"
    When I add one row to the embedded grid
    And I switch the embedded source to "Projects"
    Then the embedded grid has its original row count
    When I reload the document with the embedded grid
    Then the active database source is "Projects"
    And the embedded grid has its original row count
    When I switch the embedded source to "Tasks"
    Then the grid has one more row than before the addition
    When I open the original database of the active source
    Then the grid has one more row than before the addition
