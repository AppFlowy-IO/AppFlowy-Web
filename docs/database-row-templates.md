# Database row templates on Web

Open the arrow next to **New** in a database. The menu lets you create, edit,
duplicate, reorder and delete templates. Its **Empty row** action bypasses the
default once. A shared default applies to every view without an override.
Choose **Set as default for this view** or **Start blank in this view** for a
persistent override. **Use database default in this view** clears it.

## Using a template

- Open **Variables** in the template editor to add a date or creator mention,
  resolve text tokens, or choose dynamic values for date and person properties.
  The tokens are `@today`, `@today+7`, `@now` and `@me`. Inserting a dynamic
  mention also enables text expansion. Turning that checkbox off leaves explicit
  dynamic mentions and property choices active. Ordinary text in older templates
  and fixed mentions stay literal.
- In a linked database inside a template, a relation filter targeting the parent
  database can use **This page**. Each copy resolves the filter to its own row.
- On an existing row, **Apply template** inserts content into an empty page or
  appends to a populated page. Replacing existing blocks requires confirmation.
  The title and properties, and the icon and cover, are separate opt-ins.
  Save the row body before applying a template with child views.
- **Repeat** supports daily, weekly, monthly and yearly intervals, a start time
  and a time zone. Stop a rule from the same dialog. A schedule on a template
  inside an owned database stays dormant until the parent is copied. A linked
  database keeps its own schedules. The outer template counts as level one of
  three. Daily templates cannot contain another template.

## Storage and Cloud behavior

Web uses the shared `row_templates` and `default_row_template` metadata.
A missing `default_row_template_view:<view_id>` inherits the shared default.
An empty string explicitly requests a blank row. Legacy template metadata stays
readable, including the Desktop document archive. Variable markers are resolved
on a detached copy. The source stays reusable.

A top-level schedule is read and saved through Cloud's authenticated
`/api/workspace/{workspace}/v2/database/{database}/row-template/{template}/schedule`
route. Web waits for normal database synchronization before enabling a rule.
The worker runs independently of the browser. Missing routes leave manual
templates available. A lost response or a sync error surfaces in the dialog
and can be retried. Stopping a top-level rule does not require uploading a
fresh snapshot.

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
| `row_template_workflows` defaults and `legacy_row_template_defaults` | View default and New in Chromium. Store tests cover inheritance, explicit blank, clearing, deleting and reopening. Calendar draft and template menu tests cover alternative creation paths. |
| `row_template_workflows` linked parent filter and deleted draft | `TemplateRelationFilter` and `row-template-graph` check parent ownership, marker isolation and remapping. `DatabaseTemplateButton` checks a concurrent deletion during editor cleanup. |
| `row_template_workflows` append, cancel and replace | Browser insert, append, cancel, confirm and title update. Jest covers concurrent edits, corrupt copies and editor history. |
| `row_template_properties`, `row_template_relation_rollup` and `scheduled_template_dates` | Browser date, creator, resolved mentions, relation and rollup cases. Jest covers live and archived copies, fixed values and calendar defaults. Native time-zone display cases remain separate. |
| `row_template_embedded_database` and `legacy_row_template_databases` | Browser applies an independent inline database while preserving the original notes. Graph and interop tests exercise legacy archives and ID remapping. |
| `template_schedule_sync` and Repeat in `row_template_workflows` | Browser save, reopen and stop. Jest covers lost replies, retries, unavailable data, stale restores and linked or overly deep children. The older-server browser case intercepts only the schedule endpoint with HTTP 404. |
| `cloud_row_template_repeat` and `mobile_cloud_template_repeat` | Real worker creates a page with its body. In a separate scenario the user copies a parent, then the worker runs the copied grid's monthly rule. Both tests stop the active rule. |

## Running the browser scenarios

Use the repository's Playwright setup with a disposable Cloud workspace.
Five new scenarios and the existing relation scenario run without the schedule
flag. The other three require [Cloud Premium #1836](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/pull/1836)
with its migrations, document storage and recurring worker running.

```sh
pnpm exec bddgen test -c playwright.bdd.config.ts
RUN_CLOUD_TEMPLATE_SCHEDULES=1 pnpm exec playwright test -c playwright.bdd.config.ts --project=chromium --workers=2 --timeout=180000 features/database/row-template-
```

The Web checks use isolated browser accounts. They do not exercise a native
Web → Flutter → Web round trip, mobile sign-in, or simultaneous devices.
The **This page** filter has component and graph coverage. The browser relation
scenario covers a fixed relation and its computed rollup.
