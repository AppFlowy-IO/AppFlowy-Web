@conditional-color @dashboard-template-2 @cloud
Feature: Conditional color on a phone

  # More use cases, with their sources, are in conditional-color.feature. The rules are the same
  # here; only their settings look different: a narrow window shows them in a sheet.

  Background:
    Given a workspace for the "Conditional color" use case

  # "For example, maybe you want all overdue tasks in a task database to be shown in red."
  Scenario: Overdue tasks stand out in a narrow window
    Given a "Tasks" database with these properties:
      | property | type   | options                        |
      | Due      | Date   |                                |
      | Status   | Select | Not started, In progress, Done |
    And "Tasks" has these rows:
      | Name             | Due       | Status      |
      | Send the invoice | today - 1 | In progress |
      | Book the venue   | today - 3 | Done        |
      | Write the agenda | today     | Not started |
      | Order the badges | today + 2 | Not started |
    When I open the page "Tasks" from the sidebar
    And the window is 390 by 844 pixels
    And I open the color rules of the current view
    And I add a color rule for the property "Due"
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row              | color    |
      | Send the invoice | Camellia |
      | Book the venue   | Camellia |
      | Write the agenda |          |
      | Order the badges |          |

    When I open the color rules of the current view
    And I add these color rules:
      | property | condition | value | color   |
      | Status   | Is        | Done  | Default |
    And I move the color rule for "Status" to the top
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row              | color    |
      | Send the invoice | Camellia |
      | Book the venue   |          |
      | Write the agenda |          |
      | Order the badges |          |

    # Only the date gets the color now, also after the page was closed.
    When I open the color rules of the current view
    And I give the color rule for "Due" the color "Papaya"
    And I apply the color rule for "Due" to "This property"
    And I close the settings
    And I reload the database page
    Then the "Grid" shows these rule colors:
      | row              | color | Due    |
      | Send the invoice |       | Papaya |
      | Book the venue   |       |        |
      | Write the agenda |       |        |
      | Order the badges |       |        |

  Scenario: Cards have the color of their priority in a narrow window
    Given a "Launch" database with these properties:
      | property | type   | options            |
      | Sprint   | Select | Sprint 1, Sprint 2 |
      | Priority | Select | P3, P2, P0, P1     |
    And "Launch" has these rows:
      | Name               | Sprint   | Priority |
      | Fix the checkout   |          | P0       |
      | Translate the page |          | P1       |
      | Record a demo      |          | P2       |
      | Collect quotes     |          |          |
      | Plan the event     | Sprint 1 | P1       |
    And "Launch" has these views:
      | view    | layout | settings          |
      | Backlog | Board  | grouped by Sprint |
    When I open the page "Launch" from the sidebar
    And I switch to the "Backlog" view tab
    And the window is 390 by 844 pixels
    And I open the color rules of the current view
    And I add a color rule for the property "Priority"
    And I close the settings
    Then the "Board" shows these rule colors:
      | row                | color    |
      | Fix the checkout   | Camellia |
      | Translate the page | Papaya   |
      | Record a demo      | Lilac    |
      | Collect quotes     |          |

    When I open the color rules of the current view
    And I turn off "Match option" of the color rule for "Priority"
    And I give the color rule for "Priority" the color "Azure"
    And I set the condition of the color rule for "Priority" to "Is"
    And I compare the color rule for "Priority" with "P0"
    And I close the settings
    Then the "Board" shows these rule colors:
      | row                | color |
      | Fix the checkout   | Azure |
      | Translate the page |       |
      | Record a demo      |       |
      | Collect quotes     |       |

  # Databases can only be read in the browser of a phone, so there are no settings.
  Scenario: The browser of a phone shows the colors without their settings
    Given a "Tasks" database with these properties:
      | property | type | options |
      | Due      | Date |         |
    And "Tasks" has these rows:
      | Name             | Due       |
      | Send the invoice | today - 1 |
      | Write the agenda | today     |
    When I open the page "Tasks" from the sidebar
    And I open the color rules of the current view
    And I add a color rule for the property "Due"
    And I close the settings
    And I open the page in the browser of a phone
    Then the "Grid" shows these rule colors:
      | row              | color    |
      | Send the invoice | Camellia |
      | Write the agenda |          |
    And I am not offered the color rules

  # There, a calendar lists the events of a day.
  Scenario: The agenda of a phone shows the colors of its events
    Given a "Tasks" database with these properties:
      | property | type   | options                        |
      | Due      | Date   |                                |
      | Status   | Select | Not started, In progress, Done |
    And "Tasks" has these rows:
      | Name             | Due   | Status      |
      | Write the agenda | today | Not started |
      | Book the venue   | today | Done        |
      | Call the printer | today |             |
    And "Tasks" has these views:
      | view      | layout   | settings |
      | Deadlines | Calendar | by Due   |
    When I open the page "Tasks" from the sidebar
    And I switch to the "Deadlines" view tab
    And I open the color rules of the current view
    And I add a color rule for the property "Status"
    And I close the settings
    And I open the page in the browser of a phone
    Then the "Agenda" shows these rule colors:
      | row              | color    |
      | Write the agenda | Mauve    |
      | Book the venue   | Camellia |
      | Call the printer |          |
