@conditional-color @dashboard-template-2 @cloud
Feature: Conditional color while people work in a table

  # These scenarios are about other people, and about many rows.

  Background:
    Given a workspace for the "Conditional color" use case

  # "To apply conditional color to database pages, you must have Can edit content access, Can edit
  # access, or Full access to that database." https://www.notion.com/help/database-properties
  # The page does not say what others see meanwhile. In AppFlowy their page and open settings follow.
  @timeout:240000
  Scenario: A teammate changes the rules while the page is open
    Given a teammate who can edit the "Conditional color" space
    And a "Tasks" database with these properties:
      | property | type   | options                        |
      | Status   | Select | Not started, In progress, Done |
      | Priority | Select | Low, High                      |
      | Area     | Select | Web, Mobile                    |
    And "Tasks" has these rows:
      | Name             | Status      | Priority | Area |
      | Send the invoice | In progress | High     |      |
      | Book the venue   | Done        | High     |      |
      | Write the agenda | Not started | Low      |      |
      | Order the badges |             |          | Web  |
      | Collect ideas    |             |          |      |
    When I open the page "Tasks" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property | condition | value | color    |
      | Priority | Is        | High  | Camellia |
    And the teammate opens the page "Tasks"
    Then the teammate sees these rule colors in the "Grid":
      | row              | color    |
      | Send the invoice | Camellia |
      | Book the venue   | Camellia |
      | Write the agenda |          |
    When the teammate opens the color rules of the current view
    And the teammate adds these color rules:
      | property | condition | value | color |
      | Status   | Is        | Done  | Grass |
    Then my open settings show these color rules:
      | property | condition | color    |
      | Priority | Is High   | Camellia |
      | Status   | Is Done   | Grass    |
    And the "Grid" shows these rule colors:
      | row              | color    |
      | Send the invoice | Camellia |
      | Book the venue   | Camellia |
    When the teammate moves the color rule for "Status" to the top
    Then my open settings show these color rules:
      | property | condition | color    |
      | Status   | Is Done   | Grass    |
      | Priority | Is High   | Camellia |
    And the "Grid" shows these rule colors:
      | row              | color    |
      | Send the invoice | Camellia |
      | Book the venue   | Grass    |
    When the teammate gives the color rule for "Status" the color "Azure"
    And the teammate deletes the color rule for "Priority"
    Then my open settings show these color rules:
      | property | condition | color |
      | Status   | Is Done   | Azure |
    And the "Grid" shows these rule colors:
      | row              | color |
      | Send the invoice |       |
      | Book the venue   | Azure |

    # Both add a rule at the same time.
    When the teammate and I add color rules for "Priority" and "Area" at the same time
    Then the teammate and I have the same color rules for "Status, Priority, Area"
    And the "Grid" shows these rule colors:
      | row              | color |
      | Send the invoice | Lilac |
      | Book the venue   | Azure |
      | Write the agenda | Mauve |
      | Order the badges | Mauve |
      | Collect ideas    |       |
    And the teammate sees these rule colors in the "Grid":
      | row              | color |
      | Send the invoice | Lilac |
      | Book the venue   | Azure |
      | Write the agenda | Mauve |
      | Order the badges | Mauve |
      | Collect ideas    |       |

  # No guide speaks about this.
  Scenario: Rows further down a long table have their color when somebody scrolls to them
    Given a "Orders" database with these properties:
      | property | type   | options             |
      | Status   | Select | Open, Paid, Overdue |
    And "Orders" has the rows "Order 001" to "Order 230", with these values:
      | Name      | Status  |
      | Order 003 | Overdue |
      | Order 005 | Paid    |
      | Order 227 | Paid    |
      | Order 228 | Overdue |
    When I open the page "Orders" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property | condition | value   | color    |
      | Status   | Is        | Overdue | Camellia |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row       | color    |
      | Order 003 | Camellia |
      | Order 005 |          |
    When I scroll down to the row "Order 228"
    Then the "Grid" shows these rule colors:
      | row       | color    |
      | Order 227 |          |
      | Order 228 | Camellia |
    When I change the "Status" of "Order 227" to "Overdue" in the open grid
    Then the "Grid" shows these rule colors:
      | row       | color    |
      | Order 227 | Camellia |
      | Order 228 | Camellia |

    # The rows at the top have their colors again.
    When I scroll up to the row "Order 003"
    Then the "Grid" shows these rule colors:
      | row       | color    |
      | Order 003 | Camellia |
      | Order 005 |          |
    When I change the "Status" of "Order 005" to "Overdue" in the open grid
    And I change the "Status" of "Order 003" to "Paid" in the open grid
    Then the "Grid" shows these rule colors:
      | row       | color    |
      | Order 003 |          |
      | Order 005 | Camellia |
