@chat-question-mentions
Feature: Mention pages and people in an AI chat question

  # Needs a Cloud whose AI service and Search take chat mentions: `mentions` in a question and in the
  # chat's settings. The feature is opt-in (RUN_CHAT_QUESTION_MENTIONS=1, or
  # `pnpm test:e2e:bdd:chat-mentions` against the local stack). The scenario tagged
  # @chat-mentions-recording also needs the model recorder (APPFLOWY_E2E_MODEL_RECORDER_URL).

  Background:
    Given a chat under a shared page reads one saved source, beside the pages Q3 Plan and Hiring plan
    And Annie Lee is a member of the workspace
    When I open the chat

  Scenario: Pick a person and two pages from the @ menu and send them with the question
    When I write a question that mentions Annie Lee, Q3 Plan and Hiring plan, picking each from the @ menu
    Then the message box holds the question with a pill for each mention
    And the sources chip adds the two pages to the saved source and leaves the person out
    When I send the question while the server holds it
    Then the request carries each mention with its place in the question
    And the question shows its pills before the server has saved it
    When the server saves the question
    Then the saved question shows the same pills
    And the chat's saved sources are unchanged

  Scenario: Read the cards of a person and a page, and open the page beside the chat
    Given I have sent a question that mentions Annie Lee, Q3 Plan and Hiring plan
    When I rest the pointer on the pill of "Annie Lee"
    Then the card of Annie Lee shows her name, her e-mail address and her role
    When I rest the pointer on the pill of "Q3 Plan"
    Then the card of Q3 Plan shows its title, where it is and what kind of page it is
    When I choose Open on the card
    Then Q3 Plan opens in the side panel, and the chat stays open

  Scenario: Open a card from the keyboard and close it with Escape
    Given I have sent a question that mentions Annie Lee, Q3 Plan and Hiring plan
    When I focus the pill of "Q3 Plan" and press "Shift+F10"
    Then the card of the page "Q3 Plan" is open with the focus on its "Open" button
    When I close the card with Escape
    Then the card is closed and the focus is back on the pill of "Q3 Plan"
    When I focus the pill of "Annie Lee" and press "ArrowDown"
    Then the card of the person "Annie Lee" is open with the focus in it
    When I close the card with Escape
    Then the card is closed and the focus is back on the pill of "Annie Lee"

  Scenario: Another member reads the question with its pills
    Given I have sent a question that mentions Annie Lee, Q3 Plan and Hiring plan
    When Annie Lee opens the chat in her own browser
    Then she sees the question with a pill for herself and for both pages

  Scenario: A guest who cannot open the pages sees no title of them and no e-mail address
    Given I have sent a question that mentions Annie Lee, Q3 Plan and Hiring plan
    And a guest is given the page of the chat, and no other page
    When the guest opens the chat in their own browser
    Then the guest sees "No access" in place of both pages
    And the guest sees the card of Annie Lee without her e-mail address

  Scenario: A renamed page shows its new title when the chat is opened again
    Given I have sent a question that mentions Annie Lee, Q3 Plan and Hiring plan
    When the page "Q3 Plan" is renamed to "Q3 Plan (final)"
    And I open the chat again
    Then the pill shows "Q3 Plan (final)", and the question is stored as it was sent

  Scenario: A page that a guest cannot open is refused, and the question comes back to the message box
    Given a guest is given the page of the chat, and no other page
    When I write a question that mentions Annie Lee, Q3 Plan and Hiring plan, picking each from the @ menu
    And I send the question
    Then the question is back in the message box, and the chat saved nothing
    And both page pills are marked "Not everyone in this workspace can open this page"
    When I remove both pages from the question
    And I send the question
    Then the saved question mentions Annie Lee alone

  @chat-mentions-recording
  Scenario: The AI reads the mentioned pages that are not among the chat's sources
    When I write a question that mentions Annie Lee, Q3 Plan and Hiring plan, picking each from the @ menu
    And I send the question and wait for the answer
    Then the answer gives the harbor radio code from Q3 Plan
    And the AI received the question with an alias in place of each mention
    And the AI read both mentioned pages and was told who Annie Lee is
    And the chat's saved sources are unchanged
