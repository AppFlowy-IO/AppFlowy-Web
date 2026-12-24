@database-interactions @calendar
Feature: Navigate a mobile calendar without losing the selected day
  Scenario: Move a deadline, return from the row and undo the move
    Given a mobile calendar with "Lab report" scheduled today
    When I move "Lab report" to tomorrow in the agenda
    Then the agenda shows "Lab report" 1 day from today
    When I visit the agenda row "Lab report" and go back
    Then the agenda shows "Lab report" 1 day from today
    When I navigate calendar days with "ArrowDown"
    Then the calendar focuses the day 8 days from today
    When I navigate calendar days with "ArrowUp"
    Then the calendar focuses the day 1 day from today
    When I navigate calendar days with "ArrowLeft"
    Then the calendar focuses the day 0 days from today
    When I navigate calendar days with "ArrowRight"
    Then the calendar focuses the day 1 day from today
    And the agenda shows "Lab report" 1 day from today
    When I undo the calendar move and return to today
    Then the agenda shows "Lab report" 0 days from today
    When I reload the mobile calendar
    Then the agenda shows "Lab report" 0 days from today
