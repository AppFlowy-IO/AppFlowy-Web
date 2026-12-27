@grid-moved-row
Feature: Typing goes on when a number moves its row
  AppFlowy-Premium 1819. In a sorted grid, a new number moves its row to another place. The
  selection goes along with it, and nothing that somebody types on the way is lost.

  Scenario: Escape and Tab stay in the row when its number moves it out of sight
    Given a grid of 32 rows sorted by their numbers from 10 up
    And the window has room for the first rows only
    When I change the number 11 to 900 and press Escape
    Then the number 900 is selected and in sight
    When I press ArrowUp
    Then the number 41 is selected and in sight
    When I change the number 41 to 1 and press Tab
    Then the number 1 is in sight, and the text next to it is open
    And no key would have been lost on the way
    When I type "next" and press Enter
    Then the text next to the number 1 is "next"

  Scenario: A cell that I have left does not open again
    Given a grid of 24 rows sorted by their numbers from 10 up
    And the window has room for the first rows only
    When I open the first number with Shift+Tab, add "00" and press Enter
    Then no cell opens again, and the grid does not scroll
    When I open the first number with Shift+Tab, add "00" and click elsewhere
    Then no cell opens again, and the grid does not scroll
    # Escape selects the cell, so it goes along with the row.
    When I open the first number with Shift+Tab, add "00" and press Escape
    Then no cell opens again
    And the number 1200 is selected and in sight

  Scenario: The selection stays in sight below a page cover and among high rows
    Given a grid of 24 rows sorted by their numbers from 10 up
    And the rows have texts of up to 13 lines
    And the page has a cover
    # To the end, to a place just below the window, and to the middle.
    Then a changed number stays in sight and in use when I have just opened the page
      | number | becomes | key    |
      | 10     | 900     | Escape |
      | 11     | 18.5    | Escape |
      | 12     | 27.5    | Escape |
      | 13     | 901     | Tab    |

  Scenario: The column header does not cover a moved row, and I can scroll away from it
    Given a grid of 40 rows sorted by their numbers from 10 up
    And the window has room for the first rows only
    When I scroll until the column header covers some rows
    And I change a number so that its row moves to where the column header covers it
    Then the column header does not cover the moved row
    When I change another number and scroll on with Shift+Space
    Then the grid does not scroll back to the moved row

  Scenario: A number typed right after Tab is complete, although its row moves meanwhile
    Given a grid of 32 rows sorted by their numbers from 10 up
    And a second Number column
    And the window has room for the first rows only
    When I change the number 11 to 900 and go on with Tab, Tab and "-" before a slow computer moves the row
    Then the number 900 is in sight in the last row, and the second number next to it is open
    When I type "12.5" and press Enter
    Then the second number next to the number 900 is "-12.5"

  Scenario: What I type into a cell is saved, although I scroll the cell away
    Given a grid of 40 rows with a Number and a URL column
    And the window has room for the first rows only
    Then the first cell keeps what I type when I scroll it away and click elsewhere
      | column | text         |
      | Number | -12.5        |
      | URL    | appflowy.com |

  Scenario: What I type into a cell is saved, although a filter hides its row meanwhile
    Given a grid of 3 rows with a Number and a URL column
    And a filter shows only the rows without a number
    When I type "appflowy.com" next to the first number, and the row gets the number 5 meanwhile
    Then the grid has 2 rows
    When I delete the filter
    Then the text next to the number 5 is "appflowy.com"

  Scenario: Typing goes on in an embedded grid, although the row moves behind the rows that it shows
    Given a blank document page is open
    And it has an embedded grid of 30 rows sorted by their numbers from 10 up
    When I change the number 11 to 900 and press Tab
    Then the number 900 is in sight, and the text next to it is open
    And no key would have been lost on the way
    And the number 900 is in the last row, above "Load more (4)"
    When I type "next" and press Enter
    Then the text next to the number 900 is "next"
    # It stays there until I edit another row.
    When I change the number 34 to 34.5 and press Escape
    Then the number 35 is in the last row, above "Load more (5)"

  Scenario: A long text opens at its end, and an open cell leaves the grid where I scroll it
    Given a grid of 24 rows sorted by their numbers from 10 up
    And the rows have texts of up to 161 lines
    And the window has room for the first rows only
    When I open the text next to the number 11
    Then I see the cursor at the end of the text
    And the grid stays where I scroll it when the open cell comes back
    When I open the number 10
    Then the grid stays where I scroll it when the open cell comes back

  Scenario: An open cell that is off the screen does not take the keyboard from a search
    Given a grid of 32 rows sorted by their numbers from 10 up
    And the window has room for the first rows only
    When I search for "11", change that number to 900 and press Tab
    Then no row matches the search
    # Until I go on elsewhere, the open cell comes back with its row.
    When I undo the change
    And I type "next" into the open cell and press Enter
    And I search for "11", change that number to 900 and press Tab
    Then no row matches the search
    When I search for "9" and type "00" when the row is back
    Then the search field says "900", and the text of the row is still "next"
    When I clear the search, open the text "next" and scroll it away
    And I search for "9" and type "00" when the row is back
    Then the search field says "900", and the text of the row is still "next"
