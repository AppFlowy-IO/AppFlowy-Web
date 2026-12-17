# Needs AppFlowy-Cloud-Premium#1743. Run with RUN_CLOUD_OWN_REMOVAL=1 until CI's Cloud image
# includes it, then remove the @cloud-own-removal tag and its entry in playwright.bdd.config.ts.
@shared-with-me-own-removal @cloud-own-removal
Feature: Removing your own access from "Shared with me"
  A member who removes their own access to a page or space no longer has it in the sidebar,
  whatever gave them that access. Reported with a private space shared through a workspace group:
  Web said "Access removed successfully" and the entry stayed, because the server answered OK and
  changed nothing.

  Scenario: A group member removes their own access to a page shared with their group
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary structured private-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    And the temporary share-menu group can view the temporary share-menu page
    When I sign in as seeded spm0622 "member closed" and open the temporary share-menu page
    Then "Shared with me" lists the temporary share-menu page
    When I remove my own access to the temporary share-menu page from "Shared with me"
    Then the sidebar no longer lists the temporary share-menu page
    When I reload the app and the sidebar has loaded
    Then the sidebar no longer lists the temporary share-menu page
    And the temporary share-menu page no longer opens for me

  Scenario: A group member removes their own access to a private space shared with their group
    Given I sign in as seeded spm0622 "owner 1"
    And I create a temporary structured private-space share-menu page
    And I create a temporary share-menu group with seeded spm0622 "member closed"
    And the temporary share-menu group can view the temporary share-menu private space
    When I sign in as seeded spm0622 "member closed" and open the temporary share-menu page
    Then "Shared with me" lists the temporary share-menu private space
    When I remove my own access to the temporary share-menu private space from "Shared with me"
    Then the sidebar no longer lists the temporary share-menu private space
    And the sidebar no longer lists the temporary share-menu page
    When I reload the app and the sidebar has loaded
    Then the sidebar no longer lists the temporary share-menu private space
    And the sidebar no longer lists the temporary share-menu page
    And the temporary share-menu page no longer opens for me
