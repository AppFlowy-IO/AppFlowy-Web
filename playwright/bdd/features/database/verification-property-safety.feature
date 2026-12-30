@page-verification @dashboard-template-2 @cloud
Feature: Verifications are not lost by accident

  # Cloud keeps the verifications of a database once, however many columns show them.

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

  Scenario Outline: Two people add the property at the same moment
    Given a teammate who can edit the "Handbook" space
    When I open "Policies"
    And the teammate opens "Policies"
    And the teammate and I add the Verification property at the same moment
    Then I see 2 Verification columns
    And the teammate sees 2 Verification columns
    When I verify the row "Flights" "For 90 days"
    Then every Verification column shows me:
      | row     | verification     |
      | Flights | Until today + 90 |
      | Hotels  |                  |
    And every Verification column shows the teammate at once:
      | row     | verification     |
      | Flights | Until today + 90 |
      | Hotels  |                  |
    # One column goes away without the verifications. The first one is the one that groups and numbers use.
    When the teammate asks to delete the <column> Verification column
    Then the teammate reads "Only this property will be deleted. All pages keep their verification."
    When the teammate confirms "Delete"
    Then I see 1 Verification column
    And the teammate sees 1 Verification column
    When I reload the page
    Then the Verification column shows me:
      | row     | verification     |
      | Flights | Until today + 90 |
      | Hotels  |                  |
    When I verify the row "Hotels" "Indefinitely"
    Then the Verification column shows the teammate:
      | row     | verification     |
      | Flights | Until today + 90 |
      | Hotels  | Indefinitely     |

    Examples:
      | column |
      | first  |
      | second |

  Scenario: I change the type of one of two columns
    Given a teammate who can edit the "Handbook" space
    When I open "Policies"
    And the teammate opens "Policies"
    And the teammate and I add the Verification property at the same moment
    And I verify the row "Flights" "Indefinitely"
    And I ask to change the type of the second Verification column to "Number"
    Then I read "Only this property will change. All pages keep their verification, and the original values of this property remain."
    When I confirm "Change type"
    Then the teammate sees 1 Verification column
    And the Verification column shows the teammate:
      | row     | verification |
      | Flights | Indefinitely |
    And the changed column has the type "Number"
    And the rows "Flights" of "Policies" are still verified

  Scenario: The groups stay when the column goes that I grouped by
    Given a teammate who can edit the "Handbook" space
    When I open "Policies"
    And the teammate opens "Policies"
    And the teammate and I add the Verification property at the same moment
    And I verify the row "Flights" "Indefinitely"
    And I group the table by the second Verification column
    Then the groups of the table are:
      | group      | rows                       |
      | Verified   | Flights                    |
      | Expired    |                            |
      | Unverified | Expenses, Hotels, Visitors |
    When I ask to delete the second Verification column
    And I confirm "Delete"
    Then I see 1 Verification column
    And the groups of the table are:
      | group      | rows                       |
      | Verified   | Flights                    |
      | Expired    |                            |
      | Unverified | Expenses, Hotels, Visitors |
    # The verifications are still there, so the column can come back with them.
    When I undo
    Then I see 2 Verification columns
    And every Verification column shows me:
      | row     | verification |
      | Flights | Indefinitely |

  Scenario: The table stays grouped when the property that I grouped by becomes Verification
    When I open "Policies"
    And I group the table by "Area"
    And I change the type of "Area" to Verification
    And I verify the row "Flights" "Indefinitely"
    Then the groups of the table are:
      | group      | rows                       |
      | Verified   | Flights                    |
      | Expired    |                            |
      | Unverified | Expenses, Hotels, Visitors |

  Scenario: The other column goes away while I am asked
    Given a teammate who can edit the "Handbook" space
    When I open "Policies"
    And the teammate opens "Policies"
    And the teammate and I add the Verification property at the same moment
    And I verify the row "Flights" "Indefinitely"
    And I ask to delete the first Verification column
    Then I read "Only this property will be deleted. All pages keep their verification."
    When the teammate asks to delete the second Verification column
    And the teammate confirms "Delete"
    Then I see 1 Verification column
    # The answer to this question must not delete what it promised to keep.
    When I confirm "Delete"
    Then I read "The verification changed. Please reopen it."
    And I see 1 Verification column
    And the rows "Flights" of "Policies" are still verified

  # For example after somebody restored an old version of the database.
  Scenario: I connect both columns again after they lost the property
    Given a teammate who can edit the "Handbook" space
    When I open "Policies"
    And the teammate opens "Policies"
    And the teammate and I add the Verification property at the same moment
    And the Verification property of "Policies" is deleted in Cloud, but not in the database
    And I reload the page
    And I connect the Verification property again
    And I verify the row "Flights" "Indefinitely"
    Then every Verification column shows me:
      | row     | verification |
      | Flights | Indefinitely |
      | Hotels  |              |
    And every Verification column shows the teammate:
      | row     | verification |
      | Flights | Indefinitely |
      | Hotels  |              |

  Scenario: I change the type of the only column
    Given the rows "Flights, Hotels" of "Policies" are verified in a Verification property
    When I open "Policies"
    And I ask to change the type of the Verification column to "Number"
    Then I read "Changing the type of this property removes the verification of every page in this database, including who verified it and until when."
    When I cancel
    Then the Verification column shows me:
      | row     | verification |
      | Flights | Indefinitely |
      | Hotels  | Indefinitely |
    When I ask to change the type of the Verification column to "Number"
    And I confirm "Change type"
    Then I see no Verification column
    And the changed column has the type "Number"
    And "Policies" has no verified rows

  # A select needs the text of every row for its options. If one row cannot be read, nothing may change.
  Scenario: The type cannot be changed because a row cannot be opened
    Given the rows "Flights, Hotels" of "Policies" are verified in a Verification property that was a Text property
    And "Policies" lists a row that no server has
    When I open "Policies"
    And I ask to change the type of the Verification column to "Select"
    And I confirm "Change type"
    Then I am told that the property could not be changed
    When I close the message
    Then the Verification column shows me:
      | row     | verification |
      | Flights | Indefinitely |
      | Hotels  | Indefinitely |
    And the rows "Flights, Hotels" of "Policies" are still verified

  # Apps from before this property read it as text. They save every filter of a view again, as a text filter.
  Scenario: An older app saves the filter of the view again
    Given the rows "Flights, Hotels" of "Policies" are verified in a Verification property
    When I open "Policies"
    And I filter the table by the verification "Is" "Verified"
    And an older app saves the filter of "Policies" again
    And I reload the page
    Then the table shows me the rows "Flights, Hotels"
    And the filter reads "Is Verified"
    When I change the verification filter to "Is not" "Verified"
    Then the table shows me the rows "Expenses, Visitors"
    And the filter of "Policies" is saved as a verification filter
