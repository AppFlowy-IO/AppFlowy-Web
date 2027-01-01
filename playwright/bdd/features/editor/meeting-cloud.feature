@meeting-cloud
Feature: Coordinate AI meetings across clients signed in to the same workspace

  Background:
    Given a new meeting workspace on current Cloud

  Scenario: Two devices start recording at the same time
    When Web and Desktop concurrently request the recording lease
    Then exactly one client owns the recording and the other cannot renew or release it
    And the other client can take over after the owner stops

  Scenario: Desktop listens for meetings while Web records
    Given Web owns the Cloud recording lease
    Then Cloud suppresses Desktop microphone detection and calendar reminders
    When Web returns its recording lease
    Then Desktop can detect a meeting and claim the reminder

  @meeting-expiry
  Scenario: The recorder disappears after a successful renewal
    Given Web owns the Cloud recording lease
    When Web renews its partially elapsed lease and disappears
    Then Desktop can take over only after the renewed lease expires
    And late Web requests cannot end the replacement recording

  Scenario: A calendar reminder reaches two clients without an active Desktop heartbeat
    When Web and Desktop concurrently claim the same meeting reminder
    Then only the winning client can repeat its claim
    And the other client can claim a later occurrence of the same call

  Scenario: The client that reserved a page cancels before writing it
    Given Desktop reserves a meeting page
    Then Web cannot cancel the reservation or publish a different page over it
    When Desktop cancels its reservation
    Then Web can reserve the page and a late Desktop cancellation has no effect

  Scenario: A meeting page is announced before its document arrives
    Given Desktop reserves a meeting page
    When Desktop publishes the page reference before syncing its document
    Then Web cannot open the missing document or reserve a duplicate page

  Scenario: A second Web session cannot take ownership of a live recording
    Given Web owns the Cloud recording lease
    Then another Web session cannot acquire, renew or release the recording or request its token
    When Web returns its recording lease
    Then the released session cannot request another token

  Scenario: Retrying publication of a meeting page does not create a duplicate
    Given Desktop reserves a meeting page
    When Desktop publishes the same meeting page twice
    Then Cloud returns that page to Web and suppresses another reminder

  @meeting-gateway
  Scenario: Gateway preserves recording ownership while supporting older clients
    Given Web owns the Cloud recording lease
    Then Gateway issues a token for the owner and rejects a different session
    When Web returns its recording lease
    Then Gateway rejects the stale session and accepts a legacy request without a session ID
