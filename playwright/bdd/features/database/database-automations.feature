@database-automations
Feature: Update contact records when a phone number changes
  A coordinator wants area code 732 to populate State. Only a person assigning
  New Jersey should request a review. An automatic assignment must not do so.

  Scenario: A phone prefix routes one contact without starting another automation
    Given a contact grid with Phone, State and Follow-up properties
    And I create a rule that requests review when State is New Jersey
    And I create a rule that sets State to New Jersey when Phone starts with 732
    When I enter "212-732-0100" for the first contact
    And I enter "732-555-0101" for the second contact
    Then the second contact gets New Jersey and the first keeps Delaware
    When I set the third contact's State to New Jersey myself
    Then a fresh browser shows only the third contact needs review
    And each contact automation has exactly one successful run on its intended row

  Scenario: Resuming a paused rule processes new edits without replaying old ones
    Given a contact grid with Phone, State and Follow-up properties
    And I create a rule that sets State to New Jersey when Phone starts with 732
    When I pause the routing rule
    And I enter "732-555-0102" for the first contact
    Then a fresh browser shows the new phone number but the first contact still has Delaware
    When I resume the routing rule
    And I enter "732-555-0103" for the second contact
    Then the second contact gets New Jersey and the first keeps Delaware
    And each contact automation has exactly one successful run on its intended row
