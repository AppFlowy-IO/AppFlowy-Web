Feature: Sidebar expansion across workspaces
  Scenario: Switching workspaces reveals the last page and remembers other expanded spaces
    Given I am signed in with isolated source and target workspaces
    And I have visited Sprint notes inside the target workspace's Projects space
    When I switch to the source workspace
    And I expand the Reference space to see its Release checklist
    And I switch to the target workspace
    Then Sprint notes is selected and visible under Projects without reloading
    And I can collapse and expand Projects while the empty space has no disclosure
    When I switch to the source workspace
    Then the Release checklist is still visible in Reference
    When I reload the source workspace
    Then the Release checklist is still visible in Reference
