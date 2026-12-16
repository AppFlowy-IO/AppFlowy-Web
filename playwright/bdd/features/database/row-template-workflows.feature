Feature: Use a database template in Web
  Background:
    Given the RowTemplate test app is initialized
    When the RowTemplate user signs in anonymously
    And I have a grid with a template called "Weekly review" containing "Priorities"

  Scenario: Start a blank page with a saved template and personalize the result
    When I open a page with a title and an empty body
    And I choose "Weekly review" from the suggestions on the page
    Then the page contains "Priorities" and retains its title
    And the template suggestions disappear
    When I add "Follow up" to the new content
    Then the original template still contains only "Priorities"

  Scenario: Start writing without a template
    When I open a page with a title and an empty body
    And I write my own notes instead of choosing a template
    Then the template suggestions disappear

  Scenario: Manage a copy without changing the original template
    When I duplicate "Weekly review" and rename the copy to "Team meeting"
    And I delete the "Team meeting" template from its menu
    Then the original template still contains only "Priorities"

  Scenario: Read a long template name using the keyboard
    When I rename the template to "Quarterly planning and decisions for the regional desktop and mobile teams"
    Then keyboard focus reveals the full template name until I move to its actions

  Scenario: Insert, append and safely replace existing content
    When I open an existing row and insert the template content
    Then the page contains "Priorities" and retains its title
    When I append the template to the same page
    Then I see two copies of the template content
    When I choose to replace the page and include the template properties
    And I cancel replacement with the keyboard
    Then focus returns to Replace content with my page and choices intact
    When I press Replace content again
    Then the existing blocks remain until I confirm replacement
    When I confirm replacement
    Then the page has one copy of the content and the template title

  Scenario: A view default provides dynamic dates without changing its shared template
    When I use @ in the template title and page to insert the date and creator
    And I set it as the default for this view
    And I create a row with the main New button
    Then the new row shows today's date and resolved date and creator mentions

  @cloud-template-schedules
  Scenario: Configure a repeating template and turn it off
    When I schedule the template every two weeks in Paris
    Then reopening Repeat shows the saved rule
    When I turn off Repeat
    Then the schedule is cleared

  @cloud-template-schedules
  Scenario: Keep Repeat steady while editing in a compact window
    When I open Repeat in a narrow window in dark mode
    Then the controls stay in place across presets, custom edits and validation
    And I can still reach Save and Cancel in a short window

  Scenario: See both default scopes and navigate template actions with the keyboard
    When I set the same template as both the database and view default
    Then keyboard focus distinguishes row creation from template settings
    And I can start blank in this view without losing the database default

  Scenario: Change the template mention preference with the keyboard
    When I use the keyboard to turn on text mentions in the title
    Then the preference stays on after reopening and Escape leaves my title intact

  Scenario: Dismissing the @ menu keeps the template title literal
    When I dismiss the @ menu after typing a date in the template title
    And I set it as the default for this view
    And I create a row with the main New button
    Then the new title keeps the literal date token

  Scenario: Place mentions in separate paragraphs after moving the caret
    When I insert a date and then move to another paragraph to insert the creator
    Then each paragraph keeps its own mention after reopening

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
    And all original rows in the copied grid finish loading
    And Cloud creates one "Review notes" row inside the copied grid

  Scenario: Append a separate copy of an inline database to an existing page
    When I add a new inline grid to the template
    And the user closes the row template editor dialog
    And I append the grid template to a page that already has notes
    Then a new inline database appears below my original notes
    And all original rows in the copied grid finish loading

  Scenario: Resolve dynamic properties on the new row
    When I set a date property to now and a person property to the creator
    Then the new row has a creation time and a creator without any variable markers

  Scenario: Edit a private inline grid and sync the template across sessions
    Given another session can open this database
    When I add a new inline grid to the template
    And I edit a cell and add a row in the draft grid
    And I add a Board tab to the private template grid
    Then all draft rows appear immediately without creating live resources
    When the other session edits the saved template grid
    Then the original session sees the same grid with both changes

  Scenario: Reopen an inline database saved by Desktop
    Given the database receives the template saved by Desktop
    When I edit the Desktop grid in the Web template editor
    Then reopening the template keeps the Desktop and Web cells in the same grid

  Scenario: Edits to a Desktop template paragraph survive a Web reload
    Given the database receives the template saved by Desktop
    When I replace "Priorities" with "Release milestones" in the Desktop template body
    Then reloading Web shows "Release milestones" with the original Desktop grid
    When I create a real row from the parent template
    Then the new row contains "Release milestones" and a copy of the Desktop grid

  @cloud-template-schedules
  Scenario: A legacy Desktop edit keeps the Web template's daily schedule
    When I schedule the Web template to run daily in UTC
    And an older Desktop client saves "Desktop review" and its archived paragraph only in the template list
    Then Cloud publishes one "Desktop review" row containing "Saved snapshot 📘"
    And reloading Web shows "Desktop review" and "Saved snapshot 📘" on the original scheduled template
    When I turn off Repeat
    Then the schedule is cleared

  Scenario: A linked grid reads live rows while keeping its view in the template
    When I link the current database to the template
    Then the linked draft shows the original page without copying its rows
    When I rename the original page and reopen the template
    Then the linked grid shows the new title using the same source

  @cloud-template-schedules
  Scenario: A daily run resolves the schedule owner's variables while Web is closed
    When I use @ in the template title and page to insert the date and creator
    And I schedule daily date and creator properties across the UTC date boundary and leave Web
    Then Cloud stores the scheduled local date, occurrence time and creator before I return
    And reopening Web shows both resolved mentions and leaves the template variables intact
    When I open Repeat for the template
    And I turn off Repeat
    Then the schedule is cleared

  @cloud-template-schedules
  Scenario: A retry after a lost save response preserves a remote yearly edit
    When I schedule the template every two weeks in Paris
    And a second session changes it to a yearly leap day rule and loses the save response
    Then the first session still reads the yearly rule after the other session retries
    When I turn off Repeat
    Then the schedule is cleared

  @cloud-template-schedules
  Scenario: A scheduled parent activates the nested view default and rejects a daily replacement
    When I add a new inline grid to the template
    And I set the monthly template "Review notes" as the nested view default
    Then the original template has no live child schedule
    When I schedule the template every two weeks in Paris
    And I try to switch the parent to a daily rule
    Then Repeat explains the daily nesting limit
    And reopening Repeat shows the saved rule
    When I turn off Repeat
    And I schedule the template to run this minute
    And I open the scheduled parent row
    Then the scheduled copy keeps "Review notes" as its view default with a monthly rule
    And all original rows in the copied grid finish loading
    And Cloud creates one "Review notes" row inside the copied grid
    When I return to the parent database
    And I open Repeat for the template
    And I turn off Repeat
    Then the schedule is cleared

  @cloud-template-schedules
  Scenario: A filtered view keeps a single scheduled row across retries and re-enabling
    When the view requires Done and the template explicitly leaves Done unchecked
    And I save the same daily occurrence twice
    Then the scheduled row uses the saved Done filter ahead of the template value
    When I disable and re-enable the same rule within its due minute
    Then Cloud still has only the original occurrence after another worker poll
    When I open Repeat for the template
    And I turn off Repeat
    Then the schedule is cleared

  @cloud-template-schedules
  Scenario: Rejected edits leave the last valid schedule intact
    When I schedule the template every two weeks in Paris
    And the server receives edits with an invalid interval, date and zone
    Then reopening Repeat shows the saved rule
    When I turn off Repeat
    Then the schedule is cleared

  @cloud-template-schedules
  Scenario: Deleting a scheduled template retires its rule
    When I delete the template before its first scheduled occurrence
    Then Cloud retires the missing template rule without publishing a row

  Scenario: Reject a synced change while confirming replacement
    Given another session can open this database
    When I open a page with a title and an empty body
    And I write my own notes instead of choosing a template
    And I choose to replace the page and include the template properties
    And the other session changes the selected template while I confirm
    And I confirm replacement
    Then Apply warns me about the change and keeps my notes and title

  Scenario: Appending preserves two intentional blank paragraphs
    When I open a page with a title and an empty body
    And I add a second empty paragraph
    And I append the template to the same page
    Then the two original paragraphs precede the appended template

  @cloud-template-schedules
  Scenario: Protect an existing Daily schedule when adding a nested template
    When I schedule the template daily for a future date
    And I add a new inline grid to the template
    And I try to create a template in the daily template's grid
    Then the nesting warning appears and the grid still has no child template
    And the Daily schedule is unchanged after closing the editor
    When I turn off Repeat
    Then the schedule is cleared
