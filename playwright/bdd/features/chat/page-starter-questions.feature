@page-starter-questions
Feature: Start a chat using the contents of its parent page

  Background:
    Given Page ABC has a radio briefing and a dispatch database with a cobalt barge task
    When I create and open a chat under Page ABC
    Then its sources are the direct briefing and dispatch database
    And the chat offers questions about the radio code and the cobalt barge task
    And the shared chat composer has no private question controls

  @page-starter-live
  Scenario: Ask the configured AI about a task from a child database
    Then the starter questions fade in together
    When I select the suggested question about the cobalt barge task
    Then the conversation shows my selected question exactly once as a user message
    And the answer cites the task row and reports it unfinished without exposing internal field IDs
    And another reader opens the chat and sees the saved user message and answer

  @page-starter-recording @reduced-motion
  Scenario: Ask about a database task and see the related briefing in the answer
    Given the AI has not received any context from opening this chat
    Then the starter questions appear without animation
    When I select the suggested question about the cobalt barge task
    Then the conversation shows my selected question exactly once as a user message
    And the answer includes the radio code and the task with a citation for each
    And the AI received the briefing and only the selected database row

  @page-starter-recording @typed-inherited-sources
  Scenario: A typed question uses only the direct sources inherited from Page ABC
    Given a nested briefing also contains a harbor radio code
    When I type the database question "What is the harbor radio code from Radio briefing?"
    Then the answer cites the direct briefing and stays within the inherited sources

  @page-starter-live @zero-selected-employees
  Scenario: A typed headcount question finds the Employees database outside the chat parent
    Given a shared Employees database sits beside Page ABC and the chat has zero selected pages
    When I type the database question "How many employees do we have?"
    Then the answer gives the exact headcount and cites the Employees database with zero pages still selected
    When I return to the chat and ask "show me employees name"
    Then the single saved follow-up names each employee and its database link opens those rows

  @page-starter-live @database-question-clarification
  Scenario: Resolve a misspelling and clarify an unknown database without an access warning
    Given a shared Employees database sits beside Page ABC and the chat has zero selected pages
    And Employees and 5000_employees both appear in workspace title search
    When I type the database question "how many empplyees?"
    Then the chat gives the verified roster count with one database source
    When I type the database question "How many spectrometers do we have?"
    Then the chat asks which database to count with no sources or retry action
    When I type the database question "Employees"
    Then the chat gives the verified roster count with one database source

  @page-starter-live @ranked-employee-status
  Scenario: A typed summary uses employee statuses found by workspace search
    Given a shared Employees database sits beside Page ABC and the chat has zero selected pages
    And the Employees rows have searchable status values
    And a shared Departments database has annual budgets and zero pages are selected
    When I type the database question "sumamrize my employees status"
    Then the saved summary shows a current employee status and cites Employees
    When I type the database question "What's the total budget for departments?"
    Then the Departments answer is "$1,200.07" and cites the database
    When I type the database question "What is the total headcount target?"
    Then the Departments answer is "137" and cites the database

  @page-starter-live @database-budget-followup
  Scenario: Sum a numeric column after counting a shared database
    Given a shared Departments database has annual budgets and zero pages are selected
    When I type the database question "How many departments?"
    Then the Departments answer is "3" and cites the database
    When I type the database question "help me calculate the total budget for departments"
    Then the Departments answer is "$1,200.07" and cites the database
    And the budget answer and its source are still visible after reload
    When I type the database question "what is the toal head count ?"
    Then the Departments answer is "Headcount Target: 137" and cites the database
    When I type the database question "what is the total headcount target?"
    Then the Departments answer is "137" and cites the database

  @page-source-boundary
  Scenario: Add a linked database to a shared chat before sending the original question
    Given the radio briefing is the chat's only selected source
    When I ask about a link to the dispatch database
    Then the chat asks to add the dispatch database before sending my question
    When I edit the pending question and send the revised draft again
    And I choose to add the database and send my question
    Then the other reader sees "the briefing and database" in the chat sources and the original question exactly once

  @page-source-boundary
  Scenario: Choose one of two linked sources in the chat reply
    Given the radio briefing is the chat's only selected source
    When I send a question with links to Dispatch tasks and a second document
    And I select only the Dispatch tasks database in the reply
    And I choose to add the database and send my question
    Then the other reader sees "the briefing and database" in the chat sources and the original question exactly once

  @page-source-boundary @future-chat-interaction
  Scenario: Send with current sources when the server offers an unknown interaction
    Given the radio briefing is the chat's only selected source
    When I send a linked question and the server returns a future interaction type
    Then the chat shows its fallback as text and waits for my decision
    When I choose to send with the current sources
    Then the other reader sees "only the briefing" in the chat sources and the original question exactly once

  @page-source-boundary @page-wiki-discovery
  Scenario Outline: Consider a related workspace wiki page before sending a plain-language question
    Given the radio briefing is the chat's only selected source
    And the workspace wiki finds the dispatch database
    When I ask about Dispatch tasks in plain language
    Then the chat asks to add the dispatch database before sending my question
    When I choose to <action>
    Then the other reader sees "<selection>" in the chat sources and the original question exactly once

    Examples:
      | action                                | selection                 |
      | add the database and send my question | the briefing and database |
      | send with the current sources         | only the briefing         |
