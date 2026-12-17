@dashboard @cloud
Feature: Link an existing dashboard into a document
  `/Linked Dashboard` lists each database's dashboards beneath it. Picking a
  dashboard gives the document its own dashboard that starts with a copy of
  the picked one: the same widgets, arrangement and global filters. The
  widgets show the same views and rows; widget views the dashboard owns are
  copied; arranging either dashboard afterwards leaves the other unchanged.
  Picking the database itself still starts an empty dashboard. Until the
  dashboard is there, the document shows a loading block in its place.

  Scenario: A linked dashboard starts with a copy of the picked dashboard's widgets
    Given the dashboard fixture workspace is ready
    And I added a dashboard to "Projects"
    And the dashboard has these widgets:
      | row | widget        |
      | 1   | Projects Grid |
      | 1   | Tasks Grid    |
    And I am editing a new document in the fixture workspace
    When I open the linked dashboard picker and search for "Projects"
    Then the picker lists the dashboard of "Projects" under the database
    When I pick the dashboard of "Projects" in the picker
    Then the document's dashboard shows the widgets "Projects Grid, Tasks Grid"
    And the document's dashboard is in View mode
    When I reload the document
    Then the document's dashboard shows the widgets "Projects Grid, Tasks Grid"
    When I delete widget 2 of the document's dashboard
    Then the document's dashboard shows the widgets "Projects Grid"
    And the "Projects" dashboard still shows the widgets "Projects Grid, Tasks Grid"

  Scenario: Picking the database of an existing dashboard still starts an empty dashboard
    Given the dashboard fixture workspace is ready
    And I added a dashboard to "Projects"
    And the dashboard has these widgets:
      | row | widget        |
      | 1   | Projects Grid |
    And I am editing a new document in the fixture workspace
    When I open the linked dashboard picker and search for "Projects"
    And I pick the "Projects" database in the picker
    Then the document contains a dashboard block titled "View of Projects"
    And the document's dashboard is empty in Edit mode

  Scenario: A dashboard made with /dashboard in another document can be linked
    Given the dashboard fixture workspace is ready
    And I am editing a new document in the fixture workspace
    And the document has a new dashboard from the slash menu showing the "Projects Grid" widget
    And I am editing a new document in the fixture workspace
    When I open the linked dashboard picker and search for "New Database"
    Then the picker lists that dashboard under "New Database"
    When I pick that dashboard in the picker
    Then the document's dashboard shows the widgets "Projects Grid"
    And the document's dashboard is in View mode

  # The same scenario on desktop: `dashboard_linked_existing_cloud.feature`. A
  # copy is a request per view the widgets own, so the document shows a loading
  # block where the dashboard will be until it is there.
  Scenario: Linking an existing dashboard copies the views its widgets own
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    # The picker names a new view after its kind, and calls a Grid "Table".
    And the user creates a new "Gallery" view of "Projects" from the widget picker
    And the user creates a new "Grid" view of "Projects" from the widget picker
    And the user adds the "Grid" view of "Projects" from the widget picker
    When the user links the dashboard of "Projects" in a new document
    Then the document shows a loading block in place of the linked dashboard
    And the document shows a linked copy of the dashboard of "Projects"
    And the copied dashboard has 3 widgets
    And widget 1 of the copied dashboard shows a view that belongs to the copied dashboard
    And widget 1 of the copied dashboard is titled "Gallery"
    And widget 2 of the copied dashboard shows a view that belongs to the copied dashboard
    And widget 2 of the copied dashboard is titled "Table"
    And widget 3 of the copied dashboard shows the "Grid" view of "Projects"
    # What the document shows, widget by widget.
    And the document's dashboard has 3 widgets
    And the document's dashboard is in View mode
    And widget 1 of the document's dashboard is titled "Gallery"
    And widget 1 of the document's dashboard renders a "Gallery" view
    And widget 1 of the document's dashboard renders the gallery cards "Website launch, Mobile app, API cleanup"
    And widget 2 of the document's dashboard is titled "Table"
    And widget 2 of the document's dashboard renders a "Grid" view
    And widget 2 of the document's dashboard shows the rows in order "Website launch, Mobile app, API cleanup"
    And widget 3 of the document's dashboard is titled "Grid"
    And widget 3 of the document's dashboard renders a "Grid" view
    And widget 3 of the document's dashboard shows the rows in order "Website launch, Mobile app, API cleanup"

  # As on desktop (`database_block_loading_insertion_test.dart`): a loading
  # block that is gone when the dashboard is made does not stop the dashboard,
  # which is put where it was asked for, and nothing is reported.
  Scenario: A linked dashboard still arrives when its loading block was undone
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user adds the "Grid" view of "Projects" from the widget picker
    When the user links the dashboard of "Projects" in a new document
    And the user undoes the loading block while the dashboard is still being copied
    Then the document shows the linked dashboard where its loading block was
    And no error toast is shown
    And the document's dashboard has 1 widgets
    And the document's dashboard is in View mode
    And widget 1 of the document's dashboard is titled "Grid"
    And widget 1 of the document's dashboard renders a "Grid" view
    And widget 1 of the document's dashboard shows the rows in order "Website launch, Mobile app, API cleanup"

  # The hosted service refuses a new chart that has no id of the client's, and
  # is busy while it still saves the view that was copied before the chart.
  Scenario: A linked dashboard gets its own copy of a chart
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user creates a new "Gallery" view of "Projects" from the widget picker
    And the user creates a new "Chart" view of "Projects" from the widget picker
    And the server treats a copied chart as the hosted service does
    When the user links the dashboard of "Projects" in a new document
    Then the document shows a loading block in place of the linked dashboard
    And the document shows a linked copy of the dashboard of "Projects"
    And no error toast is shown
    And the copied dashboard has 2 widgets
    And widget 2 of the copied dashboard shows a view that belongs to the copied dashboard
    And widget 2 of the copied dashboard is titled "Chart"
    And the document's dashboard has 2 widgets
    And widget 1 of the document's dashboard renders a "Gallery" view
    And widget 2 of the document's dashboard is titled "Chart"
    And widget 2 of the document's dashboard renders a "Chart" view

  Scenario: A chart that cannot be copied is named, with the reason
    Given a "Projects" database with a "Grid" view and an empty dashboard in Edit mode
    And the user creates a new "Chart" view of "Projects" from the widget picker
    And the server refuses to copy a chart
    When the user links the dashboard of "Projects" in a new document
    Then the document shows a loading block in place of the linked dashboard
    And an error says that the "Chart" widget could not be copied, because "The server refused the request (error 1008)."
    And the document has no dashboard
    When the user copies the details of the error
    Then the clipboard holds the error code without the server diagnostic
