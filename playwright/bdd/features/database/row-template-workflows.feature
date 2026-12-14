Feature: Use a database template in Web
  Background:
    Given the RowTemplate test app is initialized
    When the RowTemplate user signs in anonymously
    And I have a grid with a template called "Weekly review" containing "Priorities"

  Scenario: Insert, append and safely replace existing content
    When I open an existing row and insert the template content
    Then the page contains "Priorities" and retains its title
    When I append the template to the same page
    Then I see two copies of the template content
    When I choose to replace the page and include the template properties
    Then the existing blocks remain until I confirm replacement
    When I confirm replacement
    Then the page has one copy of the content and the template title

  Scenario: A view default provides dynamic dates without changing its shared template
    When I edit the template to use dynamic dates
    And I set it as the default for this view
    And I create a row with the main New button
    Then the new row shows today's date and resolved date and creator mentions

  @cloud-template-schedules
  Scenario: Configure a repeating template and turn it off
    When I schedule the template every two weeks in Paris
    Then reopening Repeat shows the saved rule
    When I turn off Repeat
    Then the schedule is cleared

  Scenario: An older server keeps manual row creation available
    Given this server has no template schedule endpoint
    When I open Repeat for the template
    Then I see that Repeat needs a newer server
    And I can still create a row from the template

  @cloud-template-schedules
  Scenario: Cloud creates a scheduled page while the repeat dialog is closed
    When I schedule the template to run this minute
    Then Cloud creates exactly one new row with the saved template title and body
    When I open Repeat for the template
    And I turn off Repeat
    Then the schedule is cleared

  @cloud-template-schedules
  Scenario: Only a real copy of an owned database activates its nested schedule
    When I add a new inline grid to the template
    And I set a monthly repeat for a nested template named "Review notes"
    Then the original template has no live child schedule
    When I create a real row from the parent template
    Then the copied grid has a monthly Cloud rule for "Review notes"
    And Cloud creates one "Review notes" row inside the copied grid

  Scenario: Append a separate copy of an inline database to an existing page
    When I add a new inline grid to the template
    And the user closes the row template editor dialog
    And I append the grid template to a page that already has notes
    Then a new inline database appears below my original notes

  Scenario: Resolve dynamic properties on the new row
    When I set a date property to now and a person property to the creator
    Then the new row has a creation time and a creator without any variable markers

  Scenario: Edit a private inline grid and sync the template across sessions
    Given another session can open this database
    When I add a new inline grid to the template
    And I edit a cell and add a row in the draft grid
    Then all draft rows appear immediately without creating live resources
    When the other session edits the saved template grid
    Then the original session sees the same grid with both changes

  Scenario: Reopen an inline database saved by Desktop
    Given the database receives the template saved by Desktop
    When I edit the Desktop grid in the Web template editor
    Then reopening the template keeps the Desktop and Web cells in the same grid

  Scenario: A linked grid reads live rows while keeping its view in the template
    When I link the current database to the template
    Then the linked draft shows the original page without copying its rows
    When I rename the original page and reopen the template
    Then the linked grid shows the new title using the same source
