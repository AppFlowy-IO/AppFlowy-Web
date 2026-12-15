Feature: Row template relation and rollup

  Scenario: A template relation default applies to created rows and the rollup computes
    Given the RowTemplate test app is initialized
    When the RowTemplate user signs in anonymously
    Then the RowTemplate user sees the home page with get started page

    When the user prepares relation and rollup grids for row templates
    And the user creates a row template named "Task Template" with a relation default to "Alpha"
    Then the template editor shows "1 linked rows"
    And the template editor lists the read-only rollup property

    When the user closes the row template editor dialog
    And the user creates a row from the row template named "Task Template"
    Then the newest grid row links "Alpha" with rollup count "1"

  @cloud-template-schedules
  Scenario: A scheduled task links both ends of a relation and shares the original Projects grid
    Given the RowTemplate test app is initialized
    When the RowTemplate user signs in anonymously
    And the user prepares two-way relation and rollup grids for row templates
    And the user creates a row template named "Scheduled task" with a relation default to "Alpha"
    Then the template editor shows "1 linked rows"
    When I add a linked view of Projects to the task template
    And the user closes the row template editor dialog
    And I schedule the template to run this minute
    Then Cloud adds a single task named "Scheduled task"
    When I open Repeat for the template
    And I turn off Repeat
    Then the schedule is cleared
    And another session sees "Scheduled task" linked to Alpha in both grids with a rollup of one

  Scenario: This page binds a template relation to each created or existing task
    Given the RowTemplate test app is initialized
    When the RowTemplate user signs in anonymously
    And I create a Tasks grid with a two-way relation to itself
    And I set the "Weekly review" template to relate to This page
    Then the template still relates to This page when reopened
    When I create a task named "Design review" from "Weekly review"
    And I create a task named "Sprint review" from "Weekly review"
    Then each new task links to itself in both directions
    When I apply the template properties to an existing task
    Then the existing task links to itself in both directions
    And both created tasks still link to themselves after reload

  @cloud-template-self-relations
  Scenario: A scheduled task relates to its own page in both directions
    Given the RowTemplate test app is initialized
    When the RowTemplate user signs in anonymously
    And I create a Tasks grid with a two-way relation to itself
    And I set the "Weekly review" template to relate to This page
    And I schedule the template to run this minute
    Then Cloud adds a single task named "Weekly review"
    When I open Repeat for the template
    And I turn off Repeat
    Then the schedule is cleared
    And the scheduled task links to itself in both directions
