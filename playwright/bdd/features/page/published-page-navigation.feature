@published-page-navigation
Feature: Navigation between published pages
  Readers can retrace their steps using browser history or return to a parent
  document using the breadcrumbs above a published database.

  Background:
    Given a published guide with a nested database and a separate reference document

  Scenario: Browser Back and Forward retrace a published sidebar click
    Given I open the published guide
    When I select the reference document in the published sidebar
    Then I see the published reference document
    When I go back in the browser history
    Then I see the published guide
    When I go forward in the browser history
    Then I see the published reference document
    And the published site has not reloaded

  Scenario: A selected database tab does not override the parent breadcrumb
    Given I open the published database with its grid tab selected
    When I click the guide in the published breadcrumbs
    Then I see the published guide

  Scenario: A page that answers slowly does not undo browser Back
    Given I open the published guide
    And the published database answers slowly
    When I select the reference document in the published sidebar
    Then I see the published reference document
    When I select the database in the published sidebar
    And I go back in the browser history
    And the published database answers at last
    Then I see the published guide

  Scenario: Selecting the database that is already open adds no history entry
    Given I open the published guide
    And I open the published database without naming a tab
    When I select the database in the published sidebar
    Then I see the grid tab of the published database
    When I go back in the browser history
    Then I see the published guide
