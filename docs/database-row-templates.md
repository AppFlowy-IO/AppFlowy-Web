# Database row templates on Web

Before changing this workflow, check the [Web and Premium implementation map
and two-way tests](database-row-template-parity.md).

Open the arrow next to **New** in a database. The menu and editor banner
show the database name when available, falling back to the tab name. The menu lets you create, edit,
duplicate, reorder and delete templates. Its **Empty row** action bypasses the
default once. A shared default applies to every view without an override.
Choose **Set as default for this view** or **Start blank in this view** for a
persistent override. **Use database default in this view** clears it.

## Using a template

- Type `@` in a template title, text property or page. Under **When duplicated**,
  choose Today, Now, In one week or Me. Filter by typing, then press Enter or
  click a choice. Escape dismisses the suggestions.
- Choosing a title or text property token enables text expansion across the
  template. Type `@` in either place to change the text setting. Templates that
  never opted in keep literal text, including `@today`, `@today+7`, `@now` and
  `@me`. Page mentions carry a separate marker. Fixed mentions stay fixed.
- Open a date or person property to choose a dynamic value. **Saved value**
  restores the original fixed value. Setting a new fixed value also removes
  the dynamic choice.
- If a relation points to the template's own database, open the property and
  choose **When duplicated → This page**. Each new row links to itself. On an
  existing page, enable **Apply properties** to link that row to itself.
  **Saved value** restores the previous fixed selection. Two-way relations
  update the reciprocal property too. Older clients and workers that do
  not recognize this choice can use only the saved fixed value.
- In a linked database inside a template, a relation filter targeting the parent
  database can use **This page**. Each copy resolves the filter to its own row.
- Choose **+ New template** on a blank page, including in a database without
  saved templates. The editor starts a separate draft. Save it to refresh
  the list without changing the original page.
- In the template editor, **New property** adds a field to the database.
  Its template value is a default for new rows. Existing rows gain the field
  and keep their own values. Only users with write access see this action.
- On a blank page, pick a saved template under **Choose a template** to insert
  its body. Editing the result leaves the source unchanged. Adding content hides
  the list and **New template**. Clearing the body brings them back.
  A template with only properties or appearance opens its options.
- On an existing row, **••• → Apply template** inserts content into an empty page or
  appends to a populated page. Replacing existing blocks requires confirmation.
  The title and properties, and the icon and cover, are separate opt-ins.
  Save the row body before applying a template with child views.
- In **••• → Repeat**, choose Daily, Weekly, Monthly or Yearly for an interval of
  one. Choose **Custom** to change the interval. Both allow a start time
  and a time zone. For weekly rules, select one or more days. The interval
  counts from Monday of the start week and skips dates before the start.
  Stop a rule from the same dialog. A schedule on a template
  inside an owned database stays dormant until the parent is copied. A linked
  database keeps its own schedules. The outer template counts as level one of
  three. Daily templates cannot contain another template.

## Storage and Cloud behavior

Web uses the shared `row_templates` and `default_row_template` metadata.
A missing `default_row_template_view:<view_id>` inherits the shared default.
An empty string explicitly requests a blank row. Legacy template metadata stays
readable, including the Desktop document archive. Variable markers are resolved
on a detached copy. The source stays reusable.

### Editing on Web and Desktop

Both clients save the template on the parent database. Web reads the same
`DocumentDataPB` bytes, embedded database JSON and per-template records
that Desktop writes. Flutter can store text in a block's `data.delta`. A
matching external text entry takes precedence, including a deliberate clear.
When Web opens an editable draft, it copies inline paragraphs into Yjs text
objects before Slate connects. This gives insertions and deletions a place to
persist. Opening and closing the draft without edits leaves the stored bytes
unchanged.

A grid created with the slash menu starts with its rows in memory. Typing in that grid edits the snapshot. It creates no hidden
page, database or live row. A linked view keeps its own display settings
and reads and edits rows from its authorized source. Column changes and
row restores follow the source while preserving the view's own ordering.
Duplicating a template gives the copy its own document and view IDs,
including separate settings for a linked view.

