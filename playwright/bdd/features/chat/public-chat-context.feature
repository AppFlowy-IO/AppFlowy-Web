@public-chat-context
Feature: Ask general and public questions in a workspace chat

  Background:
    Given a workspace chat has no selected pages and an unrelated LLM experiment document

  Scenario: Choose a follow-up to the question about large language models
    When I ask "what is llm" in the workspace chat
    Then I can send the suggested follow-up about how language models learn

  Scenario: Read an employee summary as document blocks during streaming and after reopening
    When I ask for an employee status summary with the default layout
    And the server starts a status summary with a table
    Then the editor shows the status heading and table while the answer is streaming
    When the server finishes the summary with a next-step checklist
    Then the saved summary preserves the status table and checklist after reopening

  Scenario: Tick the next steps that an answer offers and send them
    When I send a question with a controlled answer stream
    And the server answers with a choice of next steps
      | Search the workspace for Department |
      | Break the rows down by project      |
    And I tick "Break the rows down by project" in the answer
    Then ticking has not sent a question
    When I send what I ticked
    Then it is saved and shown as my question
      """
      Break the rows down by project
      """
    When the server answers "Project Tracker has nine rows."
    And I reopen the chat and tick every next step with the keyboard
    And I send what I ticked
    Then it is saved and shown as my question
      """
      - Search the workspace for Department
      - Break the rows down by project
      """

  Scenario: Switch between all four composer layouts in one conversation
    When I choose these layouts for successive questions
      | layout        | question                       |
      | Paragraph     | Summarize employee status.     |
      | Bullet list   | Which projects are running?    |
      | Numbered list | What are the onboarding steps? |
      | Table         | Compare the departments.       |
    Then all four answers reopen in the requested layouts

  Scenario: Send a typed workspace question while the parent source picker is unavailable
    Given the parent source picker cannot load its page tree
    When I ask "what is llm" in the workspace chat
    Then the answer appears with zero selected pages

  Scenario: Keep the draft and send it once after the question service recovers
    When the question service returns HTTP 503 as I send "what is llm"
    Then my draft is intact with a readable send error and the chat has no saved question
    When I resend the same draft
    Then the chat saves one question and its answer

  Scenario: Ask for an NVIDIA quote while web search is off
    When I ask "help me check the stock price of nvida" in the workspace chat
    Then the answer explains the live quote is unavailable and shows no unused source chips
    And reopening the chat still hides the unused sources

  Scenario: Enable web search and ask for an NVIDIA quote
    When I enable web search in the composer
    And I ask "help me check the stock price of nvida" in the workspace chat
    Then the answer shows the dated test quote and links to its web source
    And reopening the chat still links to the same web source

  Scenario: Choose how to verify a quote after a public search returns no usable price
    Given the public search cannot verify the price
    When I enable web search in the composer
    And I ask "help me check the stock price of nvida" in the workspace chat
    Then the answer explains the live quote is unavailable and shows no unused source chips
    And I can choose the suggested question about verifying the price

  @chat-progress
  Scenario Outline: Show only the reported search update while reading a selected page
    Given the experiment document is selected for this chat
    When I send a question with a controlled answer stream
    Then the chat waits without claiming it read or indexed any pages
    When the server reports "Reading pages for your question"
    And the server reports "<admission>"
    Then the chat shows the reported steps and never promises an index completion
    When the server answers "The experiment tracks response quality."
    Then the saved answer "The experiment tracks response quality." is visible after reopening without progress labels

    Examples:
      | admission            |
      | Search update queued |
      | Search update pending|

  @chat-progress
  Scenario Outline: Keep a public lookup limitation with the answer after reopening
    When I enable web search in the composer
    And I send a question with a controlled answer stream
    And the server reports "Searching the web"
    And the server reports "<status>"
    Then quote verification and workspace index updates have not been reported
    When the server answers "<answer>"
    Then the saved answer "<answer>" is visible after reopening without progress labels

    Examples:
      | status                                | answer                                                  |
      | Web search is temporarily unavailable | Web search was unavailable. I couldn't check the price. |
      | Web search found no results           | Web search returned no matching results for that price. |

  @chat-progress
  Scenario: Show source and search steps until a fast stream finishes writing the answer
    Given the experiment document is selected for this chat
    When I send a question with a controlled answer stream
    And the server reports "Reading pages for your question"
    And the server streams several lookup steps and begins writing the answer
    Then the partial answer and all reported lookup steps are visible while the stream is open
    When the server answers "tracks response quality."
    Then the saved answer "The experiment tracks response quality." is visible after reopening without progress labels

  @chat-progress
  Scenario: Stop a streaming answer and keep the partial text without its activity
    Given the experiment document is selected for this chat
    When I send a question with a controlled answer stream
    And the server reports "Reading pages for your question"
    And the server streams several lookup steps and begins writing the answer
    Then the partial answer and all reported lookup steps are visible while the stream is open
    When I stop generating the answer
    Then the saved answer "The experiment" is visible after reopening without progress labels

  @chat-progress
  Scenario Outline: Retry a workspace source error without posting a second question
    Given the experiment document is selected for this chat
    When I send a question with a controlled answer stream
    And the server reports "Reading pages for your question"
    And the server returns the chat source error "<reason>"
    Then the conversation offers Retry and explains "<explanation>"
    When I retry that same saved question
    And the server answers "The selected page is readable again."
    Then the saved answer "The selected page is readable again." is visible after reopening without progress labels

    Examples:
      | reason                       | explanation                                          |
      | CHAT_SOURCES_UNAVAILABLE     | Chat couldn't read its workspace sources.            |
      | CHAT_WORKSPACE_SYNC_REQUIRED | Workspace access information is out of sync.          |

  @chat-progress
  Scenario: Reopen an unanswered question and retry the saved turn
    Given the experiment document is selected for this chat
    When I send a question with a controlled answer stream
    And the server reports "Reading pages for your question"
    And the server returns the chat source error "CHAT_WORKSPACE_SYNC_REQUIRED"
    Then the conversation offers Retry and explains "If this continues, contact your workspace administrator."
    When I reopen the chat and retry my unanswered question
    And the server answers "The selected page is readable again."
    Then the saved answer "The selected page is readable again." is visible after reopening without progress labels
    And the reopened conversation has no unanswered question action

  @chat-progress
  Scenario: Reopen a workspace sync failure and retry inside the assistant's turn
    Given the experiment document is selected for this chat
    When I send a question with a controlled answer stream
    And the server reports "Reading pages for your question"
    And the server returns the chat source error "CHAT_WORKSPACE_SYNC_REQUIRED"
    Then the conversation offers Retry and explains "Workspace access information is out of sync."
    Given the server includes the recorded sync failure in the question's history
    When I reopen the chat and retry from the assistant's saved failure
    And the server answers "The selected page is readable again."
    Then the saved answer "The selected page is readable again." is visible after reopening without progress labels
    And the reopened conversation has no unanswered question action
