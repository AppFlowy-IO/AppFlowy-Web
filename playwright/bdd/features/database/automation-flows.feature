@automation-walkthroughs @automation-flows
Feature: Automations that act on live team records

  Scenario: Route a New Jersey contact only when the phone starts with 732
    Given a directory that sets State for area code 732
    When I enter a 212 number containing 732 and then a 732 number
    Then only the second contact changes to New Jersey

  Scenario: Stamp the start of a book
    Given a reading list with a rule to record when a book is "Reading"
    When I set the book status to "Reading"
    Then Started matches the edit time and Completed stays blank

  Scenario: Preserve the starting date when finishing a book
    Given a reading list with a rule to record when a book is "Finished"
    When I set the book status to "Finished"
    Then Completed matches the edit time and the original Started date survives

  Scenario: Remove just the Planned label when finishing a task
    Given a release task labeled Planned and Urgent
    When I mark the release task Done
    Then only Urgent remains on the finished task

  Scenario: Assign a reviewer on a status change
    Given a task assigned to Sam and a review assignment rule
    When I move the task to Review
    Then Avery replaces Sam on just the reviewed task

  Scenario: Notify the new reviewer after a reassignment
    Given a task assigned to Sam and an ordered handoff rule
    When I move the task to Review
    Then the message reaches Avery after the assignment changes

  Scenario: Add a blog writer without losing a contributor
    Given an editorial task assigned to Sam
    When I change the title to include blog
    Then Avery joins Sam as a contributor on that task

  Scenario: Give each new course an enrollment checkmark
    Given a catalog with three previous courses
    When I add a course called Color Theory
    Then only Color Theory is enrolled

  Scenario: Set the deadline a week after a task is added
    Given the planner sets new deadlines seven days after intake
    When I add a task called Review invoices
    Then the due date is exactly seven days after the event time

  Scenario: Double the estimate on a new record
    Given estimates on new records use twice their input points
    When I duplicate the three point task
    Then the copy has six points and the original still has three

  Scenario: Acknowledge a new task with its actual title and intake date
    Given an intake notification that includes the title and event date
    When I duplicate an intake task
    Then the inbox message includes the title and the date of that run

  Scenario: Notify a named member when a task is deleted
    Given a removal alert and three pending tasks
    When I delete the first pending task
    Then the deleted task is gone and the member receives its removal alert

  Scenario: Notify only when the estimate equals a fractional value
    Given an estimate alert for exactly 1.5 points
    When I replace two points with 1.5
    Then the fractional estimate triggers one inbox alert

  Scenario: Notify assignees about changed deadlines
    Given an assigned task with a written due date
    When I enter a revised deadline
    Then the assignee receives the deadline change notice

  Scenario: Set a date before sending the confirmation
    Given a new task rule with a message before the date assignment
    When I move the date action up and create a task
    Then the created task has the event date and I receive the confirmation

  Scenario Outline: Archive a task and <outcome>
    Given an archive rule that will <outcome>
    When I duplicate the budget review task
    Then only one new archive record has the copied title and <outcome>

    Examples:
      | outcome                  |
      | keep its notes blank      |
      | annotate the new copy     |

  Scenario Outline: Edit <selection> in another database
    Given an editing rule targeting <selection>
    When I duplicate the budget review task
    Then exactly <selection> have the new review note

    Examples:
      | selection             |
      | titles with Draft     |
      | Design or Artwork     |
      | all rows I confirmed  |
      | one specific row      |

  Scenario: Flag linked tasks when a parent is created
    Given a parent with two linked tasks and a rule to flag them
    When I duplicate the parent with its linked subtasks
    Then only the two linked tasks receive the review note

  Scenario: Complete two linked tasks when their parent is done
    Given a parent with two linked tasks and a rule to complete them
    When I move the parent to "Done"
    Then the two linked tasks show "Done" and the unrelated task is unchanged

  Scenario: Route a new Engineering candidate to an interviewer
    Given a hiring rule with Engineering as its team condition
    When I duplicate an Engineering application
    Then the new candidate is pending review and the assigned interviewer receives the alert

  Scenario: Invite the team to a kickoff meeting when planning starts
    Given a project and a rule to create a kickoff meeting in Auckland time
    When I move the project to Planning
    Then a dated meeting includes both teammates and the message identifies that meeting

  Scenario: Send the resolution time to a ticket submitter
    Given a ticket opened three days ago with an elapsed time rule
    When I resolve the ticket
    Then the submitter receives the same duration by email and in the inbox

  Scenario: Only changes inside the selected database view trigger a notification
    Given an estimate rule limited to the open issues view
    When I revise a hidden issue and then change a visible estimate
    Then only the visible issue generates a message
