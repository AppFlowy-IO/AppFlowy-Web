@automation-walkthroughs
Feature: Run a saved database workflow from a Button
  Each grid contains three rows. The other two records must stay unchanged.
  The history entry must identify the selected row and the click's request ID.

  Scenario: 28 - Confirm a Button action before sending a summary
    Given Button example 28 opens "Editorial review"
    When I click "Request review" on "Launch announcement"
    And I approve "Send the review summary?" only after checking that no run has started
    Then the completed Button offers the review link and sends one summary

  Scenario: 29 - Retry a Button safely after losing the response
    Given Button example 29 opens "Review requests"
    When the response is lost after Cloud accepts the review request
    And I retry the same click after the first run finishes
    Then only the launch announcement is marked requested and the run is not duplicated

  Scenario: 30 - Request a review with a single click
    Given Button example 30 opens "Review queue"
    When I click "Request review" on "Launch announcement"
    Then the review is requested directly without a prompt

  Scenario: 31 - Open the row created by a Button
    Given Button example 31 opens "Completed tasks"
    When I bind "Archive task" to create a row, confirm first and open the result
    And I click "Archive task" on "Launch announcement"
    And I approve "Archive this task?" only after checking that no run has started
    Then the opened detail is the one new row in the Archive database

  Scenario: 39 - Create a Button rule and bind it to a column
    Given Button example 39 opens "Final checklist"
    When I create a Button rule that checks Complete and set it as the default
    And I click "Mark reviewed" on "Launch announcement"
    Then only that task is complete

  Scenario: 46 - Approve a document and record the click time
    Given Button example 46 opens "Document review"
    When I click "Approve" on "Press release"
    Then the document is approved at the time of the click

  Scenario: 47 - Escalate to a reviewer with a seven day deadline
    Given Button example 47 opens "Support requests"
    When I click "Escalate" on "Login issue"
    Then Avery is assigned with a deadline exactly seven days after the click

  Scenario: 48 - Archive a duplicate and keep its other labels
    Given Button example 48 opens "Bug tracker"
    When I click "Mark duplicate" on "Save error"
    Then the archived issue has both Bug and Duplicate labels

  Scenario: 49 - Assign an expense to a budget
    Given Button example 49 opens "Expenses"
    When I click "Assign budget" on "Venue rental"
    Then only this expense is assigned and linked to the Events budget

  Scenario: 50 - Complete both daily habits
    Given Button example 50 opens "Daily habits"
    When I click "Complete" on "Today"
    Then only today has both Read and Walk checked

  Scenario: 51 - Verify a wiki page and add a category
    Given Button example 51 opens "Knowledge base"
    When I click "Verify" on "Setup notes"
    Then the verified page has both Team and Guide categories

  Scenario: 52 - Acknowledge a submission through Last edited by
    Given Button example 52 opens "Editorial queue"
    When I click "Submit" on "Draft"
    Then the submission is saved and the last editor receives one acknowledgement

  Scenario: 62 - Start another rule from a Button
    Given Button example 62 opens "Document handoff"
    When I click "Request review" on "Launch announcement"
    Then the Button sets Review and the status rule sends one notification

  Scenario: 66 - Open a workspace page after a successful Button
    Given Button example 66 opens "Review handbook"
    When I set the Button destination to the Review checklist page
    And I click "Request review" on "Launch announcement"
    Then the workspace checklist opens after the request succeeds

  Scenario: 67 - Offer an external link after a successful Button
    Given Button example 67 opens "Review resources"
    When I set the Button destination to the web address of the review guide
    And I click "Request review" on "Launch announcement"
    Then the successful request offers the guide without navigating away
