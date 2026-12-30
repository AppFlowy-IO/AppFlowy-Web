@page-verification @dashboard-template-2 @cloud
Feature: The Verification property of a database

  # The rows of a database are pages. The property shows their verification in the views.

  Background:
    Given a workspace for the "Handbook" use case
    And a "Policies" database with these properties:
      | property | type   | options        |
      | Area     | Select | Office, Travel |
    And "Policies" has these rows:
      | Name     | Area   |
      | Expenses | Office |
      | Flights  | Travel |
      | Hotels   | Travel |
      | Visitors | Office |

  Scenario: I verify rows in the table and on their pages
    When I open "Policies"
    And I add the Verification property
    Then the Verification column shows me:
      | row      | verification |
      | Expenses |              |
      | Flights  |              |
      | Hotels   |              |
      | Visitors |              |
    When I verify the row "Flights" "For 90 days"
    And I verify the row "Hotels" "Indefinitely"
    And I open the page of the row "Expenses"
    And I verify the page of the row "For 7 days"
    And I close the page of the row
    Then the Verification column shows me:
      | row      | verification     |
      | Expenses | Until today + 7  |
      | Flights  | Until today + 90 |
      | Hotels   | Indefinitely     |
      | Visitors |                  |
    When I open the page of the row "Flights"
    Then the page of the row shows me "Until today + 90"
    When I remove the verification of the row on its page
    And I close the page of the row
    And I reload the page
    Then the Verification column shows me:
      | row      | verification    |
      | Expenses | Until today + 7 |
      | Flights  |                 |
      | Hotels   | Indefinitely    |
      | Visitors |                 |

  Scenario: I count, filter and group the rows by their verification
    Given the rows "Flights, Hotels" of "Policies" are verified in a Verification property
    When I open "Policies"
    And I choose "Count not empty" below the Verification column
    Then the number below the Verification column is 2
    When I filter the table by the verification "Is" "Verified"
    Then the table shows me the rows "Flights, Hotels"
    When I change the verification filter to "Is not" "Verified"
    Then the table shows me the rows "Expenses, Visitors"
    And the number below the Verification column is 0
    When I delete the verification filter
    Then the table shows me the rows "Expenses, Flights, Hotels, Visitors"
    When I group the table by the Verification column
    Then the groups of the table are:
      | group      | rows               |
      | Verified   | Flights, Hotels    |
      | Expired    |                    |
      | Unverified | Expenses, Visitors |

  Scenario: A teammate follows what I do with the property
    Given a teammate who can edit the "Handbook" space
    And the rows "Flights, Hotels" of "Policies" are verified in a Verification property
    When I open "Policies"
    And the teammate opens "Policies"
    Then the Verification column shows the teammate:
      | row      | verification |
      | Flights  | Indefinitely |
      | Hotels   | Indefinitely |
    When the teammate verifies the row "Visitors" "For 30 days"
    Then the Verification column shows me at once:
      | row      | verification     |
      | Visitors | Until today + 30 |
    When I ask to delete the Verification column
    Then I read "Deleting this property removes the verification of every page in this database, including who verified it and until when."
    When I cancel
    Then I see 1 Verification column
    When I ask to delete the Verification column
    And I confirm "Delete"
    Then I see no Verification column
    And the teammate sees no Verification column
    # A new property starts without the old verifications.
    When I add the Verification property
    Then the Verification column shows the teammate:
      | row      | verification |
      | Flights  |              |
      | Hotels   |              |
      | Visitors |              |
    And "Policies" has no verified rows

  # The question opens where the pointer is, so the second click must not answer it.
  Scenario: A double click does not delete the property
    Given the rows "Flights" of "Policies" are verified in a Verification property
    When I open "Policies"
    And I double-click "Delete property" in the menu of the Verification column
    Then I read "Deleting this property removes the verification of every page in this database, including who verified it and until when."
    And the rows "Flights" of "Policies" are still verified
    When I cancel
    Then the Verification column shows me:
      | row     | verification |
      | Flights | Indefinitely |

  Scenario: I clear all verifications and keep the property
    Given the rows "Flights, Hotels" of "Policies" are verified in a Verification property
    When I open "Policies"
    Then the Verification column shows me:
      | row     | verification |
      | Flights | Indefinitely |
      | Hotels  | Indefinitely |
    When I ask to clear the Verification column
    Then I read "This removes the verification of every page in this database, including who verified it and until when."
    When I confirm "Clear"
    Then the Verification column shows me:
      | row     | verification |
      | Flights |              |
      | Hotels  |              |
    And "Policies" has no verified rows
