@meeting-cloud @meeting-template
Feature: Reuse a blank Desktop AI meeting template in Web
  Scenario: Two rows made from one preset have independent recording identities
    Given a new meeting workspace on current Cloud
    And a Cloud grid contains the blank AI meeting preset saved by Desktop
    When I create two Web rows from that same AI meeting preset
    Then each persisted row has a dated meeting with its own recording block ID
    And the original Desktop AI meeting preset remains unchanged in Cloud
