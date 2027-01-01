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
