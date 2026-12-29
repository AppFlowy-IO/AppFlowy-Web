@automation-walkthroughs @automation-deliveries
Feature: A database change reaches the intended audience
  These scenarios use a private local Cloud with Mailpit and a loopback HTTPS receiver.
  The provider credentials and the Slack channel directory belong to this test installation.

  Background:
    Given a task grid on the isolated delivery server

  Scenario: 04 Announce newly created tasks in Slack
    When I announce new tasks to the triage Slack channel
    And I create a task named "Review the spring brief"
    Then the triage channel receives exactly one announcement

  Scenario: 15 Email a workspace member
    When I choose a workspace coordinator for new task emails
    And I create a task named "Assign the copy review"
    Then the coordinator receives the assignment request by SMTP

  Scenario: 16 Send mail from a connected Gmail account
    When I address a new task update to the project lead
    And I create a task named "Review the launch checklist"
    Then the connected Gmail account sends one private update

  Scenario: 17 Set copies, blind copies, sender and replies
    When I address an intake summary to the lead, team and archive
    And I create a task named "Review the interview request"
    Then Gmail receives all three addresses and the shared reply inbox

  Scenario: 18 Email the assignee and copy the editor
    When I configure Gmail to follow the person on each task
    And I request review of a teammate's assigned task
    Then Gmail addresses the assignee and copies the editor

  Scenario: 19 Send selected task properties
    When I select just the task name and points for the intake webhook
    And I approve a task with confidential notes
    Then the signed intake request contains only the two selected properties

  Scenario: 20 Register a new webhook with a custom header
    When I register a signed archive endpoint with an editorial header
    And I create a task named "Archive the brief"
    Then the archive receives a signed request with the editorial header

  Scenario: 37 Rotate the signing secret
    When I replace the signing secret of the intake endpoint
    And I create a task named "Sign off on artwork"
    Then only the replacement secret authenticates the new request

  Scenario: 38 Retire a webhook endpoint
    When I delete the intake endpoint used by the task rule
    And I create a task named "Retired intake check"
    Then the saved rule cannot send to the retired endpoint

  Scenario: 59 Announce a closed sale without exposing the deal name
    When I set up a closing date, publication webhook and internal Slack message
    And I close the sale
    Then the deal is dated, only the final copy is published and Slack gets the name

  Scenario: 60 Triage an urgent public form submission
    When I configure an urgent intake rule to assign, email and post to Slack
    And a visitor submits a routine request and an urgent request
    Then only the urgent submission reaches the assignee and the triage channel

  Scenario: 70 Send a fixed webhook message
    When I choose a simple message for the intake webhook
    And I create a task named "Schedule the kick-off"
    Then the intake receiver gets a signed message without row properties