The editor batches updates and flushes pending text when it closes. Reopen
the template on the other client after sync to see the saved changes. If
another client changes the same template while the editor is open, Web
rejects a stale save. Desktop can write the same snapshot again on close.
Web accepts a newer `updated_at_ms` only when every other field of the
original template still matches. Different templates retain separate records. The
ordered `row_templates` array and its hash preserve older clients' writes.
A legacy body stored in a separate document is read before conversion. A
failed read leaves the original record in place.

Creating a real row still uses Cloud's atomic creation API. An owned grid
gets fresh database, view and row IDs at that point. Linked views continue
to reference their source.

### Repeating templates

A top-level schedule is read and saved through Cloud's authenticated
`/api/workspace/{workspace}/v2/database/{database}/row-template/{template}/schedule`
route. Web waits for normal database synchronization before enabling a rule.
The worker runs independently of the browser. Missing routes leave manual
templates available. A lost response or a sync error surfaces in the dialog
and can be retried. Stopping a top-level rule does not require uploading a
fresh snapshot.

Rows created on a schedule show **AppFlowy Automation** in **Created by**
and initially in **Last edited by**. Both filters use the reserved attribution
UID `9007199254740991`. In a **Contains** filter, selecting a member and
Automation matches rows attributed to either one. You can also search for
AppFlowy Automation in a visible attribution rollup.
Editing a row changes only the editor. A manual copy
starts with the signed-in user. Automation is a display identity and never
appears in the workspace roster, Person assignments or mentions. Older Web
clients may show the numeric UID until upgraded.

Weekly rules accept a sorted `weekdays` array, for example `[2,4]` for Tuesday
and Thursday. Use distinct ISO weekdays from Monday (1) to Sunday (7).
Omit the array when the start weekday is the only choice. Older servers
reject the additional field. Upgrade all Cloud replicas and editing clients
before saving multi-day rules. Older editors can discard these days on save.

Only owned, nested databases carry dormant `row_template_repeat:<template_id>`
metadata. The copy remaps template and view IDs. Cloud activates the rule when
the copy is published. Linked databases never acquire a second worker.

Applying a template preserves the destination row and document IDs. Web stages
the body in a private Yjs document and checks for intervening changes before
committing. Newly created child views are cleaned up on a failed copy before
the body is applied. Property and appearance writes follow the body write.
If one fails after changes have started, review the page before retrying.

## Flutter to Web regression coverage

