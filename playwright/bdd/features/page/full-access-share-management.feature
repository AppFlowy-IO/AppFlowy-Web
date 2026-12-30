@full-access-share-management
Feature: FullAccess private page share panel controls
  The fa0522 FullAccess share-management fixture already exists in the local AppFlowy Cloud database.
  These scenarios verify the web share panel controls for owner, member, and guest users on private pages.

  Background:
    Given the seeded fa0522 full access share-management fixture exists

  # Expected result: the private-page owner can manage shares and grant Full access.
  Scenario: Owner sees share-management controls on a private page
    Given I sign in as full access seeded "owner"
    When I open the full access seeded "owner control private page"
    And I open the share panel
    Then the full access share panel shows seeded "owner" with "Full access"
    And the share panel general access is "Restricted"
    And the full access share panel can prepare an invite
    And the invite selector allows grants up to "Full access"

  # Expected result: a workspace member with explicit FullAccess can manage sharing on the private page.
  Scenario: FullAccess member sees share-management controls on a private page
    Given I sign in as full access seeded "full access member"
    When I open the full access seeded "member full access private page"
    And I open the share panel
    Then the full access share panel shows seeded "owner" with "Full access"
    And the full access share panel shows seeded "full access member" with "Full access"
    And the share panel general access is "Restricted"
    And the full access share panel can prepare an invite
    And the invite selector allows grants up to "Can edit"

  # Expected result: a workspace guest with explicit FullAccess can manage sharing on the private page.
  Scenario: FullAccess guest sees share-management controls on a private page
    Given I sign in as full access seeded "full access guest"
    When I open the full access seeded "guest full access private page"
    And I open the share panel
    Then the full access share panel shows seeded "owner" with "Full access"
    And the full access share panel shows seeded "full access guest" with "Full access"
    And the share panel general access is "Restricted"
    And the full access share panel can prepare an invite
    And the invite selector allows grants up to "Can edit"

  Scenario Outline: The <account> cannot manage their own access from the Share panel
    Given I sign in as full access seeded "<account>"
    When I open the full access seeded "<page>"
    And I open the share panel
    Then the full access share panel shows seeded "owner" with "Full access"
    And the full access share panel shows seeded "<account>" with "<access>"
    And the full access share panel invite controls are "<controls>"
    And the full access seeded "<account>" has no permission menu on their own row

    Examples:
      | account     | page                         | access   | controls |
      | edit member | member edit private page     | Can edit | disabled |
      | edit guest  | guest edit private page      | Can edit | disabled |
      | read guest  | guest read only private page | Can view | hidden   |

  # Expected result: a guest with Can view can open the private page but cannot change its title.
  Scenario: Read guest cannot edit a private page title
    Given I sign in as full access seeded "read guest"
    When I open the full access seeded "guest read only private page"
    Then the full access seeded page title is visible
    And the full access page title cannot be edited to "fa0522 Read Guest Rename Probe"

  # Expected result: a guest with Can edit can change the private page title.
  Scenario: Edit guest can edit a private page title
    Given I sign in as full access seeded "edit guest"
    When I open the full access seeded "guest edit private page"
    Then the full access seeded page title is visible
    And the full access page title is editable
    When I rename the full access page title to "fa0522 Edit Guest Rename Probe"
    Then the full access page title is "fa0522 Edit Guest Rename Probe"

  # Expected result: a workspace guest without an explicit page share cannot open the owner's private page.
  Scenario: Unshared guest cannot open a private page
    Given I sign in as full access seeded "no share guest"
    When I open the full access seeded "owner control private page"
    Then the full access seeded "owner control private page" is not opened
