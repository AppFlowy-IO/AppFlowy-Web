@page-verification @dashboard-template-2 @cloud
Feature: Page verification

  # A verified page tells everybody who checked its content, when, and until when that is valid.

  Background:
    Given a workspace for the "Handbook" use case
    And a document page "Travel policy"

  Scenario Outline: I verify a page for a fixed time
    When I open "Travel policy"
    And I verify the page "<period>"
    Then I see the badge "Verified"
    And the details show me that it was verified by me and expires "<expires>"
    When I reload the page
    Then the details show me that it was verified by me and expires "<expires>"

    Examples:
      | period       | expires      |
      | For 7 days   | today + 7    |
      | For 30 days  | today + 30   |
      | For 90 days  | today + 90   |
      | Indefinitely | Indefinitely |

  # A day without a time counts to its end.
  Scenario: I verify a page until a day that I choose
    When I open "Travel policy"
    And I verify the page until the 15th of next month
    Then I see the badge "Verified"
    And the details show me that it was verified by me and expires at the end of the 15th of next month

  Scenario: I verify a page until a day that I type
    When I open "Travel policy"
    And I verify the page until "3/1/2099", which I type
    Then the details show me that it was verified by me and expires "03/01/2099"

  Scenario: Everybody who has the page open sees each change
    Given a teammate who can edit the "Handbook" space
    When I open "Travel policy"
    And the teammate opens "Travel policy"
    And I verify the page "For 90 days"
    Then the teammate sees the badge "Verified" at once
    When the teammate renews the verification "Indefinitely"
    Then the details show me that it was verified by the teammate and expires "Indefinitely"
    When I remove the verification
    Then the teammate sees no badge at once
    And the teammate can verify the page

  Scenario: The verification ends while the page is open
    When I open "Travel policy"
    And "Travel policy" is verified for 12 more seconds
    Then I see the badge "Verified"
    And I see the badge "Expired"
    When I renew the verification "For 30 days"
    Then I see the badge "Verified"
    And the details show me that it was verified by me and expires "today + 30"

  Scenario: I am asked before I remove a verification
    Given "Travel policy" is verified for 3600 more seconds
    When I open "Travel policy"
    And I ask to remove the verification
    Then I read "This page will no longer show who verified it and until when."
    When I cancel
    Then I see the badge "Verified"
    When I ask to remove the verification
    And I confirm "Remove"
    Then I see no badge

  # The periods take the place of the action, so the second click must not choose one.
  Scenario: A double click does not renew a verification
    Given "Travel policy" is verified for 3600 more seconds
    When I open "Travel policy"
    And I double-click "Renew verification" in the details
    Then I can choose how long it stays verified

  Scenario: The mark of a page above the open one belongs to its link
    Given "Travel policy" is verified for 3600 more seconds
    And a document page "Flights" below "Travel policy"
    When I open "Flights"
    And I choose the mark of "Travel policy" in the bar
    Then I am on the page "Travel policy"
    And I see the badge "Verified"

  Scenario: The title keeps its room in a narrow bar
    Given "Travel policy" is verified for 3600 more seconds
    When I open "Travel policy"
    Then the bar shows the mark of the page with the word "Verified"
    When I make the window 800 pixels wide
    Then the bar shows the mark of the page without a word

  # Phones show pages read-only, but the e-mail about a verification that ends leads there.
  Scenario: I keep a verification up to date with a phone
    Given "Travel policy" is verified for 3600 more seconds
    When I open "Travel policy"
    And I open the page with the browser of a phone
    Then I see the badge "Verified"
    When I renew the verification "For 30 days"
    Then the details show me that it was verified by me and expires "today + 30"
    When I remove the verification
    Then I see no badge
    When I verify the page "Indefinitely"
    Then I see the badge "Verified"

  Scenario: Somebody who cannot edit the page sees its status and changes nothing
    Given a teammate who can only view the "Handbook" space
    And "Travel policy" is verified for 3600 more seconds
    When the teammate opens "Travel policy"
    Then the teammate sees the badge "Verified"
    And the details offer the teammate no action
    When I open "Travel policy"
    And I remove the verification
    Then the teammate sees no badge
    And the teammate cannot verify the page

  # Plans exist only on the official AppFlowy Cloud.
  Scenario: A self-hosted server has no limit
    Given "Travel policy" is verified for 3600 more seconds
    And a document page "Expenses"
    And the workspace has no Pro plan any more
    And the server is self-hosted
    When I open "Travel policy"
    And I ask to renew the verification
    Then I can choose how long it stays verified
    When I open "Expenses"
    And I ask to verify the page
    Then I can choose how long it stays verified

  Scenario: The plan of the workspace ends
    Given "Travel policy" is verified for 3600 more seconds
    And a document page "Expenses"
    And the workspace has no Pro plan any more
    When I open "Travel policy"
    Then I see the badge "Verified"
    When I ask to renew the verification
    Then I am told that Pro is needed
    When I open "Expenses"
    And I ask to verify the page
    Then I am told that Pro is needed
    When I open the page with the browser of a phone
    And I ask to verify the page
    Then I can compare the plans
