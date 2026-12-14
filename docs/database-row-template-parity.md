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
| Body and draft lifecycle | Data `template/document.ts`, `draft.ts`, UI `DatabaseTemplateButton.tsx` | Data `database_editor_row_template/document_content.rs`, manager `template_draft.rs`, Flutter `application/template/template_draft_document_service.dart` |
| Inline databases and linked views | Data `template/draft-database.ts`, `draft-layout.ts`, UI `DraftDatabaseBlock.tsx` | Data `database_snapshot.rs`, `database_editor/template_draft/linked.rs`, manager `template_draft/archive.rs` |
| Duplicating, creating and applying | Data `template/duplicate.ts`, `creation/row-template-graph.ts`, `dispatch/row.ts`, `template/apply.ts`, UI `ApplyTemplate.tsx` | Data `database_editor_row_template/duplicate.rs`, `creation.rs`, Flutter `application/template/template_body.dart` |
| Dates, people, properties, This page | Data `template/variables.ts`, `cell.ts`, `creation/row-template-graph-data.ts` | Data `database_editor_row_template/variables.rs`, Flutter `application/template/template_variables.dart`, `template_mentions.dart` |
| Repeat and nested copies | Data `template/schedule.ts`, `creation/row-template-graph-data.ts` | Manager `template_schedule.rs`, `template_schedule/rule.rs`, data `form_settings_snapshot/row_templates_snapshot.rs` |

## Compatibility checks

- **Records.** In one transaction, write changed `row_template_v2:<id>`
  records, the ordered `row_templates` JSON array and its exact UTF-8
  `row_templates_projection_sha256`. A deleted record stores the string
  `null`. A mismatched hash lets an older client's array edits win. Preserve
  unrelated records and test a delete followed by a reopen.
- **Defaults.** Missing `default_row_template_view:<view_id>` inherits
  `default_row_template`. An empty value explicitly starts blank. An ID
  selects a template. One-off **Empty row** changes neither setting.
  Preserve the distinction between absent and cleared icons and covers.
- **Documents.** `doc_data` contains `DocumentDataPB` bytes. Read external
  `meta.text_map` first, even after a clear, then fall back to Flutter's
  inline `data.delta`. Recompute body content without counting the title.
  A missing legacy body may need its `doc_view_id` loaded. A corrupt or
  unavailable body must never be saved as a blank replacement.
- **Identity.** Editing keeps the template, document and embedded IDs stable.
  A draft grid and its rows stay private. Duplicating the definition gives
  it new document, view and owned database IDs. Creating a real row also
  gives the owned rows new IDs. Web uses atomic creation for this step. Linked
  views keep their authorized source, with `permission_source_view_id`
  distinct from the archived `source_view_id`. Never copy live rows into
  the link. Verify a source field rename and restoring a trashed row in its
  original position. Check legacy archives without `is_linked`.
- **Resolution.** Resolve `appflowy_template_variables`,
  `appflowy_template_fields`, `template_when` and the **This page** relation
  filter on a copy. Preserve fixed values. Existing-page Apply keeps the
  destination ID. Replacement requires confirmation. Properties and
  appearance are separate writes and can fail after the body succeeds.
- **Repeat.** Cloud owns top-level schedules for connected workspaces.
  A failed request never starts a local timer. Only Premium Local runs
  schedules on the device. Nested `row_template_repeat:<id>` entries in
  `row_templates_meta` stay dormant until an owned copy is published.
  On template duplication, rewrite the view ID in both the
  `default_row_template_view:<id>` key and the serialized rule's `view_id`.
  Preserve explicit blank defaults, rule settings and the dormant cursor.
  Check `template/duplicate.ts` and Premium's `database_editor_row_template.rs`
  together. A linked view must never start another series. See Cloud Premium's
  `doc/context/data/row_template_schedule.md`.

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
RUN_CLOUD_TEMPLATE_SCHEDULES=1 pnpm exec playwright test -c playwright.bdd.config.ts --project=chromium --workers=2 --timeout=180000 features/database/row-template-
```

```sh
# Premium frontend
(cd rust-lib && cargo test -p flowy-database2-data --lib template)
(cd appflowy_flutter && flutter test --concurrency=1 test/unit_test/database/template/template_workflows_test.dart test/bdd/database/legacy_row_template_defaults_test.dart test/bdd/database/template_schedule_sync_test.dart)
```

On macOS also run the affected Flutter BDD scenarios in
`appflowy_flutter/integration_test/desktop/bdd/database/`, including
`row_template_workflows`, `cloud_row_template_embedded_database` and
`cloud_row_template_repeat`. For shared Flutter changes include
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
