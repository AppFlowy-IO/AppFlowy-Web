Feature: Repeat a database template on selected weekdays

  @cloud-template-weekdays
  Scenario: Repeat on Tuesday and Thursday every two weeks and reopen from Cloud
    Given the RowTemplate test app is initialized
    When the RowTemplate user signs in anonymously
    And I have a grid with a template called "Weekly review" containing "Priorities"
    And I open Repeat for the template
    And I select Tuesday and Thursday every two weeks starting on a Wednesday
    Then Cloud saves both weekdays in one weekly rule
    And reopening Repeat after reload shows Tuesday and Thursday selected
    When I turn off Repeat
    Then the schedule is cleared
