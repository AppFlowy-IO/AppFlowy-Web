@database-interactions @grid @number-formats
Feature: Number formats
  As in Notion, a currency has its sign or code in front of the number, commas
  between the thousands and a point before the decimals. The editor holds the
  plain number, and an amount can be typed the way it is usually written.

  Background:
    Given a grid with a Number property

  Scenario: An amount in Norwegian kroner is shown, edited and read
    When I choose the number format "Norwegian krone"
    And I enter "2500" in the number cell of row 1
    Then the number cell of row 1 shows "NOK 2,500.00"
    When I open the number cell of row 1
    Then the number editor holds "2500"
    When I enter "2,500 NOK" in the number cell of row 2
    Then the number cell of row 2 shows "NOK 2,500.00"
    When I open the number cell of row 2
    Then the number editor holds "2500"
    When I enter "-1234.5" in the number cell of row 3
    Then the number cell of row 3 shows "-NOK 1,234.50"
    And the sum of the numbers reads "NOK 3,765.50"

  Scenario: Every format writes the same two numbers in its own way
    When I enter "2500" in the number cell of row 1
    And I enter "-1234.5" in the number cell of row 2
    Then the number formats write rows 1 and 2 like this
      | format             | row 1        | row 2          |
      | US dollar          | $2,500.00    | -$1,234.50     |
      | Canadian dollar    | CA$2,500.00  | -CA$1,234.50   |
      | Euro               | €2,500.00    | -€1,234.50     |
      | Pound              | £2,500.00    | -£1,234.50     |
      | Yen                | ¥2,500       | -¥1,235        |
      | Ruble              | RUB 2,500.00 | -RUB 1,234.50  |
      | Rupee              | ₹2,500.00    | -₹1,234.50     |
      | Won                | ₩2,500       | -₩1,235        |
      | Yuan               | CN¥2,500.00  | -CN¥1,234.50   |
      | Real               | R$2,500.00   | -R$1,234.50    |
      | Lira               | TRY 2,500.00 | -TRY 1,234.50  |
      | Rupiah             | IDR 2,500.00 | -IDR 1,234.50  |
      | Franc              | CHF 2,500.00 | -CHF 1,234.50  |
      | Hong Kong dollar   | HK$2,500.00  | -HK$1,234.50   |
      | New Zealand dollar | NZ$2,500.00  | -NZ$1,234.50   |
      | Krona              | SEK 2,500.00 | -SEK 1,234.50  |
      | Norwegian krone    | NOK 2,500.00 | -NOK 1,234.50  |
      | Mexican peso       | MX$2,500.00  | -MX$1,234.50   |
      | Rand               | ZAR 2,500.00 | -ZAR 1,234.50  |
      | New Taiwan dollar  | NT$2,500.00  | -NT$1,234.50   |
      | Danish krone       | DKK 2,500.00 | -DKK 1,234.50  |
      | Baht               | THB 2,500.00 | -THB 1,234.50  |
      | Forint             | HUF 2,500.00 | -HUF 1,234.50  |
      | Koruna             | CZK 2,500.00 | -CZK 1,234.50  |
      | Shekel             | ₪2,500.00    | -₪1,234.50     |
      | Chilean peso       | CLP 2,500    | -CLP 1,235     |
      | Philippine peso    | ₱2,500.00    | -₱1,234.50     |
      | Dirham             | AED 2,500.00 | -AED 1,234.50  |
      | Colombian peso     | COP 2,500.00 | -COP 1,234.50  |
      | Riyal              | SAR 2,500.00 | -SAR 1,234.50  |
      | Ringgit            | MYR 2,500.00 | -MYR 1,234.50  |
      | Leu                | RON 2,500.00 | -RON 1,234.50  |
      | Argentine peso     | ARS 2,500.00 | -ARS 1,234.50  |
      | Uruguayan peso     | UYU 2,500.00 | -UYU 1,234.50  |
      | Percent            | 250,000%     | -123,450%      |
      | Number with commas | 2,500        | -1,234.5       |
      | Number             | 2500         | -1234.5        |

  Scenario: Amounts can be typed the way they are usually written
    When I choose the number format "Euro"
    Then the number cell of row 1 reads these texts
      | text       | shown     | edited   |
      | €2,500     | €2,500.00 | 2500     |
      | 2,500.75   | €2,500.75 | 2500.75  |
      | 1.234,56 € | €1,234.56 | 1234.56  |
      | €1.234     | €1,234.00 | 1234     |
      | 1 234,50   | €1,234.50 | 1234.5   |
      | 1234.567   | €1,234.57 | 1234.567 |
      | 12,5       | €12.50    | 12.5     |
      | (42)       | -€42.00   | -42      |
    When I choose the number format "Percent"
    Then the number cell of row 1 reads these texts
      | text   | shown  | edited |
      | 50%    | 50%    | 0.5    |
      | 0.125  | 12.5%  | 0.125  |
      | 1,250% | 1,250% | 12.5   |
    # A text that is not a number is refused, and the cell keeps its number.
    When I type "about 50" in the number cell of row 1 and press Escape
    Then the number cell of row 1 shows "1,250%"

  Scenario: The amounts in a Text property become numbers
    When I change the property to Text and write
      | 2,500 NOK |
      | €1.234    |
      | 1.234,56  |
    And I change the property to Number
    Then the number cells show
      | 2500    |
      | 1234    |
      | 1234.56 |
    And the sum of the numbers reads "4968.56"

  Scenario: A filter reads an amount like a cell
    When I enter "2.5" in the number cell of row 1
    And I enter "25" in the number cell of row 2
    And I type "2,5" in a new number filter
    Then "2.5" is the only number in the grid, also after a reload

  Scenario: A space in an advanced filter does not break the page
    When I enter "2500" in the number cell of row 1
    And I enter "100" in the number cell of row 2
    And I filter the numbers for "2500"
    And I switch the filters to advanced mode
    And I type "2500 " in the advanced filter
    Then "2500" is the only number in the grid, also after a reload

  Scenario: A filter for 50% finds the percentages that show 50%
    When I choose the number format "Percent"
    And I enter "0.25" in the number cell of row 1
    And I enter "0.5" in the number cell of row 2
    And I enter "0.75" in the number cell of row 3
    And I type "50%" in a new number filter
    Then "50%" is the only number in the grid, also after a reload
    And the number filter holds "0.5"
