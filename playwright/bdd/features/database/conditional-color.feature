@conditional-color @dashboard-template-2 @cloud
Feature: Conditional color

  # What Notion's help page on database properties and the guides to its conditional color do:
  # https://www.notion.com/help/database-properties
  # The desktop app runs the same scenarios.

  Background:
    Given a workspace for the "Conditional color" use case

  # "For example, maybe you want all overdue tasks in a task database to be shown in red."
  Scenario: Overdue tasks stand out until they are done
    Given a "Tasks" database with these properties:
      | property | type   | options                        |
      | Status   | Select | Not started, In progress, Done |
      | Due      | Date   |                                |
    And "Tasks" has these rows:
      | Name             | Status      | Due       |
      | Send the invoice | In progress | today - 1 |
      | Book the venue   | Done        | today - 3 |
      | Write the agenda | Not started | today     |
      | Order the badges | Not started | today + 2 |
      | Collect ideas    |             |           |
    When I open the page "Tasks" from the sidebar
    And I open the color rules of the current view
    And I add a color rule for the property "Due"
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row              | color    |
      | Send the invoice | Camellia |
      | Book the venue   | Camellia |
      | Write the agenda |          |
      | Order the badges |          |
      | Collect ideas    |          |

    When I open the color rules of the current view
    And I add a color rule for the property "Status"
    And I set the condition of the color rule for "Status" to "Is"
    And I compare the color rule for "Status" with "Done"
    And I give the color rule for "Status" the color "Default"
    And I move the color rule for "Status" to the top
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row              | color    |
      | Send the invoice | Camellia |
      | Book the venue   |          |
    When I change the "Status" of "Send the invoice" to "Done" in the open grid
    Then the "Grid" shows these rule colors:
      | row              | color |
      | Send the invoice |       |

  Scenario: Cards have the color of their priority
    Given a "Launch" database with these properties:
      | property | type   | options                  |
      | Stage    | Select | To do, In progress, Done |
      | Priority | Select | P3, P2, P0, P1           |
    And "Launch" has these rows:
      | Name                 | Stage       | Priority |
      | Fix the checkout     | In progress | P0       |
      | Update the help page | To do       | P1       |
      | Tidy the backlog     | To do       | P2       |
      | Thank the testers    | Done        |          |
    And "Launch" has these views:
      | view   | layout | settings         |
      | Sprint | Board  | grouped by Stage |
    When I open the page "Launch" from the sidebar
    And I switch to the "Sprint" view tab
    And I open the color rules of the current view
    And I add a color rule for the property "Priority"
    And I close the settings
    Then the "Board" shows these rule colors:
      | row                  | color    |
      | Fix the checkout     | Camellia |
      | Update the help page | Papaya   |
      | Tidy the backlog     | Lilac    |
      | Thank the testers    |          |

    When I open the color rules of the current view
    And I turn off "Match option" of the color rule for "Priority"
    And I give the color rule for "Priority" the color "Azure"
    Then the "Board" shows these rule colors:
      | row                  | color |
      | Fix the checkout     | Azure |
      | Update the help page | Azure |
      | Tidy the backlog     | Azure |
      | Thank the testers    |       |
    When I set the condition of the color rule for "Priority" to "Is"
    Then the "Board" shows these rule colors:
      | row                  | color |
      | Fix the checkout     |       |
      | Update the help page |       |
      | Tidy the backlog     |       |
    When I compare the color rule for "Priority" with "P0"
    And I close the settings
    Then the "Board" shows these rule colors:
      | row                  | color |
      | Fix the checkout     | Azure |
      | Update the help page |       |
      | Tidy the backlog     |       |

  # Guides color what expires in steps. "…choose whether you’d like to apply the color to the entire
  # row or just the property that your rule applies to."
  Scenario: Renewals stand out by the days that are left
    Given a "Subscriptions" database with these properties:
      | property  | type    | options                                      |
      | Renews    | Date    |                                              |
      | Days left | Formula | dateBetween(prop("Renews"), today(), "days") |
    And "Subscriptions" has these rows:
      | Name          | Renews     |
      | Domain name   | today - 3  |
      | Design tool   | today + 5  |
      | Cloud storage | today + 30 |
      | Free trial    |            |
    When I open the page "Subscriptions" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property  | condition | value | color    | apply to      |
      | Days left | <         | 0     | Camellia | Entire row    |
      | Days left | ≤         | 7     | Papaya   | This property |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row           | color    | Days left |
      | Domain name   | Camellia | Camellia  |
      | Design tool   |          | Papaya    |
      | Cloud storage |          |           |
      | Free trial    |          |           |

  Scenario: Nights have the color of the hours slept
    Given a "Sleep log" database with these properties:
      | property | type   | options |
      | Hours    | Number |         |
    And "Sleep log" has these rows:
      | Name      | Hours |
      | Monday    | 8.5   |
      | Tuesday   | 6.5   |
      | Wednesday | 4     |
      | Thursday  | 7.5   |
      | Friday    |       |
    When I open the page "Sleep log" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property | condition | value | color    |
      | Hours    | ≥         | 8     | Grass    |
      | Hours    | ≤         | 7     | Mango    |
      | Hours    | ≤         | 5     | Camellia |
    Then the "Grid" shows these rule colors:
      | row       | color |
      | Monday    | Grass |
      | Tuesday   | Mango |
      | Wednesday | Mango |
      | Thursday  |       |
      | Friday    |       |
    When I drag the last color rule to the top
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row       | color    |
      | Tuesday   | Mango    |
      | Wednesday | Camellia |
    When I change the "Hours" of "Friday" to "8" in the open grid
    Then the "Grid" shows these rule colors:
      | row    | color |
      | Friday | Grass |

  # A percentage is stored as a fraction, like in Notion: 50% is 0.5.
  Scenario: Newsletters that at least half of the readers open stand out
    Given a "Newsletters" database with these properties:
      | property  | type   | options |
      | Open rate | Number | Percent |
    And "Newsletters" has these rows:
      | Name   | Open rate |
      | Spring | 0.25      |
      | Summer | 0.5       |
      | Autumn | 0.75      |
      | Winter |           |
    When I open the page "Newsletters" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property  | condition | value | color |
      | Open rate | ≥         | 50%   | Grass |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row    | color |
      | Spring |       |
      | Summer | Grass |
      | Autumn | Grass |
      | Winter |       |

  # "Conditional color is available on the following views": table, calendar, timeline, list, board
  # and feed.
  Scenario: The most popular posts stand out in every layout
    Given a "Content" database with these properties:
      | property | type   | options              |
      | Channel  | Select | Blog, Video, Podcast |
      | Views    | Number |                      |
      | Start    | Date   |                      |
      | End      | Date   |                      |
    And "Content" has these rows:
      | Name          | Channel | Views  | Start | End       |
      | Launch film   | Video   | 740000 | today | today + 2 |
      | Founder story | Blog    | 500000 | today | today + 1 |
      | Weekly tips   | Podcast | 12000  | today | today + 3 |
    And "Content" has these views:
      | view    | layout   | settings          |
      | Roadmap | Timeline | from Start to End |
    When I open the page "Content" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property | condition | value  | color |
      | Views    | ≥         | 500000 | Jade  |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row           | color |
      | Launch film   | Jade  |
      | Founder story | Jade  |
      | Weekly tips   |       |
    When I change the view layout to "Calendar"
    Then the "Calendar" shows these rule colors:
      | row           | color |
      | Launch film   | Jade  |
      | Founder story | Jade  |
      | Weekly tips   |       |
    When I change the view layout to "Board"
    Then the "Board" shows these rule colors:
      | row           | color |
      | Launch film   | Jade  |
      | Founder story | Jade  |
      | Weekly tips   |       |
    When I change the view layout to "Gallery"
    Then the "Gallery" shows these rule colors:
      | row           | color |
      | Launch film   | Jade  |
      | Founder story | Jade  |
      | Weekly tips   |       |
    When I change the view layout to "List"
    Then the "List" shows these rule colors:
      | row           | color |
      | Launch film   | Jade  |
      | Founder story | Jade  |
      | Weekly tips   |       |
    When I change the view layout to "Feed"
    Then the "Feed" shows these rule colors:
      | row         | color |
      | Launch film | Jade  |

    When I switch to the "Roadmap" view tab
    And I open the color rules of the current view
    And I add these color rules:
      | property | condition | value  | color |
      | Views    | <         | 500000 | Lilac |
    And I close the settings
    Then the "Timeline" shows these rule colors:
      | row           | color |
      | Launch film   |       |
      | Founder story |       |
      | Weekly tips   | Lilac |

  Scenario: Books have the color of their first genre
    Given a "Reading list" database with these properties:
      | property | type         | options               |
      | Favorite | Checkbox     |                       |
      | Genres   | Multi-select | Travel, Novel, Essays |
    And "Reading list" has these rows:
      | Name          | Favorite | Genres        |
      | Night train   | yes      | Novel, Travel |
      | Letters home  | no       | Essays, Novel |
      | Coastal walks | no       | Travel        |
      | Borrowed book | yes      |               |
    When I open the page "Reading list" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property | color | apply to      |
      | Favorite | Mango | This property |
      | Genres   |       |               |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row           | color    | Favorite |
      | Night train   | Lilac    | Mango    |
      | Letters home  | Camellia | Camellia |
      | Coastal walks | Mauve    | Mauve    |
      | Borrowed book |          | Mango    |
    When I give the select option "Travel" the color "jade"
    Then the "Grid" shows these rule colors:
      | row           | color | Favorite |
      | Coastal walks | Jade  | Jade     |

  # Rollups and relations since November 2025: "turn them green at 100%".
  @timeout:240000
  Scenario: Projects turn green when all their tasks are done
    Given a "Steps" database with these properties:
      | property | type   | options |
      | Progress | Number |         |
    And "Steps" has these rows:
      | Name   | Progress |
      | Sketch | 100      |
      | Build  | 40       |
      | Survey | 100      |
    And a "Projects" database with these properties:
      | property | type     | options                  |
      | Steps    | Relation | Steps                    |
      | Complete | Rollup   | Steps: Progress, average |
    And "Projects" has these rows:
      | Name       | Steps         |
      | Website    | Sketch, Build |
      | Newsletter | Survey        |
      | Podcast    |               |
    When I open the page "Projects" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property | condition | value | color |
      | Complete | =         | 100   | Grass |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row        | color |
      | Website    |       |
      | Newsletter | Grass |
      | Podcast    |       |
    When I open the page "Steps" from the sidebar
    And I change the "Progress" of "Build" to "100" in the open grid
    And I open the page "Projects" from the sidebar
    Then the "Grid" shows these rule colors:
      | row        | color |
      | Website    | Grass |
      | Newsletter | Grass |
      | Podcast    |       |

  Scenario: A duplicated view starts with the same rules and then has its own
    Given a "Roadmap" database with these properties:
      | property | type   | options            |
      | Team     | Select | Web, Mobile, Cloud |
    And "Roadmap" has these rows:
      | Name          | Team   |
      | Dark mode     | Web    |
      | Offline pages | Mobile |
      | Faster search | Cloud  |
    When I open the page "Roadmap" from the sidebar
    And I open the color rules of the current view
    And I add a color rule for the property "Team"
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row           | color    |
      | Dark mode     | Mauve    |
      | Offline pages | Lilac    |
      | Faster search | Camellia |
    When I duplicate the "Grid" view
    Then the database view tab bar has 2 tabs
    When I switch to the "Grid (Copy)" view tab
    Then the "Grid" shows these rule colors:
      | row           | color    |
      | Dark mode     | Mauve    |
      | Offline pages | Lilac    |
      | Faster search | Camellia |
    When I open the color rules of the current view
    And I delete the color rule for "Team"
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row           | color |
      | Dark mode     |       |
      | Offline pages |       |
      | Faster search |       |
    When I switch to the "Grid" view tab
    Then the "Grid" shows these rule colors:
      | row           | color    |
      | Dark mode     | Mauve    |
      | Offline pages | Lilac    |
      | Faster search | Camellia |

    When I reload the database page
    And I switch to the "Grid" view tab
    Then the "Grid" shows these rule colors:
      | row           | color    |
      | Dark mode     | Mauve    |
      | Offline pages | Lilac    |
      | Faster search | Camellia |
