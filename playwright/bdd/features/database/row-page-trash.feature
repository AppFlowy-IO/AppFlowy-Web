@row-page-trash
Feature: A deleted row and its page stay in step
  Deleting a row that has a page marks the row as deleted in the database and moves its page to
  Trash. Undo, Restore and Delete all have to change both of them, or neither.

  Background:
    Given a grid with the rows "Cedar, Maple, Orchid"
    And the page of the row "Maple" says "Notes about Maple"

  Scenario: Undo and Redo move the page along with the row
    When I delete the row "Maple"
    Then the rows are "Cedar, Orchid"
    When I undo the deletion
    Then the rows are "Cedar, Maple, Orchid"
    When I redo the deletion
    Then the rows are "Cedar, Orchid"
    When I undo the deletion
    Then the rows are "Cedar, Maple, Orchid"
    And Trash is empty

  Scenario: Delete all keeps a row that is back in its database
    When I delete the row "Maple"
    And I undo the deletion, but the page stays in Trash after a lost connection
    Then the rows are "Cedar, Maple, Orchid"
    And Trash lists "Maple"
    When I delete everything in Trash
    Then Trash is empty
    When I open the grid again
    Then the rows are "Cedar, Maple, Orchid"
    And the page of the row "Maple" still says "Notes about Maple"

  Scenario: Restore works in a browser that has not seen the deletion
    Given another browser has a copy of the grid with all rows
    When I delete the row "Maple"
    And I restore "Maple" from Trash in the other browser
    Then the rows are "Cedar, Maple, Orchid"
    And the rows in the other browser are "Cedar, Maple, Orchid"

  Scenario: Restore changes nothing when another workspace opens before the database is read
    Given I also have the workspace "Second place"
    When I delete the row "Maple"
    And I restore "Maple" from Trash and open "Second place" before the database is read
    Then I read "The workspace was switched or closed"
    When I open the grid again
    Then the rows are "Cedar, Orchid"
    When I restore "Maple" from Trash
    And I open the grid again
    Then the rows are "Cedar, Maple, Orchid"

  Scenario: Cancel stops a deletion while the server does not answer
    When I delete the row "Maple"
    And I delete "Maple" from Trash for good while the server does not answer
    Then I can cancel the deletion
    When I restore "Maple" from Trash
    And I open the grid again
    Then the rows are "Cedar, Maple, Orchid"
