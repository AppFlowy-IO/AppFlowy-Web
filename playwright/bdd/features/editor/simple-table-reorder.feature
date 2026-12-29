@simple_table_reorder
Feature: Reorder an isolated simple table draft
  A move keeps each task with its owner and moves the column layout with the data.

  @DTB05
  Scenario: Move Support ahead of Launch, then put the due dates first
    Given an isolated draft contains the release roster
    When I enable its header row, center Owner and resize the roster columns
    Then the release roster keeps its column layout in this order
      | Item    | Owner  | Due |
      | Launch  | Nathan | Fri |
      | Review  | Annie  | Mon |
      | Support | Eva    | Tue |
    When I drag the Support row above Launch
    Then the release roster keeps its column layout in this order
      | Item    | Owner  | Due |
      | Support | Eva    | Tue |
      | Launch  | Nathan | Fri |
      | Review  | Annie  | Mon |
    When I drag the Due column before Item
    Then the release roster keeps its column layout in this order
      | Due | Item    | Owner  |
      | Tue | Support | Eva    |
      | Fri | Launch  | Nathan |
      | Mon | Review  | Annie  |
    When I visit another page and reopen the roster draft
    Then the release roster keeps its column layout in this order
      | Due | Item    | Owner  |
      | Tue | Support | Eva    |
      | Fri | Launch  | Nathan |
      | Mon | Review  | Annie  |

  Scenario: Drag a column in a roster with a merged title
    Given an isolated draft contains a roster below a title
    When I merge the range "A1:C1"
    And I drag the Due column before Owner below the title
    Then the title still spans the roster with its columns in this order
      | Launch  | Fri | Nathan |
      | Support | Tue | Eva    |

  @DTB07
  Scenario: Hold row 19 at the top edge until rows 02 and 03 scroll into view
    Given an isolated draft contains a long roster with 20 numbered owner pairs
    When I scroll to row 19 until rows 02 and 03 are offscreen
    And I drag row 19 through the upper edge and drop it between rows 02 and 03
    Then the long roster has row 19 in third place with every owner still paired
    And the roster stops scrolling after release and responds to the mouse wheel
    When I visit another page and reopen the roster draft
    Then the long roster has row 19 in third place with every owner still paired
