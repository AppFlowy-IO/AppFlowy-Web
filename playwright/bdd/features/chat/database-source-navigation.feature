@chat-database-sources
Feature: Open a cited database from a saved chat answer

  Scenario Outline: Inspect the <source> database, its row and a document without leaving the conversation
    Given a saved chat answer cites the "<source>" database view and rows through two views
    When I select "View database" from that answer's database source
    Then the cited database displays the report row in the intended view
    When I return to the answer and select the cited report row
    Then the open row shows the report title
    When I open the row cited through the other view from the same source
    Then the side panel shows that row in the current conversation
    When I switch from the cited row to the release plan source
    Then the side panel shows the cited document and closing it preserves my draft

    Examples:
      | source   |
      | primary  |
      | embedded |

  Scenario: Read cited sources from the keyboard without renaming them
    Given a saved chat answer cites the "primary" database view and rows through two views
    When I open the release plan source and type
    Then the release plan keeps its name
    And Escape closes the panel and returns me to the release plan source
    When I open the report row from the database source and type
    Then the report row keeps its name
    And Escape closes the panel and returns me to the database source
