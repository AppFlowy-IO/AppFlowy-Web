@formula @formula-relations
Feature: Read properties from related rows in a formula
  Background:
    Given a Grid for formula testing with these properties
      | property | type     | row 1           | row 2          | row 3      |
      | Name     | Text     | Design homepage | Build frontend | QA testing |
      | Hours    | Number   | 8               | 20             | 6          |
      | Done     | Checkbox | yes             | yes            | no         |
      | Priority | Select   | High            | Low            | High       |
    And Website links the three tasks and Mobile app links only QA testing

  Scenario: Completed hours follow another client, unlinking and reload
    When I add these formula properties
      | name        | expression                                                                  |
      | Task count  | prop("Tasks").length()                                                      |
      | Done tasks  | prop("Tasks").filter(current.prop("Done")).length()                         |
      | Total hours | prop("Tasks").map(current.prop("Hours")).sum()                              |
      | Done hours  | prop("Tasks").filter(current.prop("Done")).map(current.prop("Hours")).sum() |
    Then the formula properties show these values for row 1
      | name        | value |
      | Task count  | 3     |
      | Done tasks  | 2     |
      | Total hours | 34    |
      | Done hours  | 28    |
    When another client checks off QA testing
    Then the formula properties show these values for row 1
      | name       | value |
      | Done tasks | 3     |
      | Done hours | 34    |
    And the formula "Done hours" shows these values
      | 34 |
      | 6  |
    And the Projects grid has stayed open without refreshing
    When I unlink QA testing from Website
    Then the formula properties show these values for row 1
      | name       | value |
      | Done tasks | 2     |
      | Done hours | 28    |
    And the Projects grid has stayed open without refreshing
    When I reload the grid
    Then the formula "Done hours" shows these values
      | 28 |
      | 6  |
    When I open the formula editor of "Done hours" by clicking its cell in row 1
    Then the formula editor contains "prop("Tasks").filter(current.prop("Done")).map(current.prop("Hours")).sum()"
    And the formula preview shows "28"

  Scenario: The editor validates the related schema and saves an edited expression
    Given a formula property "Probe" with the expression "1"
    When I open the formula editor of "Probe" by clicking its cell in row 1
    Then these formulas infer these types
      | expression                                  | type          |
      | prop("Tasks")                               | list<page>    |
      | prop("Tasks").first()                       | page          |
      | prop("Tasks").first().prop("Hours")         | number        |
      | prop("Tasks").map(current.prop("Done"))     | list<boolean> |
      | prop("Tasks").map(current.prop("Priority")) | list<text>    |
    When I type the formula "prop("Tasks").map(current.prop("Nope"))"
    Then the formula editor shows the error "Unknown property "Nope" on the related page"
    And the Done button is disabled
    When I type the formula "prop("Tasks").prop("Hours")"
    Then the formula editor shows the error "prop() reads one page"
    When I type the formula "prop("Tasks").find(current.prop("Hours") > 10).prop("Name")"
    Then the formula preview shows "Build frontend"
    When I type the formula "prop("Tasks").filter(current.prop("Priority") == "High" and not current.prop("Done")).length()"
    Then the formula preview shows "1"
    When I save the formula
    And I open the formula editor of "Probe" from the property menu
    Then the formula editor contains "prop("Tasks").filter(current.prop("Priority") == "High" and not current.prop("Done")).length()"

  Scenario: Totals sort, calculate and filter like numbers
    Given a formula property "Total hours" with the expression "prop("Tasks").map(current.prop("Hours")).sum()"
    Then the formula "Total hours" shows these values
      | 34 |
      | 6  |
    When I sort "Total hours" ascending
    Then the grid shows these rows
      | Mobile app |
      | Website    |
    When I remove all sorts
    And I set the calculation of "Total hours" to "Sum"
    Then the calculation of "Total hours" shows "40"
    When I filter "Total hours" with the number condition "greater than" and value "10"
    Then the grid shows these rows
      | Website |
