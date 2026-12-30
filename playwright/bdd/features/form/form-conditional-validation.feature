@database-interactions @form
Feature: Validation follows the visible questions
  Scenario: Revealing a required answer starts fresh without clearing another question's error
    Given a Grid with a Form tab is open
    When I add a "Checkbox" question
    And I add a "RichText" question
    And I toggle "Required" on question 2
    And I show question 2 only when the first checkbox is checked
    And I add a "RichText" question
    And I toggle "Required" on question 3
    And I record network calls to the public-form submit endpoint
    And I open the form preview
    Then the form preview has 1 text answer
    When I toggle the preview checkbox
    And I submit the form preview
    Then preview answer 1 shows a required error
    And preview answer 2 shows a required error
    When I toggle the preview checkbox
    Then the form preview has 1 text answer
    And preview answer 1 shows a required error
    When I toggle the preview checkbox
    Then the form preview has 2 text answers
    And preview answer 1 is empty without an error
    And preview answer 2 shows a required error
    And the form preview reports one invalid answer
    When I fill preview answer 1 with "Temporary answer"
    And I toggle the preview checkbox
    Then the form preview has 1 text answer
    When I toggle the preview checkbox
    Then the form preview has 2 text answers
    And preview answer 1 is empty without an error
    And no public-form submit request was sent
