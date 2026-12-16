Feature: Author templates without leaving the row
  Background:
    Given the RowTemplate test app is initialized
    When the RowTemplate user signs in anonymously

  Scenario: Create the first template on a blank page and keep the page unchanged
    Given a titled page with an empty body in a database without templates
    When I create "Review" with "Discuss priorities" from the blank page
    Then the page is unchanged and offers "Review" and New template
    When I choose "Review" from the suggestions on the page
    Then the page contains "Discuss priorities" and retains its title
    And the template suggestions disappear

  Scenario: Create a second template and define text and relation properties in its editor
    Given I have a grid with a template called "Weekly review" containing "Priorities"
    When I open a page with a title and an empty body
    And I start a new template called "Project review" from the blank page
    And I add a "Team" text property with "Design" in the template editor
    And I add a relation to This row in the template editor
    And the user closes the row template editor dialog
    Then the page is unchanged and offers "Project review" and New template
    And the new fields are empty on the original row
    When I reload the grid and reopen the "Project review" template
    Then the template still has "Design" and a relation to This row
    When the user creates a row from the row template named "Project review"
    Then only the new row has "Design" and a link to itself
    And the original template still contains only "Priorities"

  Scenario Outline: Closing a template preserves an active text property
    Given I have a grid with a template called "Weekly review" containing "Priorities"
    When I type "Design" into a new text property and close with "<dismissal>" without leaving the field
    And I reload the grid and reopen the "Weekly review" template
    Then the reopened template has "Design" in its Team property

    Examples:
      | dismissal |
      | Escape    |
      | backdrop  |
