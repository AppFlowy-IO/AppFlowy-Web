@ai-meeting
Feature: Keep AI meeting notes and recordings consistent on Web

  Scenario: Start transcribing requests only the microphone in one click
    Given I have an empty AI meeting note
    When I try to record just my microphone
    Then Web streams only the microphone without sharing a tab
    When I stop transcription in the note
    Then the microphone is released and the transcript is saved

  Scenario: Opening a read-only feed preview leaves the original editor in control
    Given I am recording a meeting with tab audio and a microphone
    When I preview the same meeting in the database feed
    Then both audio sources keep streaming to the original note
    When the original meeting note becomes read-only
    Then both meeting audio sources stop

  Scenario: A feed preview is already open when recording starts
    Given I have an empty AI meeting note
    When I preview the same meeting in the database feed
    And I start recording the original note with both audio sources
    Then both audio sources keep streaming to the original note

  Scenario: Desktop starts the same meeting while Web is connecting
    Given I have an empty AI meeting note
    When Web has both audio sources and is waiting for a streaming token
    And a Desktop recording syncs to the same note
    Then both meeting audio sources stop
    And Web shows the recording on another device without writing any speech
    When the Desktop recorder pauses
    Then Web still cannot start a second recording

  Scenario: A failed server refresh does not end a meeting
    Given I am recording a meeting with tab audio and a microphone
    When the meeting availability check temporarily fails
    Then I see that availability is being rechecked
    And both audio sources keep streaming to the original note
    When the server confirms that meetings are enabled again
    Then the recorder returns to normal without asking for audio again
    When the server explicitly disables meetings
    Then both meeting audio sources stop

  Scenario: Returning from another page shows the latest unfinished words
    Given I am recording a meeting with tab audio and a microphone
    When I leave the note while the speaker is still talking
    Then the floating meeting controls show no partial transcript
    When I return through the meeting controls
    Then I see the latest words in the note before they are saved

  Scenario: Two tabs recover the same interrupted meeting
    Given I have an interrupted recording open for recovery in two tabs
    When I recover the interrupted transcript in both tabs
    Then only one tab inserts the unfinished sentence and requests a summary
    And the local meeting audio remains available without resuming capture

  Scenario: Transcription respects saved preferences while loading several meeting notes
    Given I open three meeting notes with speaker identification turned off
    Then I see no recording buttons until preferences load and usage is already being checked once
    When my meeting preferences arrive
    Then I can record any of the three notes without identifying speakers

  Scenario: Changing language while launching a Calendar meeting
    Given two Google Calendar meetings are starting soon
    When I start the first meeting and switch to Japanese during the Calendar check
    Then the first meeting opens and I can start the second reminder in Japanese

  Scenario: Desktop is recording in a different note in my workspace
    Given I have an empty AI meeting note
    And Desktop owns the workspace recording
    When I try to record just my microphone
    Then Web explains the Desktop conflict without opening a microphone

  Scenario: Desktop finishes filing a meeting while Web opens it
    Given two Google Calendar meetings are starting soon
    When I open the second meeting while Desktop files it
    Then Web opens the existing database row without making a new note or starting audio
