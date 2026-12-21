@meeting-cloud @meeting-browser
Feature: Web honors meeting ownership on a connected Cloud

  Background:
    Given a new meeting workspace on active Cloud

  Scenario: Desktop is already recording in another note
    Given I have opened a Cloud meeting note in Web
    And Desktop starts recording in my Cloud workspace
    When I attempt microphone transcription in Web
    Then Web reports the Desktop conflict before requesting audio or a token
    When Desktop releases its Cloud recording
    And I attempt microphone transcription in Web
    Then Web streams audio using the newly granted recording session
    And Web renews the recording with the same session ID
    And Desktop cannot take over until I stop transcription in Web

  Scenario: A Desktop heartbeat takes priority over a Web reminder
    Given Desktop is listening for my scheduled meeting
    When Web checks the same calendar event with Cloud
    Then Desktop alone can show the upcoming meeting reminder

  Scenario: Desktop files the meeting after Web has already shown a reminder
    Given Web has claimed the upcoming meeting reminder
    When Desktop publishes a note for that meeting
    And I start the same meeting from the visible Web reminder
    Then Web opens the Desktop note without creating another one or starting transcription

  @meeting-rollout
  Scenario: An open Web tab sees coordination turn on
    Given I have opened a Cloud meeting note while coordination is disabled
    When coordination is activated and Desktop starts recording
    And I start transcription from the tab that cached the disabled flag
    Then Web reports the Desktop conflict before requesting audio or a token
