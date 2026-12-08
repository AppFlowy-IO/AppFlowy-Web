@chat-database-sources
Feature: Open a cited database from a saved chat answer

  Scenario Outline: Open the <source> database view and its cited row
    Given a saved chat answer cites the "<source>" database view and one of its rows
    When I select "View database" from that answer's database source
    Then the cited database displays the report row in the intended view
    When I return to the answer and select the cited report row
    Then the open row shows the report title

    Examples:
      | source   |
      | primary  |
      | embedded |
