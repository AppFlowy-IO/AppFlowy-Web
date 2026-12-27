# Changing database row templates across clients

Start here when a change affects how a template is saved, displayed, copied,
applied or scheduled. Web and Premium edit the same parent database through
Yjs and Yrs. Mobile shares Premium's Flutter service. A local preview can look
correct even when another client cannot reopen the saved record.

## Before requesting review

1. Find the matching reader, writer and test below. Check both directions,
   including how an older client handles a new value or a missing field.
2. Link the companion PR or explain why the other client needs no change.
   For a change to scheduled copies, also check the Cloud worker and its
   rollout order. Keep manual creation usable on older servers.
3. Add a regression that reads output from the other implementation. Include
   the command, results and any untested direction in the PR. Use the round
   trip below for user-visible changes.
4. Update both copies of this checklist together when the contract changes.
   Detailed guides live in Web's `docs/database-row-templates.md` and
   Premium's `frontend/docs/database_row_template_storage.md`.

## Find the other implementation

Paths below start at these directories. `Web` means AppFlowy-Web and
`Premium` means AppFlowy-Premium.

| Location | Directory |
| --- | --- |
| Web data | `src/application/database-yjs/` |
| Web UI | `src/components/database/components/template/` |
| Premium data | `frontend/rust-lib/flowy-database2-data/src/services/database/` |
| Premium manager | `frontend/rust-lib/flowy-database2/src/manager/` |
| Flutter | `frontend/appflowy_flutter/lib/plugins/database/` |

| Change | Web | Premium |
| --- | --- | --- |
| Records, ordering, deletion, defaults | Data `template/storage.ts`, `codec.ts`, `store.ts` | Data `row_template.rs`, `database_editor_row_template/upsert.rs`, Flutter `application/template/database_row_template.dart` |
| Body and draft lifecycle | Data `template/document.ts`, `draft.ts`, UI `DatabaseTemplateButton.tsx`, `DatabaseTemplateEditor.tsx` | Data `database_editor_row_template/document_content.rs`, manager `template_draft.rs`, Flutter `application/template/template_draft_document_service.dart` |
| Inline databases and linked views | Data `template/draft-database.ts`, `draft-layout.ts`, UI `DraftDatabaseBlock.tsx` | Data `database_snapshot.rs`, `database_editor/template_draft/linked.rs`, manager `template_draft/archive.rs` |
| Duplicating, creating and applying | Data `template/duplicate.ts`, `creation/row-template-graph.ts`, `dispatch/row.ts`, `template/apply.ts`, UI `ApplyTemplate.tsx` | Data `database_editor_row_template/duplicate.rs`, `creation.rs`, Flutter `application/template/template_body.dart` |
| Dates, people, properties, This row | Data `template/variables.ts`, `cell.ts`, `creation/row-template-graph-data.ts` | Data `database_editor_row_template/variables.rs`, Flutter `application/template/template_variables.dart`, `template_mentions.dart` |
| Repeat and nested copies | Data `template/schedule.ts`, `creation/row-template-graph-data.ts` | Manager `template_schedule.rs`, `template_schedule/rule.rs`, data `form_settings_snapshot/row_templates_snapshot.rs` |

## Product guide scenarios

