@automation-walkthroughs @automation-management
Feature: Manage task reminders and inspect the outcome in Cloud
  A project lead needs to see which task triggered a reminder and keep the
  correct rule active when schedules, permissions or plans change.

  Scenario: 44 Run a reminder on one specific task
    Given a task list for walkthrough 44
    When I save and run a manual reminder on the first task
    Then the first task has one successful run and its message in my Inbox

  Scenario: 45 Check the notification count and the row in run history
    Given a task list for walkthrough 45
    When I save and run a manual reminder on the first task
    Then history links the queued run to one delivered notification
    And the second task has no such rule

  Scenario: 24 Duplicate a rule and customize a disabled copy
    Given a task list for walkthrough 24
    And an active review reminder
    When I duplicate it and change the copy to a design reminder
    Then only the original can run and it still sends the original message

  Scenario: 25 Pause and resume a reminder without losing its configuration
    Given a task list for walkthrough 25
    And an active review reminder
    When I pause it and try to run the disabled reminder
    Then I can resume it and send the saved message to the first task

  Scenario: 26 Delete a saved automation after reviewing its last run
    Given a task list for walkthrough 26
    And an active review reminder
    When I check its last successful run and confirm deletion by name
    Then the list stays empty after reopening and Cloud rejects the old rule

  Scenario: 27 Recover a draft after another session saves changes
    Given a task list for walkthrough 27
    And an active review reminder
    When I save a stale deadline while a second session changes the reminder
    Then I can reload the saved version and run the merged reminder

  Scenario Outline: <id> Send a <cadence> reminder without editing a row
    Given a task list for walkthrough <id>
    When I save a <cadence> reminder for a fixed workspace member
    And I choose a local start time and save its calendar
    Then the calendar sends one notification without a source row
    And reopening the schedule shows the next <cadence> occurrence

    Examples:
      | id | cadence   |
      | 21 | weekly    |
      | 63 | daily     |
      | 64 | quarterly |
      | 65 | yearly    |

  Scenario: 32 A guest with edit access sets up one shared task
    Given a guest can edit a shared task list
    When I save and run a manual reminder on the first task
    Then history links the queued run to one delivered notification
    And the second task has no such rule
    And the guest cannot manage database-wide automations

  Scenario: 33 Repair a failed row reminder from the Inbox
    Given a task list for walkthrough 33
    And a reminder to notify the assignee of a renamed task
    When I delete the Assignee property and rename the task
    Then a failure notification opens the disabled row rule
    When I notify the editor instead and enable the reminder again
    Then another edit succeeds and history preserves both outcomes

  Scenario: 43 Control outgoing webhooks for the workspace
    Given a task list for walkthrough 43
    And an unused webhook endpoint registered by the owner
    When I switch off outgoing automation webhooks
    Then webhook actions disappear and the server rejects a new rule
    When I allow outgoing automation webhooks again
    Then I can save the same disabled webhook rule

  Scenario: 05 Any of two events can trigger a reminder
    Given a task list for walkthrough 5
    And a rule watching any due date change or a move to Ready for review
    When I edit one due date and set another task to Ready for review
    Then history and my Inbox show a separate notification for each task

  Scenario: 06 All watched properties must change on the same task
    Given a task list for walkthrough 6
    And a rule requiring changes to both Due and Points
    When I change only the estimate of the second task
    And I revise the first task's due date and points together
    Then only the first task sends a revised plan notification

  Scenario: 42 A single rule covers new tasks and ownership changes
    Given a task list for walkthrough 42
    And a rule watching new tasks and changes of Assignee
    When I add a task and assign the first task to myself
    Then each trigger sends a notification and a title edit sends none
