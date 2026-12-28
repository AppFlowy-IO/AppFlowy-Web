@dashboard @cloud
Feature: Dashboard-owned widget views
  Views created for widgets belong to their dashboard: they are not database
  tabs, duplicates copy them with numbered names, the widget renames them, and
  deleting a widget removes the view it owned once editing is done.

  Scenario: The active tab is scrolled into view when the database opens
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And "Projects" has 12 more "Grid" views before the dashboard tab
    When the user reopens the "Projects" database on the dashboard tab
    Then the active tab is fully visible in the tab bar
    When the user enters dashboard edit mode
    And the user adds the "Grid" view of "Projects" from the widget picker
    Then the view of widget 1 belongs to the dashboard
    And the "Projects" tab bar does not show the view of widget 1
    And the "Projects" tab bar shows the "Grid" view

  Scenario: Converting a view to a dashboard keeps it as the first widget
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And "Projects" has a "Board" view named "Pipeline"
    When the user switches the "Pipeline" view of "Projects" to the Dashboard layout
    Then the dashboard has 1 widget
    And dashboard row 1 has widths "12"
    And dashboard row 1 is 360 pixels tall
    And widget 1 is titled "Pipeline"
    And widget 1 shows a "Board" view with the groups of the original "Pipeline" view
    And the view of widget 1 belongs to the dashboard
    And the "Projects" tab bar shows "Pipeline" with the dashboard icon

  Scenario: A view created for a widget belongs to the dashboard and is not a database tab
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    When the user creates a new "Board" view of "Projects" from the widget picker
    Then the dashboard has 1 widget
    And widget 1 is titled "Board"
    And the view of widget 1 belongs to the dashboard
    And the "Projects" tab bar does not show the view of widget 1
    And the "Projects" tab bar shows the dashboard tab as active

  Scenario: New widget views of the same layout get numbered names
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    When the user creates a new "Board" view of "Projects" from the widget picker
    And the user creates a new "Board" view of "Projects" from the widget picker
    Then widget 1 is titled "Board"
    And widget 2 is titled "Board (1)"

  Scenario: Picking an existing view copies its settings and keeps the original tab
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    When the user adds the "Grid" view of "Projects" from the widget picker
    Then the view of widget 1 belongs to the dashboard
    And the "Projects" tab bar does not show the view of widget 1
    And the "Projects" tab bar shows the "Grid" view

  Scenario: Copying an existing Form keeps its new Responses grid out of the tab bar
    Given a "Projects" database with a "Form" view and an empty dashboard in Edit mode
    When the user adds the "Form" view of "Projects" from the widget picker
    Then the view of widget 1 belongs to the dashboard
    And only the copied Form and its own Responses grid belong to the dashboard
    When the user deletes widget 1
    And the user clicks Done
    Then the source Form and its original Responses grid remain ordinary tabs

  Scenario: Picking the same view twice preserves the original tab and both names
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    When the user adds the "Grid" view of "Projects" from the widget picker
    And the user adds the "Grid" view of "Projects" from the widget picker
    Then widget 1 is titled "Grid"
    And widget 2 is titled "Grid"
    And widget 2 shows a different view than widget 1
    And the view of widget 1 belongs to the dashboard
    And the view of widget 2 belongs to the dashboard
    When the user renames widget 2 to "Overdue" in its view settings
    And the user clicks Done
    And the user reopens the "Projects" database on the dashboard tab
    Then widget 1 is titled "Grid"
    And widget 2 is titled "Overdue"
    And the "Projects" tab bar shows the "Grid" view

  Scenario: Saving different filters on two identically named Grid widgets leaves the source unfiltered
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    When I open the widget picker
    And I pick the "Projects Grid" view in the widget picker
    And I open the widget picker
    And I pick the "Projects Grid #2" view in the widget picker
    And the user clicks Done
    And I add a "Status" is "Doing" filter inside the "Projects Grid" widget
    And I add a "Status" is "Done" filter inside the "Projects Grid #2" widget
    And I click "Save for everyone" in the filter bar
    And I wait for the dashboard and widget conditions to reach the server
    And I reload the dashboard
    Then widget 1 is titled "Grid"
    And widget 2 is titled "Grid"
    And the "Projects Grid" widget shows the rows "Website launch"
    And the "Projects Grid #2" widget shows the rows "API cleanup"
    And the "Projects Grid" view has 0 saved filters
    And the "Projects" tab bar shows the "Grid" view
    When I set the status of "Website launch" to "Done" in the "Projects Grid" widget
    Then the "Projects Grid" widget shows no rows
    And the "Projects Grid #2" widget shows the rows "Website launch, API cleanup"
    When I open the "Grid" view tab of "Projects"
    Then the "Projects" source row "Website launch" has status "Done"
    When I set the status of "Website launch" to "Doing" in the "Projects" source tab
    And I open the dashboard view tab
    Then the "Projects Grid" widget shows the rows "Website launch"
    And the "Projects Grid #2" widget shows the rows "API cleanup"

  Scenario: An editor can open the source before clicking Done
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user adds the "Grid" view of "Projects" from the widget picker
    When the user opens the data source of widget 1
    Then the tab bar shows only the view of widget 1

  Scenario: Duplicating a widget copies its view with a numbered name
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user adds the "Grid" view of "Projects" from the widget picker
    When the user duplicates widget 1
    Then the dashboard has 2 widgets
    And dashboard row 1 has widths "6, 6"
    And widget 2 is titled "Grid (1)"
    And widget 2 shows a different view than widget 1
    And widget 2 has the same filters, sorts and settings as widget 1
    And the view of widget 2 belongs to the dashboard
    And the "Projects" tab bar does not show the view of widget 2

  Scenario: Undoing a duplicate removes the copied view once editing is done
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user adds the "Grid" view of "Projects" from the widget picker
    When the user duplicates widget 1
    And the user undoes the last dashboard change
    Then the dashboard has 1 widget
    When the user clicks Done
    Then the copied view no longer exists in "Projects"

  Scenario: Duplicate creates a thirteenth widget
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the dashboard has 12 widgets in 3 full rows
    When the user duplicates widget 1
    Then the dashboard has 13 widgets

  Scenario: Deleting a widget removes the view it owned once editing is done
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user creates a new "Board" view of "Projects" from the widget picker
    When the user deletes widget 1
    Then the dashboard has 0 widgets
    And the view that widget 1 showed still exists in "Projects"
    When the user undoes the last dashboard change
    Then the dashboard has 1 widget
    And widget 1 is titled "Board"
    When the user deletes widget 1
    And the user clicks Done
    Then the view that widget 1 showed no longer exists in "Projects"

  Scenario: Deleting a picked widget removes only its own view
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user adds the "Grid" view of "Projects" from the widget picker
    When the user deletes widget 1
    And the user clicks Done
    Then the "Projects" tab bar shows the "Grid" view
    And the view that widget 1 showed no longer exists in "Projects"

  # They are no tabs, so nobody could delete them later.
  Scenario: Deleting a dashboard tab deletes the views it owned in its database
    Given a "Projects" database with a "Form" view and an empty dashboard in Edit mode
    And the user creates a new "Board" view of "Projects" from the widget picker
    And the user adds the "Form" view of "Projects" from the widget picker
    And the user clicks Done
    When I delete the dashboard view tab
    Then the dashboard view tab is gone
    And no view of "Projects" belongs to the deleted dashboard
    And the source Form and its original Responses grid remain ordinary tabs

  # A copied page can show the very same view, and the deleted dashboard cannot know that.
  Scenario: Deleting a dashboard tab leaves the widgets of a copied page alone
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And a "Tasks" database with a "Grid" view
    And the user creates a new "Board" view of "Projects" from the widget picker
    And the user adds the "Grid" view of "Tasks" from the widget picker
    When the user duplicates the "Projects" database page from the sidebar
    And the user reopens the "Projects" database on the dashboard tab
    And I delete the dashboard view tab
    Then the dashboard view tab is gone
    And no view of "Projects" belongs to the deleted dashboard
    When the user opens the copy of the "Projects" page from the sidebar
    Then the sidebar copy's "Grid" widget shows the rows "Write launch plan, Review, Ship"
    And the "Tasks" tab bar shows only its "Grid" view

  # The Form stays for the same reason, but nobody would notice that it still takes answers.
  Scenario: Deleting a dashboard tab closes the link of its Form in another database
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And a "Tasks" database with a "Form" view
    And the user adds the "Form" view of "Tasks" from the widget picker
    And the user clicks Done
    And I open the share popover
    And I switch the share tier to "public"
    And I copy the share URL from the popover
    And I open the share URL in a fresh anonymous tab
    And the public form body is visible
    When the user reopens the "Projects" database on the dashboard tab
    And I delete the dashboard view tab
    Then the dashboard view tab is gone
    And the public form is closed when somebody opens its link again

  Scenario: Renaming a widget renames its view
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user creates a new "Board" view of "Projects" from the widget picker
    When the user renames widget 1 to "Pipeline board" in its view settings
    Then widget 1 is titled "Pipeline board"
    And the view of widget 1 is named "Pipeline board"
    And the dashboard layout stores no widget title

  Scenario: The picker can browse, search and copy widget views from another dashboard
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user creates a new "Board" view of "Projects" from the widget picker
    And another dashboard of "Projects" owns a "Calendar" view renamed to "Team events" in the folder
    When the user opens the widget picker
    Then the widget picker lists the view of widget 1
    And the widget picker lists the other dashboard's "Team events" view
    When the user searches for and selects the other dashboard's "Team events" view
    Then the dashboard has 2 widgets
    And widget 2 is titled "Team events"
    And the view of widget 2 belongs to the dashboard
    And the "Projects" tab bar does not show the view of widget 2
    When the user deletes widget 2
    And the user clicks Done
    Then the other dashboard still owns its "Team events" view

  Scenario: Opening a widget's own view shows it as the only tab
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user creates a new "Board" view of "Projects" from the widget picker
    When the user clicks Done
    And the user opens the data source of widget 1
    Then the tab bar shows only the view of widget 1

  Scenario: Duplicating a dashboard tab copies picked and newly created widget views
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user adds the "Grid" view of "Projects" from the widget picker
    And the user creates a new "Board" view of "Projects" from the widget picker
    When the user duplicates the dashboard tab
    Then the copied dashboard has 2 widgets
    And widget 1 of the copied dashboard shows a view that belongs to the copied dashboard
    And widget 2 of the copied dashboard shows a view that belongs to the copied dashboard
    And widget 2 of the copied dashboard is titled "Board"

  Scenario: The Form of a duplicated dashboard collects its answers in its own Responses grid
    Given a "Projects" database with a "Form" view and an empty dashboard in Edit mode
    And the user adds the "Form" view of "Projects" from the widget picker
    When the user duplicates the dashboard tab
    Then widget 1 of the copied dashboard shows a view that belongs to the copied dashboard
    And the Form of the copied dashboard has its own Responses grid
    And only the copied Form and its own Responses grid belong to the dashboard

  Scenario: Duplicating a linked dashboard block keeps its widgets
    Given a document with a linked dashboard of "Projects" showing the "Grid" view and a new "Board" view
    When the user duplicates the dashboard block
    Then the copied dashboard block has 2 widgets
    And the copied block's "Grid" widget shows a view that belongs to the copied dashboard
    And the copied block's "Board" widget shows a view that belongs to the copied dashboard

  Scenario: Duplicating a database page points its dashboard at the copy
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And a "Tasks" database with a "Grid" view
    And the user creates a new "Board" view of "Projects" from the widget picker
    And the user adds the "Grid" view of "Tasks" from the widget picker
    Then the view of widget 2 belongs to the dashboard
    When the user duplicates the "Projects" database page from the sidebar
    Then the copied dashboard's "Board" widget shows a view of the copied database
    And the sidebar copy's "Grid" widget shows a view of "Tasks"
    And the copied "Board" view is not a tab of the copied database

  # The server copies pages.
  @cloud-copied-dashboard-views
  Scenario: The dashboard of a copied database page gets its own view of another database
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And a "Tasks" database with a "Grid" view
    And the user adds the "Grid" view of "Tasks" from the widget picker
    When the user duplicates the "Projects" database page from the sidebar
    Then the sidebar copy's "Grid" widget shows its own view of "Tasks"
    And the original dashboard keeps its "Grid" view of "Tasks"