[Notion's database template guide](https://www.notion.com/help/database-templates)
describes both entry points. **New** creates a row with defaults. A template
inside a blank page adds content to an existing row. In AppFlowy the latter
preserves the title, other properties, icon and cover unless the user explicitly
selects them through **Apply template**.

| Journey | Web Playwright BDD | Premium Flutter coverage |
| --- | --- | --- |
| Create and identify the template | The `row-template-workflows.feature` background opens **New → New template**. Editing a duplicate checks the database name in the banner and the copy title. | `row_template_workflows` creates named templates and reopens them. Tab and menu widget tests check the database name and the fallback to a standalone view. |
| Start a new template inside a blank row | `row-template-authoring.feature` creates the first template, keeps the original row intact and then applies the body explicitly. | `row_template_workflows` and `mobile_row_templates` create the first template on a titled page. The blank page offers the new template after save. |
| Add properties in the editor | The second authoring scenario creates text and self-relation fields, reopens the draft and checks the next row. | Use **New property** in the native editor. Check that the database gains the field and only copies inherit its default. |
| Choose a template on a blank page, then edit the result | “Start a blank page with a saved template and personalize the result” verifies the original page title and reopens the unmodified template. “Start writing without a template” checks that typing hides suggestions. | “Choose a template on a blank page and personalize the copy” and the linked-grid scenario cover a new page, the original template and a filter bound to the destination. |
| Edit, duplicate and delete | “Manage a copy without changing the original template” checks the copy name, renaming, deletion confirmation and the source body. | Mobile BDD checks the copy title, Repeat off and original rule after deletion. Rust checks the primary cell and other defaults. |
| Repeat, customize and stop | Reopen an every-two-weeks schedule in Paris, check the interval, start and time zone, then disable it. The leap-day case changes a custom rule in another session. | The local and Cloud repeat features and the Flutter schedule sync suite exercise editing, saving, reopening and stopping. |
| Nest a template inside a repeating parent | Manual and scheduled copies start child schedules. A daily parent is rejected. | `row_template_workflows` and `cloud_row_template_repeat` cover a weekly plan with a daily child. See the limits on end-to-end coverage below. |

The [Notion repeat walkthrough](https://www.notion.com/help/guides/automate-work-repeating-database-templates)
includes several weekdays in one rule. In **Weekly** or **Custom → Weekly**,
select one or more days. `row-template-weekdays.feature` saves Tuesday and
Thursday every two weeks. Flutter's `template_schedule_sync` reopens a
legacy rule and exchanges edits between desktop and mobile.
Presets represent interval one. **Custom** enables the unit and interval.
Both use the same serialized rule and reopen without changing the time zone.

## UI behavior to check in both clients

- When changing a choice, compare Web's `TemplateChoices.tsx` with
  Flutter's `template_schedule_controls.dart` and `template_property_cell.dart`.
  Use the shared database checkbox glyph with an accessible label and
  keyboard behavior. Weekdays are toggle buttons. Check the pressed state,
  disabled state and focus ring, including the last remaining weekday.
- Check Space and Escape in the title mention menu. Escape should dismiss
  the menu without changing the title or closing the editor. In Flutter,
  run `mobile_template_checkbox.feature` with the keyboard open to verify
  that tapping the far side of the field toggles the default exactly once.
- When appending a grid to an existing page, check the original note,
  the new database ID and the loaded cells in the copy. An empty loading
  indicator count alone can also describe a grid that has not mounted.
- In **Repeat**, keep the fields and action buttons in place when changing
  presets or editing values. Disable the unit and interval outside **Custom**.
  **Does not repeat** disables the start and time zone too. Disabled draft
  values must never block stopping the schedule. Reserve space for localized
  errors, including when clearing the interval or entering an invalid zone.
  Compare `TemplateRepeatDialog.tsx` with `template_schedule_dialog.dart`.
  Check the **Edit repeat schedule** title, localized interval (e.g. **2 weeks**),
  weekday weight and server description. Show nesting guidance in nested
  templates. Use **First occurrence** unless the selected weekdays exclude
  the start day, in which case use **Start date**. Keep each platform's native
  date input and font. Compare dialog and control bounds in Playwright and Flutter BDD.
  At 320 × 460, scroll to the time zone and check the full calendar icon
  and both footer buttons. Keep the 1970–2200 date range in both clients.
- Check the **New** menu with and without saved templates. Saved templates
  appear before the empty row, with **New template** at the bottom. Where
  scheduling is supported, **Repeat** comes first under **•••**.
- Open a blank page with a title. Compare `ApplyTemplate.tsx` and
  `useTemplateDestination.ts` with `inline_template_chooser.dart` and
  `empty_row_template_button.dart`. **+ New template** works even with no
  saved templates. Use a fresh draft, show the database name in the banner,
  and keep the original row unchanged when returning to it.
  A saved body can be inserted in one click.
  A properties-only choice opens its options. Typing hides the list. Close
  or edit the page during a slow copy and verify nothing is overwritten.
- Type `@` in the title, a text property and the page. **When duplicated**
  offers Today, Now, In one week and Me. Keep fixed mentions available in
  the page menu. The text opt-in belongs to title and text property picks.
  Picking a marked page mention alone must leave literal text alone.
- Review Web's `TemplateTextInput.tsx`, `TemplateMentionItems.tsx`,
  `MentionPanel.tsx` and `TemplateProperty.tsx` alongside Flutter's
  `template_variable_menu.dart`, `template_mentions.dart`,
  `mention_menu.dart` and `template_property_cell.dart`.
- Keep the database default visible when a view overrides it. Starting blank in a view
  is distinct from using the database default. Test both actions and clearing the override.
- Use the keyboard to move between creating a row and opening its template settings.
  Confirm that a truncated name is available in full.
- Insert consecutive mentions, move to another paragraph and insert another mention.
  Close and reopen the template before checking their positions.
- Exercise a failed save on a long template. Keep recovery actions visible while
  scrolling. Discard must never retry a write, including during editor teardown.
- Apply a template with a body to a populated page. Check **Replace content**,
  **Cancel** and **Append content** in that order. Keep the three actions on one
  line at desktop width. Check the title warning when applying saved properties.
  Confirm that replacement requires a second step and gives **Cancel** initial
  focus. Press Enter and verify the original page stays intact. Check the same
  initial focus for template deletion. Explicitly confirm each action separately.
- In both editors, check long names in the banner and menu with the mouse
  and keyboard. Only clipped names should reveal a tooltip. Check the selected
  value and the saved fixed value in date, person and self-relation menus.
- Reopen a UTC repeat rule at 02:30 on a day when that time is skipped in the
  device's time zone. Preserve the wall time. Test invalid fields, a delayed save,
  transient errors and a server without the schedule endpoint.

## Compatibility checks

- **Records.** In one transaction, write changed `row_template_v2:<id>`
  records, the ordered `row_templates` JSON array and its exact UTF-8
  `row_templates_projection_sha256`. A deleted record stores the string
  `null`. A mismatched hash lets an older client's array edits win. Preserve
  unrelated records and test a delete followed by a reopen. Open the same
  template in Web after Desktop autosaves. Close Desktop's editor, then
  save in Web. A newer timestamp alone must allow the save. A changed
  snapshot or deletion must still block it. For legacy records, read missing
  creation time as zero and missing update time as the creation time.
  Reopening a template must never generate a new revision from the clock.
- **Defaults.** Missing `default_row_template_view:<view_id>` inherits
  `default_row_template`. An empty value explicitly starts blank. An ID
  selects a template. One-off **Empty row** changes neither setting.
  Preserve the distinction between absent and cleared icons and covers.
- **Documents.** `doc_data` contains `DocumentDataPB` bytes. Read external
  `meta.text_map` first, even after a clear, then fall back to Flutter's
  inline `data.delta`. Recompute body content without counting the title.
  Flutter can omit a leaf's empty children list while keeping its
  `children_id`. Restore the empty Yjs array before atomic creation.
  A missing order for a block with children is invalid.
  A missing legacy body may need its `doc_view_id` loaded. A corrupt or
  unavailable body must never be saved as a blank replacement.
- **Identity.** Editing keeps the template, document and embedded IDs stable.
  A draft grid and its rows stay private. Duplicating the definition gives
  it new document, view and owned database IDs. Creating a real row also
  gives the owned rows new IDs. Web uses atomic creation for this step. Linked
  views keep their authorized source, with `permission_source_view_id`
  distinct from the archived `source_view_id`. Never copy live rows into
  the link. Verify a source field rename and restoring a trashed row in its
  original position. Open two linked grids for the same source, remove one
  and use **New** in the other. Check legacy archives without `is_linked`.
- **Linked grid archives.** Edit only the parent text of a legacy template,
  then duplicate the original. Both saves must preserve view settings, row
  order and the permission source while omitting source rows and template
  metadata. Repeat with a self-link missing `is_linked`. Owned grids keep
  their nested templates and repeat settings.
- **Linked row creation.** With the draft open, change the source and try
  **New** with inherited, named and blank defaults. Use the current source
  catalog and ignore retired templates in the archive. Disconnect or restore
  the source while a body loads and verify that creation stops. Compare
  `draft.test.ts` and `useNewRowTemplateDispatch.test.tsx` with Desktop's
  `linked_row_template_archive_test.dart`.
- **Linked calendars and relations.** Select a calendar slot and check the
  current default, its body and an explicit blank override. Create a row
  with an uncached legacy body and a two-way relation. Verify that private
  field menus and row editors cannot use the creation callbacks to delete
  reciprocal fields or submit a first body under a draft view ID.
- **Unknown settings.** A view in the archive can have entries that this
  version does not know. Keep them under their own keys, in the archive and in
  the views that are made from it.
- **Resolution.** Resolve `appflowy_template_variables`,
  `appflowy_template_fields`, `template_when` and the **This row** relation
  filter on a copy. Preserve fixed values. Existing-page Apply keeps the
  destination ID. Replacement requires confirmation. Properties and
  appearance are separate writes and can fail after the body succeeds.
  Check each marker against the current property type on Web, Desktop
  and the Cloud worker. After a conversion, retain the new fixed value.
  Resolve `@now` with its time in Calendar as well as on a normal row.
  While authoring, choosing a person in the draft must not notify them.
- **Existing pages.** Confirm only the version that the user selected.
  Reject an unseen change or keep the captured version. Check the page
  again after asynchronous work. Preserve intentional blank paragraphs
  on Append and report missing two-way relation targets. On a populated
  row, defer reading template bodies until the picker opens.
- **Self-relations.** For a relation targeting the template's own database,
  both clients label the choice **This row** and store `@this_page` under
  the property ID in `appflowy_template_fields`. Resolve it to each new row
  ID, or to the existing row ID when applying properties. Mentions still use
  the document ID. The reserved UUID for linked-view filters stays in filters.
  Preserve the fixed choice in the archive. A supplied creation value wins.
  Recheck the relation target when copying and verify both sides after a
  rename and reload. An older reader can use its saved fixed default.
- **Repeat.** Cloud owns top-level schedules for connected workspaces.
  Check the generated row's `created_by` and initial `last_edited_by` both
  display **AppFlowy Automation** (`9007199254740991`). Keep this ID out of
  assignments and mentions. A manual copy still uses the current user.
  Compare Web's `src/application/database-yjs/attribution.ts`,
  `AttributionCell.test.tsx` and `shared-value-controls.test.tsx` with
  Premium's `attribution_field.dart`, `database_attribution_cell_test.dart`
  and `filter_picker_search_test.dart`.
  A failed request never starts a local timer. Only Premium Local runs
  schedules on the device. Nested `row_template_repeat:<id>` entries in
  `row_templates_meta` stay dormant until an owned copy is published.
  A weekly rule may include `weekdays`, a list of distinct ISO day numbers
  from Monday (1) to Sunday (7). When omitted, use the start weekday.
  Count intervals from the Monday of the start week in the rule's zone.
  Never publish before the start. Upgrade Cloud before saving selected days.
  Test both orders of the Daily restriction. Reject Daily on a template
  with owned children and reject creating or duplicating a child while
  Daily is active. Selecting all seven days every week has the same
  restriction. Every other week is still weekly. Keep the saved selection.
  Check the parent before writing child metadata, even
  for a blank child. A draft child has no published schedule endpoint.
  Normalize case without changing a supported time zone alias. When
  upgrading tzdata, refresh Web's `template/schedule-time-zones.json`
  from the sorted names in `chrono_tz::TZ_VARIANTS` on Premium. Compare
  with Flutter's `latest_all` and Cloud's `chrono_tz` before adding names.
  When an old zone cannot be saved, allow correction or disabling the rule.
  On template duplication, rewrite the view ID in both the
  `default_row_template_view:<id>` key and the serialized rule's `view_id`.
  Preserve explicit blank defaults, rule settings and the dormant cursor.
  Check `template/duplicate.ts` and Premium's `database_editor_row_template.rs`
  together. A linked view must never start another series. See Cloud Premium's
  `doc/context/data/row_template_schedule.md`.

## Cloud behavior and client BDD coverage

Use the worker cases in Cloud Premium's
`doc/context/data/row_template_schedule.md` when changing scheduled copies.
Web scenarios live in `playwright/bdd/features/database/row-template-workflows.feature`
and `row-template-relation.feature`. Desktop scenarios live under
`appflowy_flutter/integration_test/desktop/bdd/database/`. The table describes
assertions in the suites. Record execution results separately for each PR.

| Cloud behavior | Web Playwright BDD | Desktop Flutter BDD |
| --- | --- | --- |
| Scheduled self-relations | Run `row-template-relation` with `RUN_CLOUD_TEMPLATE_SELF_RELATIONS=1`. Check the related row and reciprocal row against the scheduled ID. | Run `cloud_row_template_relations` with `--dart-define=RUN_CLOUD_TEMPLATE_SELF_RELATIONS=true` against a Cloud build that resolves `@this_page`. |
| Read, edit and stop | A second browser context reads the weekly rule, changes to a yearly leap day, loses the successful response and retries. The first reads the change and stops it. | `cloud_row_template_repeat` exchanges monthly, yearly and daily edits with a separate HTTP client for the same account. |
| Invalid edits | A request interceptor changes one field at a time. The real endpoint rejects the interval, date and zone. Reopening shows the last saved rule. | `cloud_row_template_repeat` sends invalid settings through the HTTP client and checks that the saved rule survives. |
| Date and creator | Web leaves the app before the due minute. The test reads persisted title, date and person cells from Cloud, then reopens the row and the original template. | `cloud_row_template_repeat` checks the scheduled properties and both mentions across a UTC date boundary. |
| Repeated saves and stop/start | The filtered row keeps its ID across a repeated save and a stop/start in the same minute. The test checks Cloud through another worker poll. | `cloud_row_template_repeat` replays the weekly rule, re-enables it and checks that the original occurrence stays unique. |
| Nested defaults and schedules | Manual and scheduled parent copies activate independent monthly rules. A daily parent edit is rejected. The scheduled copy keeps the child view default. | `cloud_row_template_repeat` checks the daily restriction, weekly parent, daily child, template order, remapped defaults, explicit blank override and independent child stop. |
| Relations and linked views | `row-template-relation` checks both relation directions, the rollup and the original database and row order in a second browser context. | `cloud_row_template_relations` checks both persisted cells, the original grid and a linked filter combining **This row** with a fixed row. |
| View filters | The Done filter wins over an explicitly unchecked default. | `cloud_row_template_filter` checks the conflicting default, a second unchanged property and the body. |
| Deleted source | After a confirmed deletion, the worker retires the rule without adding a row. | `cloud_row_template_repeat` checks deletion before the due minute, retirement and unchanged row IDs. |
| Older template writer | A simulated client updates only the ordered array, leaving the digest and per-ID record stale. Cloud publishes the new title and archived body once. Web reopens the same template ID and daily UTC rule, then stops it. | Current Desktop writes both formats. This browser scenario simulates an earlier writer. |
| Older Cloud | Only the schedule request returns HTTP 404. Manual creation remains usable. | `test/bdd/database/template_schedule_sync.feature` uses the Flutter widget harness to check the unsupported state and offline retry on desktop and mobile. |

For manual self-relations, compare the **This page** scenario in
`row-template-relation` with the **A template relation follows each new row**
scenario in `row_template_workflows`. Both check IDs after creating two rows
and applying properties to an existing row. Web also renames the copies and
reloads. Desktop checks that applying only the body leaves the relation alone.
The Flutter widget scenario `test/bdd/database/template_self_relation.feature`
checks which fields offer the option and switches back to the fixed value.

For local workspaces, `row_template_workflows` closes the grid before
making each of two rules due in turn. Reopening adds one row each time and
preserves every prior row ID. In `mobile_row_templates`, a copy starts with
Repeat off and deleting the copy preserves the original weekly rule.

Do not infer full client coverage from a server test. The real three-level
chain, role changes before publication, loss of access to a relation target,
calendar edge cases such as DST and short months, and a copied Form's
Responses view still need dedicated client journeys. Keep lease recovery,
staged uploads, replica contention and SQL performance in the Cloud suite.
A second browser context or HTTP client does not exercise a running
Desktop app and Web together.

## Two-way check

Use one disposable Cloud workspace with independent client storage. Repeat
with the starting client reversed. Wait for sync between each step.

1. Create a text-only template. Create another with a dynamic date, an
   owned grid with a named row and a link to an existing grid. Set a view default
   and start blank in a second view. Close and reopen the editor.
2. On the other client, check the body and defaults, edit a grid cell and
   save. Reopen on the first client. Check the new value and unchanged IDs.
   Rename a source row and check the link. Editing the owned grid should
   produce no live creation request or per-cell loading flash.
3. Create two rows. Edit one owned grid and verify the other row and template
   are unchanged. Both links should still show the same source. Append to
   an existing page, cancel replacement, and verify the original text.
4. For sync changes, edit different templates concurrently, delete one and
   reopen both clients. Try saving a stale editor after it has received a
   remote change. Offline writes to the same record still use CRDT conflict
   resolution. For Repeat changes, run an occurrence with clients closed,
   verify one owned child series, then stop it.

## Repeatable tests

Run from the Web root and the Premium `frontend` directory respectively.
The shared fixture contains real Yrs and Yjs updates. Regenerate changed
samples with their producing clients and keep both fixture files identical.
Web reads the fixture in `template/__tests__/interop.test.ts`. Premium
runs `desktop_edits_merge_with_real_web_updates` in `row_template.rs`.

```sh
# Web
pnpm exec jest --runInBand --coverage=false 'database-yjs/template/' 'database-yjs/creation/' 'DatabaseTemplateButton'
pnpm exec bddgen test -c playwright.bdd.config.ts
# Use an isolated Cloud with the schedule migrations and worker for the full suite.
RUN_CLOUD_TEMPLATE_SCHEDULES=1 RUN_CLOUD_TEMPLATE_SELF_RELATIONS=1 RUN_CLOUD_TEMPLATE_WEEKDAYS=1 pnpm exec playwright test -c playwright.bdd.config.ts --project=chromium --workers=2 --timeout=180000 features/database/row-template-
```

```sh
# Premium frontend
(cd rust-lib && cargo test -p flowy-database2-data --lib template)
(cd appflowy_flutter && flutter test --concurrency=1 test/unit_test/database/template/template_workflows_test.dart test/bdd/database/legacy_row_template_defaults_test.dart test/bdd/database/template_schedule_sync_test.dart)
```

On macOS also run the affected Flutter BDD scenarios in
`appflowy_flutter/integration_test/desktop/bdd/database/`, including
`row_template_workflows`, `cloud_row_template_embedded_database`,
`cloud_row_template_repeat`, `cloud_row_template_relations` and
`cloud_row_template_filter`. Use `--dart-define=RUN_CLOUD_TEMPLATE_REPEAT=true`
for the scheduler cases with a disposable local Cloud stack. Add
`--dart-define=RUN_CLOUD_TEMPLATE_WEEKDAYS=true` for the multi-day case. See the
Cloud template Repeat section of `appflowy_flutter/integration_test/runner.md`.
For shared Flutter changes include
`mobile/bdd/database/mobile_row_templates.feature` under the integration
test root. A browser opening a native fixture verifies decoding. Only two
independent running clients can verify the full interactive round trip.

With both checkouts available, set `WEB` to the Web root and `NATIVE` to
Premium's `frontend` directory, then compare the shared artifacts.

```sh
cmp "$WEB/docs/database-row-template-parity.md" "$NATIVE/docs/database-row-template-parity.md"
cmp "$WEB/src/application/database-yjs/template/__tests__/fixtures/row_template_interop.json" \
    "$NATIVE/rust-lib/flowy-database2-data/tests/fixtures/row_template_interop.json"
```
