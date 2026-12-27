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

  Scenario: Removing a linked source preserves its original rows
    Given I have grids named "Projects" and "Tasks"
    And a document embeds the "Projects" grid
    When I link "Tasks" as another source of the embedded grid
    Then the active database source is "Tasks"
    When I add one row to the embedded grid
    And I open the original database of the active source
    Then the grid has one more row than before the addition
    When I return to the document with the embedded grid
    And I switch the embedded source to "Tasks"
    And I remove the active source from this block
    Then only the original embedded grid remains
    When I reload the document with the embedded grid
    Then only the original embedded grid remains
    When I reopen the original database of the removed source
    Then the grid has one more row than before the addition

  Scenario: A duplicated block keeps its linked database in a view of its own
    Given I have grids named "Projects" and "Tasks"
    And a document embeds the "Projects" grid
    When I link "Tasks" as another source of the embedded grid
    Then the active database source is "Tasks"
    When I duplicate the embedded grid
    And I switch the copied grid to the source "Tasks"
    And I add one row to the copied grid
    Then the original grid shows the added row
    When I filter the copied grid to rows with a name
    Then the copied grid shows no rows
    And the original grid shows the added row
    When I remove the active source from the copied grid
    And I reload the document with the embedded grid
    Then the original grid still has the source "Tasks"

  # The server copies pages.
  @cloud-copy-linked-databases
  Scenario: A copied page keeps its linked database in a view of its own
    Given I have grids named "Projects" and "Tasks"
    And a document embeds the "Projects" grid
    When I link "Tasks" as another source of the embedded grid
    Then the active database source is "Tasks"
    When I add one row to the embedded grid
    And I duplicate the page with the embedded grid as "Roadmap"
    And I switch the embedded source to "Tasks"
    Then the grid has one more row than before the addition
    When I filter the embedded grid to rows with a name
    Then the embedded grid shows no rows
    When I return to the document with the embedded grid
    And I switch the embedded source to "Tasks"
    Then the grid has one more row than before the addition