The reference implementation is [Premium #1686](https://github.com/AppFlowy-IO/AppFlowy-Premium/pull/1686).
The Gherkin scenarios are in [row-template-workflows.feature](../playwright/bdd/features/database/row-template-workflows.feature)
and [row-template-relation.feature](../playwright/bdd/features/database/row-template-relation.feature).
Web uses Playwright for browser interactions and Jest for storage, React and error paths.

| Flutter coverage | Web coverage |
| --- | --- |
| `row_template_workflows` defaults and `legacy_row_template_defaults` | Chromium covers keyboard focus on template actions, both default scopes, starting blank, restoring inheritance and New. Store tests cover inheritance, explicit blank, clearing, deleting and reopening. Calendar draft and template menu tests cover alternative creation paths. |
| `row_template_workflows` linked parent filter and deleted draft | `TemplateRelationFilter` and `row-template-graph` check parent ownership, marker isolation and remapping. `DatabaseTemplateButton` checks a concurrent deletion during editor cleanup. |
| `row_template_workflows` append, cancel and replace | Chromium checks insert, append, Cancel focus, Escape to return to Apply, confirmation and title update. Jest covers concurrent edits, corrupt copies and editor history. |
| `row_template_properties`, `row_template_relation_rollup` and `scheduled_template_dates` | Browser date, creator, caret movement between paragraphs, resolved mentions, relation and rollup cases. Jest covers live and archived copies, fixed values and calendar defaults. Native time-zone display cases remain separate. |
| Flutter text-only templates and duplicate archives | `apply-and-variables` covers Flutter's inline paragraph format, stale flags and cleared external text. `draft` checks copied IDs, linked permissions, column changes, row restores and dormant rules. |
| Desktop template drafts and embedded databases | Two isolated Chromium sessions exchange edits and a private Board tab through Cloud. The test watches the first render for cell spinners and checks for creation requests. Separate scenarios edit a cell and replace a Flutter paragraph by typing. The paragraph test reloads Web and checks the text, the original grid ID and its row. It creates a real row and checks the edited text and an independent copy of the Desktop grid. A linked-grid scenario renames a source row and checks that the template reads the changed title without archiving the row. |
| `row_template_embedded_database` and `legacy_row_template_databases` | Browser applies an independent inline database while preserving the original notes. Graph and interop tests exercise legacy archives and ID remapping. |
| `template_schedule_sync` and Repeat in `row_template_workflows` | Browser interval and zone errors, save, reopen and stop. Jest covers lost replies, retries, unavailable data, stale restores and linked or overly deep children. The older-server browser case intercepts only the schedule endpoint with HTTP 404 and checks that manual creation remains available. |
| `cloud_row_template_repeat` and `mobile_cloud_template_repeat` | A real worker creates pages, resolves the actor and local date, and activates child rules on manual and scheduled copies. Browser cases exercise yearly edits, invalid saves, dropped responses, re-enabling and source deletion. |
| `cloud_row_template_relations` and `cloud_row_template_filter` | Another session checks the reverse relation, rollup and linked grid. A separate case checks that a view filter overrides an unchecked template default. |

See the [server and client coverage table](database-row-template-parity.md#cloud-behavior-and-client-bdd-coverage) for the exact assertions and remaining gaps.

## Running the browser scenarios

Use the repository's Playwright setup with a disposable Cloud workspace.
The two cases in `row-template-authoring.feature` run without a schedule flag.
The weekday case in `row-template-weekdays.feature` exercises the schedule
endpoint, layout stability, reload and stop. Run the full suite against
[Cloud Premium #1870](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/pull/1870)
with the schedule migrations, document storage and recurring worker running.

```sh
pnpm exec bddgen test -c playwright.bdd.config.ts
RUN_CLOUD_TEMPLATE_SCHEDULES=1 RUN_CLOUD_TEMPLATE_SELF_RELATIONS=1 RUN_CLOUD_TEMPLATE_WEEKDAYS=1 pnpm exec playwright test -c playwright.bdd.config.ts --project=chromium --workers=2 --timeout=180000 features/database/row-template-
```

The Desktop fixture in `src/application/database-yjs/template/__tests__/fixtures/desktop_owned_grid.json`
came from a Web-authored grid. Desktop Rust decoded the metadata and wrote
the third cell. Flutter decoded the document, checked its grid reference,
displayed the full-template picker and encoded the document again. The
browser scenarios replay the resulting file. They can run without Flutter.
For a live check, sign into the same disposable Cloud workspace in Web and
Desktop with separate storage. Create one row per client from the same
template. Prefix each row title with its origin, open it in the other client
and compare the row ID, title and body. Reopen both rows after restarting
each client. Check that the template still has its original title and body.
Then edit a Desktop paragraph in Web and verify the saved text on Desktop.
An edit can look correct in Slate even when the stored paragraph is stale.

The **This page** relation property has browser scenarios for creation, Apply,
reload and scheduled rows. They compare both ends of each link with the
destination's actual row ID. Set `RUN_CLOUD_TEMPLATE_SELF_RELATIONS=1` for the
scheduled case when the worker supports this property. The linked-view
**This page** filter has separate component and graph coverage. Its live
browser scenario is still open.
