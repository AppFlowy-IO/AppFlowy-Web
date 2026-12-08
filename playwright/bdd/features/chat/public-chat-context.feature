@public-chat-context
Feature: Ask general and public questions in a workspace chat

  Background:
    Given a workspace chat has no selected pages and an unrelated LLM experiment document

  Scenario: Choose a follow-up to the question about large language models
    When I ask "what is llm" in the workspace chat
    Then I can send the suggested follow-up about how language models learn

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
