Feature: Editing the title of a new database page
  Background:
    Given I am signed in for side peek testing
    And I have created a grid named "New pages" with rows "Amber, Birch, Cedar"

  Scenario: Creating a second page reuses the side peek and focuses its own title
    When I click New page below the grid rows
    Then the peek is open in side mode
    And the new row title is empty and focused
    When I type "Dahlia" without clicking the title
    Then the peek shows the title "Dahlia"
    When I click New page below the grid rows
    Then the peek is open in side mode
    And the new row title is empty and focused
    When I type "Elm" without clicking the title
    Then the peek shows the title "Elm"
    When I close the peek with the close button
    Then the visible rows are "Amber, Birch, Cedar, Dahlia, Elm"
    When I reload the database page
    Then the visible rows are "Amber, Birch, Cedar, Dahlia, Elm"

  Scenario: A filtered grid opens the new page even before its title matches
    When I filter the grid where "Name" contains "Amber"
    Then the visible rows are "Amber"
    When I click New page below the grid rows
    Then the peek is open in side mode
    And the new row title is empty and focused
    When I type "Amber follow-up" without clicking the title
    Then the peek shows the title "Amber follow-up"
    When I close the peek with the close button
    Then the visible rows are "Amber, Amber follow-up"

  Scenario: Keyboard creation keeps title focus when a narrow window requires center peek
    When I set the viewport to 900x900
    And I press Enter on New page below the grid rows
    Then the peek is open in center mode
    And the new row title is empty and focused
    When I type "Dahlia" without clicking the title
    Then the peek shows the title "Dahlia"

  Scenario: The toolbar opens a new page on the side without changing how existing rows open
    Given the grid opens existing rows in center peek
    When I click New in the database toolbar
    Then the peek is open in side mode
    And the new row title is empty and focused
    When I type "Dahlia" without clicking the title
    Then the peek shows the title "Dahlia"
    When I close the peek with the close button
    And I open the row "Dahlia" in the peek from the grid
    Then the peek is open in center mode showing "Dahlia"

  Scenario: The Gallery New page tile opens the new card for immediate typing
    When I open a new Gallery view of the database
    And I click the Gallery New page tile
    Then the peek is open in side mode
    And the new row title is empty and focused
    When I type "Dahlia" without clicking the title
    Then the peek shows the title "Dahlia"
    When I close the peek with the close button
    Then the visible rows are "Amber, Birch, Cedar, Dahlia"

  Scenario Outline: Creating a page from the List group <control> focuses its title
    Given the row "Amber" has the option "Design" in its "Type" property
    When I open a new List view of the database
    And I group the List by the Type field
    And I add a row from List group "Design" <control>
    Then the peek is open in side mode
    And the new row title is empty and focused
    When I type "Dahlia" without clicking the title
    Then the peek shows the title "Dahlia"
    And the "Type" property in the peek shows "Design"
    When I close the peek with the close button
    Then List group "Design" has one more row

    Examples:
      | control |
      | header  |
      | footer  |
