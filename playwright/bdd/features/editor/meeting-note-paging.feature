@meeting-note-paging
Feature: Browse the linked Meeting Notes databases
  Nathan's four meeting databases contain 32 notes each, spread across 2026 and 2027.
  This shared fixture is read-only. The browser blocks and reports attempted HTTP writes
  to its aggregate, filing settings, private database setup, source grids and rows.

  Scenario: Scrolling past the first 100 notes loads the remaining 28 exactly once
    Given Nathan opens Meetings in the workspace with four linked meeting databases
    Then the first Meeting Notes request and the grid contain the newest 100 fixture rows
    When Nathan scrolls to the bottom of the Meeting Notes grid
    Then the grid requests the next cursor and displays all 128 fixture rows
    And scrolling to the end again does not request another Meeting Notes page
    And on focus Web revalidates both pages with their own ETags and keeps the displayed notes after two 304 responses
