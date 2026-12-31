@meeting-cloud @meeting-move
Feature: Move meeting notes between databases from Filed in
  Background:
    Given a new meeting workspace on current Cloud
    And I create one note in My meetings from the Web Meetings page

  Scenario: A new Cloud user moves the same note to a new meeting database and back
    When I create a meeting database called "Release reviews" from that note's Filed in cell
    Then the same meeting is filed only in "Release reviews" without leaving Meetings
    And the new filing and the meeting block survive a reload
    When I select the note's current database in Filed in
    Then Web stays on Meetings and sends no additional move
    When I move the note back to My meetings using Filed in
    Then the same meeting is filed only in "My meetings" without leaving Meetings
    And the new filing and the meeting block survive a reload

  Scenario: A meeting linked to a project moves without copying the two-way relation
    Given the meeting has a two-way relation with a project in another database
    When I create a meeting database called "Release reviews" from that note's Filed in cell
    Then Web warns about omitted properties and the project no longer links to the note
    And the same meeting is filed only in "Release reviews" without leaving Meetings
    And the new filing and the meeting block survive a reload
