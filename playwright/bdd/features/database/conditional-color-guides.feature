@conditional-color @dashboard-template-2 @cloud
Feature: Conditional color in the use cases of Notion's product guides

  # Each scenario starts with the words of the guide it is made from. The desktop app runs the same
  # ones with the same data, rules and colors.

  Background:
    Given a workspace for the "Product guides" use case

  # "Once you’ve related your docs to your tasks database, you can use a rollup property to show
  # how many incomplete tasks relate to a particular document."
  # https://www.notion.com/help/guides/documents-database-for-product-teams
  # The numbers that get a color are ours.
  @timeout:240000
  Scenario: Documents show how many tasks are left to do
    Given a "Tasks" database with these properties:
      | property | type     | options |
      | Done     | Checkbox |         |
    And "Tasks" has these rows:
      | Name                     | Done |
      | Rank exact matches first | no   |
      | Handle typos             | no   |
      | Measure the speed        | no   |
      | Draw the sequence        | yes  |
      | Plan the migration       | yes  |
      | Review with finance      | no   |
      | Map the columns          | yes  |
      | List the error messages  | yes  |
      | Collect open questions   | no   |
    And a "Documents" database with these properties:
      | property   | type     | options                      |
      | Tasks      | Relation | Tasks                        |
      | Open tasks | Rollup   | Tasks: Done, count unchecked |
    And "Documents" has these rows:
      | Name              | Tasks                                                      |
      | Search spec       | Rank exact matches first, Handle typos, Measure the speed  |
      | Billing RFC       | Draw the sequence, Plan the migration, Review with finance |
      | Import spec       | Map the columns, List the error messages                   |
      | Launch brainstorm |                                                            |
    When I open the page "Documents" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property   | condition                   | value | color    |
      | Tasks      | Is empty                    |       | Default  |
      | Open tasks | Equals                      | 0     | Grass    |
      | Open tasks | Is greater than or equal to | 3     | Camellia |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row               | color    |
      | Search spec       | Camellia |
      | Billing RFC       |          |
      | Import spec       | Grass    |
      | Launch brainstorm |          |

    # The last open task is done on its own page, in the other database.
    When I open the page "Tasks" from the sidebar
    And I open the row "Review with finance" in the peek from the grid
    And I toggle the "Done" checkbox in the peek
    And I close the peek with the close button
    And I open the page "Documents" from the sidebar
    Then the "Grid" shows these rule colors:
      | row         | color    |
      | Search spec | Camellia |
      | Billing RFC | Grass    |

    When I open the color rules of the current view
    And I delete the color rule for "Tasks"
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row               | color |
      | Launch brainstorm | Grass |
    When I link "Collect open questions" in the "Tasks" property of "Launch brainstorm"
    Then the "Grid" shows these rule colors:
      | row               | color |
      | Launch brainstorm |       |

    When I reload the database page
    And I open the page "Documents" from the sidebar
    Then the "Grid" shows these rule colors:
      | row               | color    |
      | Search spec       | Camellia |
      | Billing RFC       | Grass    |
      | Import spec       | Grass    |
      | Launch brainstorm |          |

  # "Another use case for this is generating URLs by converting different tags to text, then
  # combining them into a URL. Like in the case of this UTM link generator:"
  # https://www.notion.com/help/guides/write-formulas-that-extend-capabilities-of-databases
  # The formula is the guide's. It returns the link, or one sentence when any of the three values
  # is missing, or nothing without a URL. The guide has tags and no database, so the table is ours.
  Scenario: Campaign links show that something is missing
    Given the window is 1600 by 1200 pixels
    And a "Campaigns" database with these properties:
      | property     | type    | options                                                                                                                                                                                                                                                                                                   |
      | UTM Medium   | Text    |                                                                                                                                                                                                                                                                                                           |
      | UTM Source   | Text    |                                                                                                                                                                                                                                                                                                           |
      | UTM Campaign | Text    |                                                                                                                                                                                                                                                                                                           |
      | URL          | URL     |                                                                                                                                                                                                                                                                                                           |
      | UTM link     | Formula | ifs(empty(prop("URL")), "", empty(prop("UTM Source")) or empty(prop("UTM Medium")) or empty(prop("UTM Campaign")), "You must enter medium, source and campaign name.", prop("URL") + "?utm_source=" + prop("UTM Source") + "&utm_medium=" + prop("UTM Medium") + "&utm_campaign=" + prop("UTM Campaign")) |
    And "Campaigns" has these rows:
      | Name              | UTM Medium | UTM Source | UTM Campaign | URL                         |
      | Spring newsletter | email      | newsletter | spring       | https://appflowy.com/spring |
      | Partner banner    | banner     | partner    | spring       | https://appflowy.com/spring |
      | Summer newsletter | Email      | newsletter |              | https://appflowy.com/summer |
      | Podcast ad        |            | podcast    | summer       | https://appflowy.com/summer |
      | Reminder          | email      | newsletter | summer       |                             |
      | Idea              |            |            |              |                             |
    When I open the page "Campaigns" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property   | condition    | value          | color    | apply to      |
      | UTM link   | Starts with  | You must enter | Camellia | Entire row    |
      | UTM Medium | Is           | email          | Azure    | This property |
      | UTM link   | Is not empty |                | Grass    | Entire row    |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row               | color    | UTM Medium |
      | Spring newsletter | Grass    | Azure      |
      | Partner banner    | Grass    | Grass      |
      | Summer newsletter | Camellia | Camellia   |
      | Podcast ad        | Camellia | Camellia   |
      | Reminder          |          | Azure      |
      | Idea              |          |            |

    # "Open pages on the right side of the database. The rest of the database view continues to be
    # interactive on the left." https://www.notion.com/help/views-filters-and-sorts
    When I open the row "Summer newsletter" in the peek from the grid
    And I set the "UTM Campaign" text property in the peek to "summer"
    Then the "Grid" shows these rule colors:
      | row               | color | UTM Medium |
      | Summer newsletter | Grass | Azure      |
    When I set the "UTM Medium" text property in the peek to "email blast"
    Then the "Grid" shows these rule colors:
      | row               | color | UTM Medium |
      | Summer newsletter | Grass | Grass      |
    When I close the peek with the close button
    Then the "Grid" shows these rule colors:
      | row               | color | UTM Medium |
      | Spring newsletter | Grass | Azure      |
      | Summer newsletter | Grass | Grass      |

  # "You can group by sprint to see the tasks in each sprint. You can group by priority to see what
  # project you should tackle next."
  # https://www.notion.com/help/guides/this-project-management-system-helps-your-engineering-team-track-every-initiative
  # "…move high-priority, unfinished tasks to the next sprint, and put deprioritized tasks in the
  # backlog…" https://www.notion.com/help/guides/product-engineering-notion-sprint-planning
  # The board comes from the first guide and the backlog from the second. That a card without a
  # sprint has a color as well is ours.
  Scenario: High priority stands out on the sprint board and in the backlog
    Given a "Product tasks" database with these properties:
      | property | type         | options                            |
      | Status   | Select       | Not started, In progress, Complete |
      | Priority | Select       | P1, P2, P3                         |
      | Sprints  | Multi-select | Sprint 1, Sprint 2                 |
    And "Product tasks" has these rows:
      | Name               | Status      | Priority | Sprints            |
      | Share sheet        | In progress | P1       | Sprint 1, Sprint 2 |
      | Emoji tooltips     | Not started | P3       | Sprint 2           |
      | Emoji autocomplete | Not started | P2       |                    |
      | Crash on startup   | Not started | P1       |                    |
      | Rename the tabs    | Not started | P3       |                    |
      | Old icons          | Complete    | P3       |                    |
      | Dark mode toggle   |             |          |                    |
    And "Product tasks" has these views:
      | view       | layout | settings                                                                       |
      | By sprints | Board  | grouped by Sprints                                                             |
      | Backlog    | Grid   | sorted by Priority ascending where Sprints is empty and Status is not Complete |
    When I open the page "Product tasks" from the sidebar
    And I switch to the "By sprints" view tab
    And I open the color rules of the current view
    And I add these color rules:
      | property | condition | value    | color    |
      | Status   | Is        | Complete | Default  |
      | Priority | Is        | P1       | Camellia |
      | Sprints  | Is empty  |          | Mango    |
    And I close the settings
    Then the "Board" shows these rule colors:
      | row                | color    |
      | Share sheet        | Camellia |
      | Emoji tooltips     |          |
      | Emoji autocomplete | Mango    |
      | Crash on startup   | Camellia |
      | Rename the tabs    | Mango    |
      | Old icons          |          |
      | Dark mode toggle   | Mango    |

    # A task is planned by dragging its card. A task of two sprints has two cards, and both change.
    When I drag the card "Emoji autocomplete" to the board column "Sprint 2"
    Then the "Board" shows these rule colors:
      | row                | color |
      | Emoji autocomplete |       |
    When I open the row "Share sheet" in the peek from the board view
    And I set "Status" to "Complete" on the open page
    And I close the peek with the close button
    Then the "Board" shows these rule colors:
      | row              | color    |
      | Share sheet      |          |
      | Crash on startup | Camellia |

    When I switch to the "Backlog" view tab
    Then the grid shows these rows
      | Crash on startup |
      | Rename the tabs  |
      | Dark mode toggle |
    When I open the color rules of the current view
    And I add these color rules:
      | property | condition | value | color    |
      | Priority | Is        | P1    | Camellia |
      | Priority | Is empty  |       | Mango    |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row              | color    |
      | Crash on startup | Camellia |
      | Rename the tabs  |          |
      | Dark mode toggle | Mango    |
    When I change the "Priority" of "Dark mode toggle" to "P1" in the open grid
    Then the "Grid" shows these rule colors:
      | row              | color    |
      | Crash on startup | Camellia |
      | Rename the tabs  |          |
      | Dark mode toggle | Camellia |

  # "Create a filtered view of all docs where the verification property is either expired, or left
  # blank." "Review verified docs that are soon to expire…" "…you can mark a document as infinitely
  # verified so that it will never expire…"
  # https://www.notion.com/help/guides/build-a-docs-first-culture-with-a-beautiful-team-wiki-powered-by-a-database
  # AppFlowy has no verification. A date and a checkbox stand for it. The view is not filtered here,
  # so that it also shows which pages stay plain.
  Scenario: Wiki pages that have to be verified again stand out in a list
    Given a "Wiki" database with these properties:
      | property       | type     | options |
      | Verified until | Date     |         |
      | Never expires  | Checkbox |         |
    And "Wiki" has these rows:
      | Name              | Verified until | Never expires |
      | Vacation policy   | today - 1      | no            |
      | Expense policy    | today          | no            |
      | Laptop setup      | today + 7      | no            |
      | Brand guidelines  | today + 8      | no            |
      | Triage process    |                | no            |
      | Company values    |                | yes           |
      | Mission statement | today - 90     | yes           |
    And "Wiki" has these views:
      | view      | layout | settings |
      | To verify | List   |          |
    When I open the page "Wiki" from the sidebar
    And I switch to the "To verify" view tab
    And I open the color rules of the current view
    And I add these color rules:
      | property       | condition            | value       | color    |
      | Never expires  | Checked              |             | Default  |
      | Verified until | Is empty             |             | Papaya   |
      | Verified until | Is before            | Today       | Camellia |
      | Verified until | Is relative to today | Next 7 days | Mango    |
    And I close the settings
    Then the "List" shows these rule colors:
      | row               | color    |
      | Vacation policy   | Camellia |
      | Expense policy    | Mango    |
      | Laptop setup      | Mango    |
      | Brand guidelines  |          |
      | Triage process    | Papaya   |
      | Company values    |          |
      | Mission statement |          |

    # The owner takes the verification away, and gives a new one.
    When I open the row "Brand guidelines" in the peek from the list view
    And I clear "Verified until" on the open page
    Then the "List" shows these rule colors:
      | row              | color  |
      | Brand guidelines | Papaya |
    When I set "Verified until" to "today + 30" on the open page
    And I close the peek with the close button
    Then the "List" shows these rule colors:
      | row              | color |
      | Brand guidelines |       |

    # On Web, only documents have a lock in their menu. A page that was locked elsewhere is read-only
    # here, too.
    Given the page "Wiki" was locked in the desktop app
    Then I am not offered the color rules
    And the "List" shows these rule colors:
      | row               | color    |
      | Vacation policy   | Camellia |
      | Laptop setup      | Mango    |
      | Triage process    | Papaya   |
      | Mission statement |          |
    When I switch to the dark theme
    Then the "List" shows these rule colors:
      | row              | color    |
      | Vacation policy  | Camellia |
      | Expense policy   | Mango    |
      | Laptop setup     | Mango    |
      | Brand guidelines |          |
      | Triage process   | Papaya   |
      | Company values   |          |

  # "You can include a list in a new hire's onboarding materials so they know what they need to
  # complete (and you get transparency into what they've done so far)."
  # "30-day check-in — it's important to touch base with new employees…"
  # "With a new hire template, you can make sure everyone gets what they need to start work."
  # https://www.notion.com/help/guides/grow-with-quality-using-these-systems-to-track-applicants-and-onboard-new-hires
  # The guide has a board by status and a list on each page. Here the list is a checklist property,
  # the view is a gallery, and the template fills in the start date.
  Scenario: New hires stand out until their setup is complete
    Given the window is 1600 by 1200 pixels
    And a "New hires" database with these properties:
      | property   | type      | options |
      | Start date | Date      |         |
      | Setup      | Checklist |         |
    And "New hires" has these rows:
      | Name  | Start date | Setup                              |
      | Ana   | today - 10 | [x] Account, [ ] Laptop, [ ] Badge |
      | Bruno | today - 30 | [x] Account, [x] Laptop, [ ] Badge |
      | Chen  | today - 31 | [x] Account, [x] Laptop, [ ] Badge |
      | Dara  | today - 60 | [x] Account, [x] Laptop, [x] Badge |
      | Elif  | today - 5  | [x] Account, [x] Laptop            |
      | Femi  | today + 7  | [ ] Account, [ ] Laptop, [ ] Badge |
      | Gus   | today - 45 |                                    |
      | Ivo   | today + 14 | [x] Account, [x] Laptop, [x] Badge |
    And "New hires" has these views:
      | view    | layout  | settings |
      | Welcome | Gallery |          |
    When I open the page "New hires" from the sidebar
    And I switch to the "Welcome" view tab
    And I open the color rules of the current view
    And I add these color rules:
      | property   | condition            | value        | color    |
      | Start date | Is after             | Today        | Default  |
      | Setup      | Is complete          |              | Grass    |
      | Start date | Is relative to today | Past 30 days | Azure    |
      | Setup      | Is incomplete        |              | Camellia |
    And I close the settings
    Then the "Gallery" shows these rule colors:
      | row   | color    |
      | Ana   | Azure    |
      | Bruno | Azure    |
      | Chen  | Camellia |
      | Dara  | Grass    |
      | Elif  | Grass    |
      | Femi  |          |
      | Gus   | Camellia |
      | Ivo   |          |

    # The last task of a setup is done on the page of the new hire.
    When I open the row "Chen" in the peek from the gallery view
    And I complete the task "Badge" of "Setup" on the open page
    And I close the peek with the close button
    Then the "Gallery" shows these rule colors:
      | row  | color |
      | Chen | Grass |

    # A template fills in the start date, and the new card has its color at once.
    Given the row template "New hire" fills in "Start date" with today
    When I create a row named "Hana" from the row template "New hire"
    And I close the peek with the close button
    Then the "Gallery" shows these rule colors:
      | row  | color    |
      | Hana | Azure    |
      | Gus  | Camellia |

  # "Check the Q&A Log for records stuck in Needs agent review, Needs human review, or Approved.
  # Make sure every proposal has a reviewer and every approved record reaches Published."
  # https://www.notion.com/help/guides/self-improving-answer-bot
  # A record can be "missing its evidence, destination, or reviewer". "If Answer is not empty, this
  # is a completed Answer."
  # The reviewer is a select here, as in the desktop app, whose local account knows no other people.
  Scenario: Questions that are stuck stand out in the log of an answer bot
    Given the window is 1600 by 1200 pixels
    And a "Q&A log" database with these properties:
      | property             | type   | options                                                               |
      | Reviewer             | Select | Dana, Eli                                                             |
      | Proposed destination | URL    |                                                                       |
      | Status               | Select | Needs agent review, Needs human review, Approved, Published, Archived |
      | Answer               | Text   |                                                                       |
    And "Q&A log" has these rows:
      | Name                           | Reviewer | Proposed destination          | Status             | Answer                            |
      | What is the refund window?     | Dana     | https://appflowy.com/refunds  | Approved           |                                   |
      | Do we support SSO?             |          |                               | Needs agent review |                                   |
      | Where is customer data stored? | Dana     | https://appflowy.com/security | Needs human review |                                   |
      | Who approves travel?           |          | https://appflowy.com/travel   | Approved           |                                   |
      | How do I reset my password?    | Eli      |                               |                    | Use the link on the sign-in page. |
      | Which logo do we use?          | Eli      | https://appflowy.com/brand    | Published          | The dark one.                     |
      | Is the beta still open?        |          |                               | Archived           |                                   |
    And "Q&A log" has these views:
      | view      | layout | settings          |
      | By status | Grid   | grouped by Status |
    When I open the page "Q&A log" from the sidebar
    And I switch to the "By status" view tab
    And I open the color rules of the current view
    And I add these color rules:
      | property             | condition    | value                                  | color    | apply to      |
      | Status               | Is           | Published, Archived                    | Default  | Entire row    |
      | Answer               | Is not empty |                                        | Default  | Entire row    |
      | Reviewer             | Is empty     |                                        | Camellia | This property |
      | Proposed destination | Is empty     |                                        | Mango    | This property |
      | Status               | Is           | Approved                               | Azure    | Entire row    |
      | Status               | Is           | Needs agent review, Needs human review | Papaya   | Entire row    |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row                            | color  | Reviewer | Proposed destination |
      | What is the refund window?     | Azure  | Azure    | Azure                |
      | Do we support SSO?             | Papaya | Camellia | Mango                |
      | Where is customer data stored? | Papaya | Papaya   | Papaya               |
      | Who approves travel?           | Azure  | Camellia | Azure                |
      | How do I reset my password?    |        |          |                      |
      | Which logo do we use?          |        |          |                      |
      | Is the beta still open?        |        |          |                      |

    # With a reviewer and a destination nothing is missing any more, and a person can approve it.
    When I open the row "Do we support SSO?" in the peek from the grid
    And I set "Reviewer" to "Eli" on the open page
    And I set "Proposed destination" to "https://appflowy.com/sso" on the open page
    Then the "Grid" shows these rule colors:
      | row                | color  | Reviewer | Proposed destination |
      | Do we support SSO? | Papaya | Papaya   | Papaya               |
    When I set "Status" to "Approved" on the open page
    And I close the peek with the close button
    Then the grid row "Do we support SSO?" is in the group "Approved"
    And the "Grid" shows these rule colors:
      | row                | color | Reviewer | Proposed destination |
      | Do we support SSO? | Azure | Azure    | Azure                |

    # "To apply conditional color to a property and not an entire database page, you must be in a
    # table view of a database." https://www.notion.com/help/database-properties
    When I change the active database layout to List
    Then the "List" shows these rule colors:
      | row                            | color  |
      | What is the refund window?     | Azure  |
      | Where is customer data stored? | Papaya |
      | Who approves travel?           | Azure  |
      | How do I reset my password?    |        |
      | Which logo do we use?          |        |
    When I change the view layout to "Grid"
    Then the "Grid" shows these rule colors:
      | row                         | color | Reviewer | Proposed destination |
      | Who approves travel?        | Azure | Camellia | Azure                |
      | How do I reset my password? |       |          |                      |

  # "Use them to include a filtered view of team tasks in your meeting notes…" "The changes you make
  # in a linked database reflect in the original, but filters and views only apply to the linked
  # instance." https://www.notion.com/help/guides/using-linked-databases
  @timeout:240000
  Scenario: Tasks in the meeting notes have colors of their own
    Given a "Team tasks" database with these properties:
      | property | type     | options      |
      | Status   | Select   | To do, Doing |
      | Priority | Select   | P0, P1, P2   |
      | Done     | Checkbox |              |
    And "Team tasks" has these rows:
      | Name                 | Status | Priority | Done |
      | Prepare the demo     | Doing  | P0       | no   |
      | Call the venue       | To do  | P1       | no   |
      | Send the invitations | Doing  | P2       | yes  |
      | Order lunch          | To do  |          | no   |
      | Agree on the agenda  |        | P1       | no   |
    When I open the page "Team tasks" from the sidebar
    And I open the color rules of the current view
    And I add a color rule for the property "Priority"
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row                  | color    |
      | Prepare the demo     | Mauve    |
      | Call the venue       | Lilac    |
      | Send the invitations | Camellia |
      | Order lunch          |          |
      | Agree on the agenda  | Lilac    |

    # "…conditional color settings applied to one database view won’t automatically apply to the
    # database’s other views." https://www.notion.com/help/database-properties
    Given I have created a document named "Weekly meeting" with a linked grid "Team tasks"
    Then the "Grid" shows these rule colors:
      | row                  | color    |
      | Prepare the demo     | Mauve    |
      | Send the invitations | Camellia |
    When I open the color rules of the current view
    And I delete the color rule for "Priority"
    And I close the settings
    And I filter the grid where "Done" is "unchecked"
    Then the grid shows these rows
      | Prepare the demo    |
      | Call the venue      |
      | Order lunch         |
      | Agree on the agenda |
    And the "Grid" shows these rule colors:
      | row                 | color |
      | Prepare the demo    |       |
      | Call the venue      |       |
      | Order lunch         |       |
      | Agree on the agenda |       |

    When I open the color rules of the current view
    And I add these color rules:
      | property | condition | value | color |
      | Status   | Is not    | To do | Jade  |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row                 | color |
      | Prepare the demo    | Jade  |
      | Call the venue      |       |
      | Order lunch         |       |
      | Agree on the agenda | Jade  |
    When I open the row "Call the venue" in the peek from the grid
    And I set "Status" to "Doing" on the open page
    And I close the peek with the close button
    Then the "Grid" shows these rule colors:
      | row            | color |
      | Call the venue | Jade  |

    When I open the row "Order lunch" in the peek from the grid
    And I set "Priority" to "P0" on the open page
    And I close the peek with the close button
    Then the "Grid" shows these rule colors:
      | row         | color |
      | Order lunch |       |

    When I open the page "Team tasks" from the sidebar
    Then the "Grid" shows these rule colors:
      | row              | color |
      | Prepare the demo | Mauve |
      | Call the venue   | Lilac |
      | Order lunch      | Mauve |
    When I give the select option "P1" the color "grass"
    And a collaborator renames the option "To do" of "Status" to "Planned"
    Then the "Grid" shows these rule colors:
      | row                  | color    |
      | Prepare the demo     | Mauve    |
      | Call the venue       | Grass    |
      | Send the invitations | Camellia |
      | Order lunch          | Mauve    |
      | Agree on the agenda  | Grass    |
    When I expand the "General" space in the sidebar
    And I open the page "Weekly meeting" from the sidebar
    Then the "Grid" shows these rule colors:
      | row                 | color |
      | Prepare the demo    | Jade  |
      | Call the venue      | Jade  |
      | Order lunch         |       |
      | Agree on the agenda | Jade  |

    When I open the color rules of the current view
    And I delete the color rule for "Status"
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row                 | color |
      | Prepare the demo    |       |
      | Call the venue      |       |
      | Order lunch         |       |
      | Agree on the agenda |       |
    When I open the page "Team tasks" from the sidebar
    Then the "Grid" shows these rule colors:
      | row              | color |
      | Prepare the demo | Mauve |
      | Call the venue   | Grass |

  # "…dragging one side of a project page to give yourself an extra week to complete it."
  # https://www.notion.com/help/guides/timeline-view-unlocks-high-output-planning-for-your-team
  # "If task A is blocking task B and the due date of task A is shifted forward one week, the due
  # date of B will also shift forward one week." https://www.notion.com/help/tasks-and-dependencies
  # "Table of Risks or Blocked items" https://www.notion.com/help/dashboards
  Scenario: Projects change their color when they move on the timeline
    Given the window is 1600 by 1200 pixels
    And a "Roadmap" database with these properties:
      | property | type | options |
      | Dates    | Date |         |
    And "Roadmap" has these rows:
      | Name             | Dates     |
      | Checkout rebuild | today - 4 |
      | Price tests      | today - 2 |
      | Billing export   | today - 2 |
      | Dark mode        | today     |
      | Search filters   | today + 1 |
      | Offline mode     |           |
    And "Roadmap" has these views:
      | view | layout   | settings |
      | Plan | Timeline |          |
    When I open the page "Roadmap" from the sidebar
    And I switch to the "Plan" view tab
    Given the "Checkout rebuild" row has a "Dates" date range from -4 through -1 days from today
    And the "Price tests" row has a "Dates" date range from -2 through 0 days from today
    And the "Billing export" row has a "Dates" date range from -2 through -1 days from today
    And the "Dark mode" row has a "Dates" date range from 0 through 3 days from today
    And the "Search filters" row has a "Dates" date range from 1 through 4 days from today
    When I open the color rules of the current view
    And I add these color rules:
      | property | date       | condition | value | color    |
      | Dates    | End date   | Is before | Today | Camellia |
      | Dates    | Start date | Is after  | Today | Azure    |
    And I close the settings
    Then the "Timeline" shows these rule colors:
      | row              | color    |
      | Checkout rebuild | Camellia |
      | Price tests      |          |
      | Billing export   | Camellia |
      | Dark mode        |          |
      | Search filters   | Azure    |
      | Offline mode     |          |

    # A drag that is cancelled changes nothing. An extra week does, and so does an earlier start.
    When I start dragging the "Checkout rebuild" bar and press Escape
    Then the "Timeline" shows these rule colors:
      | row              | color    |
      | Checkout rebuild | Camellia |
    When I drag the end handle of "Checkout rebuild" 7 columns later
    And I drag the "Search filters" bar 1 columns earlier
    Then the "Timeline" shows these rule colors:
      | row              | color |
      | Checkout rebuild |       |
      | Search filters   |       |

    When I set up dependencies from the timeline settings
    And I drag the connector of "Billing export" onto the "Dark mode" bar
    And I open the color rules of the current view
    And I add these color rules:
      | property   | condition    | value | color |
      | Blocked by | Is not empty |       | Mango |
    And I close the settings
    Then the "Timeline" shows these rule colors:
      | row            | color    |
      | Billing export | Camellia |
      | Dark mode      | Mango    |
      | Price tests    |          |
    Given dependents shift with "Shift & maintain time between items"
    When I drag the "Billing export" bar 2 columns later
    Then the "Timeline" shows these rule colors:
      | row            | color |
      | Billing export |       |
      | Dark mode      | Azure |

    # The desktop app cannot undo a change of a value.
    When I press undo
    Then the "Timeline" shows these rule colors:
      | row            | color    |
      | Billing export | Camellia |
      | Dark mode      | Mango    |

  # "A triage-focused layout to monitor volume, urgency, and ownership so nothing slips through."
  # It has a "Table of Unassigned tickets" and a "Table of Breaching SLA tickets".
  # https://www.notion.com/help/dashboards
  # Notion's pages say nothing about colors on a dashboard, so those are AppFlowy's. The assignee is
  # a select here, as in the desktop app, whose local account knows no other people.
  @timeout:240000
  Scenario: Tickets have the colors of their view on a dashboard
    Given a "Tickets" database with these properties:
      | property | type   | options             |
      | Severity | Select | Low, High, Critical |
      | Status   | Select | Open, Solved        |
      | Assignee | Select | Dana, Eli           |
      | SLA due  | Date   |                     |
    And "Tickets" has these rows:
      | Name                  | Severity | Status | Assignee | SLA due   |
      | Checkout is down      | Critical | Open   |          | today - 1 |
      | Mails arrive late     | High     | Open   |          | today - 2 |
      | Export crashes        | High     | Open   |          | today     |
      | Add a dark mode       | Low      | Open   |          | today + 3 |
      | Wrong VAT on invoices | Critical | Open   | Dana     | today - 1 |
      | Reset my password     | Critical | Solved |          | today - 4 |
    And "Tickets" has these views:
      | view          | layout | settings                                               |
      | Unassigned    | Grid   | where Assignee is empty and Status is not Solved       |
      | Breaching SLA | Grid   | where SLA due is before today and Status is not Solved |
    When I open the page "Tickets" from the sidebar
    And I switch to the "Unassigned" view tab
    And I open the color rules of the current view
    And I add these color rules:
      | property | condition | value    | color    |
      | Severity | Is        | Critical | Camellia |
      | SLA due  | Is before | Today    | Papaya   |
    And I close the settings
    And I switch to the "Breaching SLA" view tab
    And I open the color rules of the current view
    And I add these color rules:
      | property | condition | value | color |
      | Assignee | Is empty  |       | Lilac |
    And I close the settings

    Given the "Support" dashboard on "Tickets" shows:
      | row | widgets                   |
      | 1   | Unassigned, Breaching SLA |
    When I open the "Support" dashboard
    Then the "Unassigned" widget shows these rule colors:
      | row               | color    |
      | Checkout is down  | Camellia |
      | Mails arrive late | Papaya   |
      | Export crashes    |          |
      | Add a dark mode   |          |
    And the "Breaching SLA" widget shows these rule colors:
      | row                   | color |
      | Checkout is down      | Lilac |
      | Mails arrive late     | Lilac |
      | Wrong VAT on invoices |       |

    # Somebody takes a ticket in one widget. It leaves this one, and changes its color in the other.
    When I change the "Assignee" of "Checkout is down" to "Dana" in the "Unassigned" widget
    Then the "Unassigned" widget lists "Mails arrive late, Export crashes, Add a dark mode"
    And the "Breaching SLA" widget shows these rule colors:
      | row               | color |
      | Checkout is down  |       |
      | Mails arrive late | Lilac |

    # "Changes to the underlying view may also appear anywhere else that view is used…"
    When I switch the dashboard to Edit mode
    And I open the color rules of the "Breaching SLA" widget
    And I add these color rules:
      | property | condition | value    | color    |
      | Severity | Is        | Critical | Camellia |
    And I close the settings
    And I finish editing the dashboard
    Then the "Breaching SLA" widget shows these rule colors:
      | row                   | color    |
      | Checkout is down      | Camellia |
      | Mails arrive late     | Lilac    |
      | Wrong VAT on invoices | Camellia |
    And the "Unassigned" widget shows these rule colors:
      | row               | color  |
      | Mails arrive late | Papaya |
      | Export crashes    |        |
    When I switch to the "Breaching SLA" view tab
    Then the "Grid" shows these rule colors:
      | row                   | color    |
      | Checkout is down      | Camellia |
      | Mails arrive late     | Lilac    |
      | Wrong VAT on invoices | Camellia |

  # "If one of your team members has been away, they can filter the database to show meetings where
  # they aren’t tagged and quickly get up to speed with what they missed."
  # https://www.notion.com/help/guides/connected-workspace-for-product-teams-to-collaborate-ideate-and-launch
  # "If you can only view or comment on a database, you can see color for database pages but can’t
  # edit any color settings." https://www.notion.com/help/database-properties
  # In Notion people filter the view for themselves. Here everybody who opens the view sees it.
  Scenario: A teammate sees which meetings they missed
    Given a teammate who can only view the "Product guides" space
    And a "Meetings" database with these properties:
      | property  | type   | options |
      | Date      | Date   |         |
      | Attendees | Person |         |
    And "Meetings" has these rows:
      | Name           | Date      | Attendees        |
      | Sprint kickoff | today - 2 | me, the teammate |
      | One on one     | today - 3 | the teammate     |
      | Weekly sync    | today - 1 | me               |
      | Design review  | today     | me               |
      | Roadmap review | today + 3 | me               |
      | Retrospective  | today - 5 |                  |
    When I open the page "Meetings" from the sidebar
    And I open the color rules of the current view
    And I add these color rules:
      | property  | condition        | value        | color   |
      | Date      | Is on or after   | Today        | Default |
      | Attendees | Is empty         |              | Default |
      | Attendees | Does not contain | the teammate | Lilac   |
    And I close the settings
    Then the "Grid" shows these rule colors:
      | row            | color |
      | Sprint kickoff |       |
      | One on one     |       |
      | Weekly sync    | Lilac |
      | Design review  |       |
      | Roadmap review |       |
      | Retrospective  |       |

    # The teammate has a browser of their own. They may only view the page.
    When the teammate opens the page "Meetings"
    Then the teammate sees these rule colors in the "Grid":
      | row            | color |
      | Sprint kickoff |       |
      | One on one     |       |
      | Weekly sync    | Lilac |
      | Design review  |       |
      | Roadmap review |       |
      | Retrospective  |       |
    And the teammate is not offered the color rules

    # The review took place earlier than planned. The teammate's page follows without a reload.
    When I open the row "Roadmap review" in the peek from the grid
    And I set "Date" to "today - 1" on the open page
    Then the teammate sees these rule colors in the "Grid":
      | row            | color |
      | Roadmap review | Lilac |
      | Retrospective  |       |

  # "Database items can be dragged from one day to the next to change the date, which will be
  # reflected in your database. Say a launch date changes."
  # https://www.notion.com/help/guides/when-to-use-each-type-of-database-view
  # The planned date stays the same, so a launch that has moved stands out. That is ours.
  Scenario: Launches that move in the calendar stand out
    Given a "Feature launches" database with these properties:
      | property     | type    | options                                                        |
      | Launch date  | Date    |                                                                |
      | Planned date | Date    |                                                                |
      | Days moved   | Formula | dateBetween(prop("Launch date"), prop("Planned date"), "days") |
    And "Feature launches" has these rows:
      | Name         | Launch date | Planned date |
      | Mobile app   | today       | today        |
      | Public forms | today       | today - 3    |
    And "Feature launches" has these views:
      | view     | layout   | settings       |
      | Launches | Calendar | by Launch date |
    When I open the page "Feature launches" from the sidebar
    And I switch to the "Launches" view tab
    And I open the color rules of the current view
    And I add these color rules:
      | property   | condition | value | color |
      | Days moved | ≠         | 0     | Mango |
    And I close the settings
    Then the "Calendar" shows these rule colors:
      | row          | color |
      | Mobile app   |       |
      | Public forms | Mango |
    When I drag the calendar event "Mobile app" from today to another day of the month
    Then the "Calendar" shows these rule colors:
      | row          | color |
      | Mobile app   | Mango |
      | Public forms | Mango |
    When I drag the calendar event "Mobile app" back to today
    Then the "Calendar" shows these rule colors:
      | row          | color |
      | Mobile app   |       |
      | Public forms | Mango |

    # A feed has the same colors, and a card changes when its page does.
    When I change the view layout to "Feed"
    Then the "Feed" shows these rule colors:
      | row          | color |
      | Mobile app   |       |
      | Public forms | Mango |
    # On Web, an event that was dragged has an end as well: another day would only move the end.
    When I open the row "Mobile app" in the peek from the feed view
    And I clear "Launch date" on the open page
    And I set "Launch date" to "today + 2" on the open page
    And I close the peek with the close button
    Then the "Feed" shows these rule colors:
      | row          | color |
      | Mobile app   | Mango |
      | Public forms | Mango |
