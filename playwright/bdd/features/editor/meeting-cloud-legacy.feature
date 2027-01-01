@meeting-legacy
Feature: Use AI meeting notes on a Cloud release before recording coordination

  Scenario: A server that omits the capability still supports microphone transcription
    Given a Cloud workspace from before recording coordination
    And I have opened a Cloud meeting note in Web
    When I attempt microphone transcription in Web
    Then Web streams audio without sending any lease request or recording session ID

  Scenario: A server without the preferences endpoint still offers recording
    Given a Cloud workspace from before recording coordination
    When I open a meeting note on Cloud without meeting preferences
    Then Web hides unsupported meeting settings and still offers transcription
