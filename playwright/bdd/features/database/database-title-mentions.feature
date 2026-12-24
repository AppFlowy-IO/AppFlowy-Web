@database-interactions @mentions
Feature: Mention searches in a database title
  Scenario: A cancelled title search leaves a literal at sign alone
    Given I am signed in with a new account
    And I have created a grid page named "Standup"
    When I append " @ 9am daily" to the database heading
    And I leave the database heading
    Then the database heading and sidebar show "Standup @ 9am daily"
    When I append " @missing" to the database heading
    Then the database heading shows the mention picker
    When I cancel the database heading search
    Then the mention panel is hidden
    And the database heading and sidebar show "Standup @ 9am daily"
    When I leave the database heading
    And I reload the database page
    Then the database heading and sidebar show "Standup @ 9am daily"
