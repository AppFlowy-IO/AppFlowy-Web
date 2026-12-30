@conditional-color @dashboard-template-2 @cloud
Feature: Conditional color where a database can only be read

  A published page and an earlier version show the colors of their own rules. Nobody can change the
  rules there.

  Background:
    Given a workspace for the "Conditional color" use case

  Scenario: Visitors of a published page see the colors, but not the rules
    Given a "Roadmap" database with these properties:
      | property | type    | options                  |
      | Team     | Select  | Web, Mobile, Cloud       |
      | Launch   | Date    |                          |
      | Overdue  | Formula | prop("Launch") < today() |
    And "Roadmap" has these rows:
      | Name          | Team   | Launch    |
      | Dark mode     | Web    | today - 3 |
      | Offline pages | Mobile | today + 3 |
      | Faster search | Cloud  |           |
    When I open the page "Roadmap" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property | condition | value  | color    | apply to      |
      | Overdue  |           |        | Papaya   | This property |
      | Launch   | Is before | Today  | Camellia | This property |
      | Team     | Is        | Mobile | Jade     | Entire row    |
    And I close the settings
    And I publish the page and a visitor opens it
    Then the visitor sees these rule colors in the "Grid":
      | row           | color | Launch   | Overdue |
      | Dark mode     |       | Camellia | Papaya  |
      | Offline pages | Jade  | Jade     | Jade    |
      | Faster search |       |          |         |
    And the visitor is not offered the color rules

  # "If you can only view or comment on a database, you can see color for database pages but can’t
  # edit any color settings." https://www.notion.com/help/database-properties
  # The guide scenario of the missed meetings has somebody who can only view.
  Scenario: Somebody who may only comment sees the colors, but not the rules
    Given a teammate who can only view and comment on the "Conditional color" space
    And a "Roadmap" database with these properties:
      | property | type   | options            |
      | Team     | Select | Web, Mobile, Cloud |
    And "Roadmap" has these rows:
      | Name          | Team   |
      | Dark mode     | Web    |
      | Offline pages | Mobile |
      | Faster search |        |
    When I open the page "Roadmap" from the sidebar
    And I open the color rules of the current view
    And I add a color rule for the property "Team"
    And I close the settings
    And the teammate opens the page "Roadmap"
    Then the teammate sees these rule colors in the "Grid":
      | row           | color |
      | Dark mode     | Mauve |
      | Offline pages | Lilac |
      | Faster search |       |
    And the teammate is not offered the color rules

  Scenario: An earlier version shows the colors of the rules it had
    Given a "Roadmap" database with these properties:
      | property | type   | options            |
      | Team     | Select | Web, Mobile, Cloud |
    And "Roadmap" has these rows:
      | Name          | Team   |
      | Dark mode     | Web    |
      | Offline pages | Mobile |
      | Faster search | Cloud  |
    When I open the page "Roadmap" from the sidebar
    And I open the color rules of the current view
    And I add a color rule for the property "Team"
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row           | color    |
      | Dark mode     | Mauve    |
      | Offline pages | Lilac    |
      | Faster search | Camellia |
    Given a version of the "Roadmap" database has been saved
    When I open the color rules of the current view
    And I delete the color rule for "Team"
    And I add these color rules:
      | property | condition | value | color |
      | Team     | Is        | Web   | Grass |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row           | color |
      | Dark mode     | Grass |
      | Offline pages |       |
    When I look at the saved version of the "Roadmap" database
    Then the saved version shows these rule colors in the "Grid":
      | row           | color    |
      | Dark mode     | Mauve    |
      | Offline pages | Lilac    |
      | Faster search | Camellia |
    When I bring the saved version back
    Then the "Grid" shows these rule colors:
      | row           | color    |
      | Dark mode     | Mauve    |
      | Offline pages | Lilac    |
      | Faster search | Camellia |
