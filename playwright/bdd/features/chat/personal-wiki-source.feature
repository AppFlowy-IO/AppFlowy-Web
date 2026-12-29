@page-source-boundary @personal-wiki-source
Feature: Use a personal wiki source in a shared chat

  Scenario: Add a personal wiki favorite outside two saved chat sources
    Given my shared chat has two saved documents and a colleague has written an Aurora handover card
    When I favorite the handover card and ask the chat for its radio code
    Then the chat offers the original card from my personal wiki before sending
    When I inspect the card and choose to add it to the shared chat
    Then the other reader sees three saved sources and the answer includes the card’s radio code
