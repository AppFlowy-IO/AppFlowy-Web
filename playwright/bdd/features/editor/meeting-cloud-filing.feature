@meeting-cloud @meeting-filing
Feature: Save and file AI meeting notes across devices
  Background:
    Given a new meeting workspace on current Cloud

  Scenario: A stale Web edit cannot overwrite another device's meeting preferences
    Given I have opened the signed-in workspace's meeting preferences
    When I save meeting preferences with speaker identification off
    Then the saved speaker preference survives reopening Web settings
    When I turn speaker identification back on without saving
    And another device changes the default meeting language to Korean
    And I submit the older meeting preferences from Web
    Then Web offers to reload the newer meeting settings and Cloud keeps the other device's changes
    And reloading meeting preferences shows Korean with speaker identification off

  Scenario: A calendar reminder files meeting notes in a real database row
    Given the workspace has a meeting grid and a scheduled Google Meet
    When I choose that grid as the default meeting destination in Web
    Then Cloud stores the concrete meeting grid tab as the destination
    When I start the scheduled meeting from its Web reminder
    Then Cloud contains one new titled row in that grid with the meeting block and attendee notes

  Scenario: A member can override and restore the optional workspace meeting database
    Given the owner assigned an optional workspace meeting database
    Then the member sees the inherited database without owner controls
    When the member creates a new meeting
    Then the new note is saved only in the workspace database
    When the member saves a personal meeting database
    And the member creates a new meeting
    Then the new note is saved only in the personal database
    When the member switches back to the workspace default
    And the member creates a new meeting
    Then the new note is saved only in the workspace database

  Scenario: Changing the optional workspace database resets the member's earlier choice
    Given the owner assigned an optional workspace meeting database
    When the member saves a personal meeting database
    And the owner replaces the optional workspace meeting database
    Then the member inherits the replacement database and can still choose a destination
    When the member creates a new meeting
    Then the new note is saved only in the workspace database

  Scenario: Requiring the same workspace database resets a member's saved override
    Given the owner assigned an optional workspace meeting database
    When the member saves a personal meeting database
    And the owner requires the assigned meeting database
    Then the member sees the required database without a destination or rule picker
    When the member creates a new meeting
    Then the new note is saved only in the workspace database

  Scenario: Requiring a private database does not give members edit access
    Given the owner required a meeting database inaccessible to the member
    When the member tries to create a new meeting
    Then Web reports a filing error without creating a row or falling back
