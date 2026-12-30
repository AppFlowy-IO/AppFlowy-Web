@share-group-invite
Feature: Share menu group invite
  Workspace owners can share a page with a workspace group from the share invite search.

  Scenario: Owner shares a page with a workspace group from invite search
    Given I sign in as seeded spm0622 "owner 1"
    When I create a temporary share-menu document page
    And I create a temporary share-menu group
    And I open the share panel
    And I search the share invite input for the temporary share-menu group
    Then the share invite suggestions show the temporary share-menu group
    When I invite the temporary share-menu group from the share panel
    Then the share panel shows the temporary share-menu group with "Can view"
    When I expand the temporary share-menu group in the share panel
    Then the expanded temporary share-menu group has no members
    When I collapse the temporary share-menu group in the share panel
    Then the temporary share-menu group members are hidden
    When I remove the temporary share-menu group access from the share panel
    Then the temporary share-menu group is not shown in the share panel

  Scenario: Owner invites a person and a group in a single send
    Given I sign in as seeded spm0622 "owner 1"
    When I create a temporary share-menu document page
    And I create a temporary share-menu group
    And I open the share panel
    And I tag seeded spm0622 "member closed" in the share invite input
    And I tag the temporary share-menu group in the share invite input
    And I send the share panel invites
    Then the share panel shows the temporary share-menu group with "Can view"
    And the share panel shows shared person "spm0622-member-restricted@appflowy.local" with "Can view"

  Scenario: Group member can read a private-space page shared to their group
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary private-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    When I sign in as seeded spm0622 "member closed" and cannot open the temporary share-menu page
    When I sign in as seeded spm0622 "owner 1" and open the temporary share-menu page as owner
    And I open the share panel
    And I search the share invite input for the temporary share-menu group
    Then the share invite suggestions show the temporary share-menu group
    When I invite the temporary share-menu group from the share panel
    Then the share panel shows the temporary share-menu group with "Can view"
    When I expand the temporary share-menu group in the share panel
    Then the expanded temporary share-menu group lists seeded spm0622 "member closed"
    And seeded spm0622 "member closed" is listed only inside the temporary share-menu group
    When I collapse the temporary share-menu group in the share panel
    Then the temporary share-menu group members are hidden
    When I sign in as seeded spm0622 "member closed" and open the temporary share-menu page
    Then the temporary share-menu page is readable
    And the temporary share-menu page is read only
    When I open the share panel
    Then the share panel shows the temporary share-menu group with "Can view"
    And the temporary share-menu group cannot be expanded in the share panel

  Scenario: The roster reflects group-only access on a structured private page
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary structured private-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    When I open the temporary share-menu page as owner
    And I open the share panel
    And I search the share invite input for the temporary share-menu group
    Then the share invite suggestions show the temporary share-menu group
    When I invite the temporary share-menu group from the share panel
    Then the share panel shows the temporary share-menu group with "Can view"
    When I expand the temporary share-menu group in the share panel
    Then the expanded temporary share-menu group lists seeded spm0622 "member closed"
    And the structured page roster reflects group-only access for "member closed"
    When I sign in as seeded spm0622 "member closed" and open the temporary share-menu page
    Then the temporary share-menu page is readable
    And the temporary share-menu page is read only

  Scenario: The roster distinguishes a direct invitation from group access when supported
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary structured private-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed" and "member open"
    When I open the temporary share-menu page as owner
    And I open the share panel
    And I tag seeded spm0622 "member open" in the share invite input
    And I send the share panel invites
    Then the share panel shows shared person "spm0622-member-shared@appflowy.local" with "Can view"
    And the temporary share-menu group is not shown in the share panel
    When I open the temporary share-menu page as owner
    And I open the share panel
    And I tag the temporary share-menu group in the share invite input
    And I send the share panel invites
    Then the share panel shows the temporary share-menu group with "Can view"
    And the temporary share-menu group members are hidden
    And the structured page roster reflects direct access for "member open" and group-only access for "member closed"
    When I expand the temporary share-menu group in the share panel
    Then the expanded temporary share-menu group lists both seeded spm0622 "member closed" and "member open"
    And the structured page roster reflects direct access for "member open" and group-only access for "member closed"
    When I collapse the temporary share-menu group in the share panel
    Then the temporary share-menu group members are hidden
    And the structured page roster reflects direct access for "member open" and group-only access for "member closed"
    When I open the temporary share-menu page as owner
    And I open the share panel
    Then the share panel shows the temporary share-menu group with "Can view"
    And the structured page roster reflects direct access for "member open" and group-only access for "member closed"
    When I remove the direct invite for seeded spm0622 "member open" from the share panel
    Then the structured page roster reflects group-only access for "member open"
    When I expand the temporary share-menu group in the share panel
    Then the expanded temporary share-menu group lists both seeded spm0622 "member closed" and "member open"
    And the structured page roster reflects group-only access for "member open"
    When I sign in as seeded spm0622 "member open" and open the temporary share-menu page
    Then the temporary share-menu page is readable
    And the temporary share-menu page is read only
    When the owner revokes the temporary group's access to the page
    Then the temporary share-menu page no longer opens for me

  Scenario: Expanding a group at the bottom of a long access list shows its members
    Given I sign in as seeded spm0622 "owner 1"
    When I create a temporary share-menu document page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    And I open the share panel
    And I search the share invite input for the temporary share-menu group
    Then the share invite suggestions show the temporary share-menu group
    When I invite the temporary share-menu group from the share panel
    Then the share panel shows the temporary share-menu group with "Can view"
    When I expand the temporary share-menu group in the share panel
    Then the expanded temporary share-menu group lists seeded spm0622 "member closed"
    When I collapse the temporary share-menu group in the share panel
    Then the temporary share-menu group members are hidden

  @cloud-page-sharing
  Scenario: A page excludes its space group but still allows an individual group member
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary custom-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed" and "member open"
    And I grant the temporary group Can view on its custom space
    When I sign in as seeded spm0622 "member closed" and open the temporary share-menu page
    Then the temporary share-menu page is readable
    When I sign in as seeded spm0622 "owner 1" and open the temporary share-menu page as owner
    And I open the share panel
    Then the share panel shows the temporary share-menu group with "Can view"
    When I remove the inherited group from this page and subpages
    Then the temporary share-menu group is not shown in the share panel
    And the temporary group still belongs to the custom space
    When I tag seeded spm0622 "member open" in the share invite input
    And I send the share panel invites
    Then the share panel shows shared person "spm0622-member-shared@appflowy.local" with "Can view"
    When I sign in as seeded spm0622 "member open" and open the temporary share-menu page
    Then the temporary share-menu page is readable
    And the temporary share-menu page is read only
    When I sign in as seeded spm0622 "member closed" and cannot open the temporary share-menu page

  @cloud-page-sharing
  Scenario: Only people invited restricts inherited access and previews restoring the space
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary custom-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    And I grant the temporary group Can view on its custom space
    When I open the temporary share-menu page as owner
    And I open the share panel
    Then the share panel shows the temporary share-menu group with "Can view"
    When I cancel removing the inherited group
    Then the share panel shows the temporary share-menu group with "Can view"
    When I select Only people invited in General access and confirm unlinking
    Then the temporary share-menu group is not shown in the share panel
    And the temporary group still belongs to the custom space
    When I sign in as seeded spm0622 "member closed" and cannot open the temporary share-menu page
    When I sign in as seeded spm0622 "owner 1" and open the temporary share-menu page as owner
    And I open the share panel
    And I preview restoring inherited permissions
    Then the preview shows seeded spm0622 "member closed" gaining access
    When I confirm restoring inherited permissions
    Then the share panel shows the temporary share-menu group with "Can view"
    When I sign in as seeded spm0622 "member closed" and open the temporary share-menu page
    Then the temporary share-menu page is readable

  @cloud-page-sharing
  Scenario: Changing an inherited group level unlinks the page and keeps the group editable
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary custom-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    And I grant the temporary group Can view on its custom space
    When I open the temporary share-menu page as owner
    And I open the share panel
    And I change the inherited group to Can comment and confirm unlinking
    Then the share panel shows the temporary share-menu group with "Can comment"
    When I expand the temporary share-menu group in the share panel
    Then seeded spm0622 "member closed" is listed only inside the temporary share-menu group
    When I remove the temporary share-menu group access from the share panel
    Then the temporary share-menu group is not shown in the share panel
    And the temporary group still belongs to the custom space
    When I sign in as seeded spm0622 "member closed" and cannot open the temporary share-menu page

  @cloud-page-sharing
  Scenario: Changing one inherited person unlinks the page and keeps everyone else
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary custom-space share-menu page
    And I add seeded spm0622 "member closed" and "member open" to the custom space
    When I open the temporary share-menu page as owner
    And I open the share panel
    And I change the inherited access of seeded spm0622 "member open" to "Can edit" and confirm unlinking
    Then the share panel shows shared person "spm0622-member-shared@appflowy.local" with "Can edit"
    When I remove the direct invite for seeded spm0622 "member closed" from the share panel
    And I sign in as seeded spm0622 "member closed" and cannot open the temporary share-menu page
    And I sign in as seeded spm0622 "member open" and open the temporary share-menu page
    Then the temporary share-menu page is editable

  @cloud-page-sharing
  Scenario: Restore an unlinked group without changing the space
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary custom-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    And I grant the temporary group Can view on its custom space
    When I open the temporary share-menu page as owner
    And I open the share panel
    And I remove the inherited group from this page and subpages
    Then the temporary share-menu group is not shown in the share panel
    When I preview restoring inherited permissions
    Then the preview shows seeded spm0622 "member closed" gaining access
    When I confirm restoring inherited permissions
    Then the share panel shows the temporary share-menu group with "Can view"
    And the temporary group still belongs to the custom space

  @cloud-page-sharing
  Scenario: Removing the space grant on one page protects old and new subpages but not a sibling
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary custom-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed" and "member open"
    And I grant the temporary group Can view on its custom space
    And I create a share-menu "sibling" document
    And I create a share-menu "existing child" document
    When I open the temporary share-menu page as owner
    And I open the share panel
    And I remove the inherited group from this page and subpages
    Then the temporary share-menu group is not shown in the share panel
    When I tag seeded spm0622 "member open" in the share invite input
    And I send the share panel invites
    Then the share panel shows shared person "spm0622-member-shared@appflowy.local" with "Can view"
    When I create a share-menu "new child" document
    And I sign in as seeded spm0622 "member open" and open the temporary share-menu page
    Then I can open the share-menu "existing child" document read only
    And I can open the share-menu "new child" document read only
    When I sign in as seeded spm0622 "member closed" and cannot open the temporary share-menu page
    Then I cannot open the share-menu "existing child" document by link
    And I cannot open the share-menu "new child" document by link
    And I can open the share-menu "sibling" document read only
    When I open the share panel
    Then I see the inherited page settings without permission management controls

  @cloud-page-sharing
  Scenario: A restore preview omits an unchanged direct invitation and cancelling leaves the page private
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary custom-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    And I grant the temporary group Can view on its custom space
    When I open the temporary share-menu page as owner
    And I open the share panel
    And I select Only people invited in General access and confirm unlinking
    And I tag seeded spm0622 "member open" in the share invite input
    And I send the share panel invites
    Then the share panel shows shared person "spm0622-member-shared@appflowy.local" with "Can view"
    When I preview restoring inherited permissions
    Then the preview shows seeded spm0622 "member closed" gaining access
    And the preview omits seeded spm0622 "member open"
    When I cancel restoring the unlinked page
    And I sign in as seeded spm0622 "member closed" and cannot open the temporary share-menu page
    And I sign in as seeded spm0622 "owner 1" and open the temporary share-menu page as owner
    And I open the share panel
    And I preview restoring inherited permissions
    And I confirm restoring inherited permissions
    Then the share panel shows shared person "spm0622-member-shared@appflowy.local" with "Can view"
    And the share panel shows the temporary share-menu group with "Can view"
    When I sign in as seeded spm0622 "member open" and open the temporary share-menu page
    Then the temporary share-menu page is read only

  @cloud-page-sharing
  Scenario: A copied group survives removal from the space until the owner confirms the loss of access
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary custom-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    And I grant the temporary group Can view on its custom space
    When I open the temporary share-menu page as owner
    And I open the share panel
    And I change the inherited group to Can comment and confirm unlinking
    And I withdraw the temporary group from the custom space itself
    And I sign in as seeded spm0622 "member closed" and open the temporary share-menu page
    Then the temporary share-menu page is read only
    When I sign in as seeded spm0622 "owner 1" and open the temporary share-menu page as owner
    And I open the share panel
    Then the share panel shows the temporary share-menu group with "Can comment"
    When I preview restoring inherited permissions
    Then the preview shows seeded spm0622 "member closed" losing access
    When the direct group list becomes unavailable
    And I confirm restoring inherited permissions
    Then the temporary share-menu group is not shown in the share panel
    When I sign in as seeded spm0622 "member closed" and cannot open the temporary share-menu page

  @cloud-page-sharing
  Scenario: A new group member cannot gain access through a stale restore preview
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary custom-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    And I grant the temporary group Can view on its custom space
    When I open the temporary share-menu page as owner
    And I open the share panel
    And I select Only people invited in General access and confirm unlinking
    And I preview restoring inherited permissions
    Then the preview shows seeded spm0622 "member closed" gaining access
    And the preview omits seeded spm0622 "member open"
    When seeded spm0622 "member open" joins the group outside the Share menu
    And I submit the outdated restore preview
    Then the Share menu keeps the page unlinked
    When I preview restoring inherited permissions
    Then the preview shows seeded spm0622 "member closed" gaining access
    And the preview shows seeded spm0622 "member open" gaining access
    When I cancel restoring the unlinked page
    And I sign in as seeded spm0622 "member open" and cannot open the temporary share-menu page

  @cloud-page-sharing
  Scenario: A temporary policy failure hides the general audience until retry succeeds
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary custom-space share-menu page
    When I open the temporary share-menu page as owner
    And page permission reads are temporarily unavailable
    And I open the share panel
    Then no general audience is shown while permissions are unknown
    When I retry loading the page permissions
    Then the Share menu shows verified page permissions
