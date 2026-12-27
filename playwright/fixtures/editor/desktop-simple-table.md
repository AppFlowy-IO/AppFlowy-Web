# Simple Table clipboard and alignment

Web base `beeae5b8` and Flutter Desktop base `7fa1b896ab` use the same document keys. No document migration is needed.

A full Web selection writes a URI-encoded, base64 Slate fragment on the HTML table. Desktop reads the table, row, cell and paragraph hierarchy into fresh nodes and filters text marks and table attributes. Invalid fragments and unsupported block types use ordinary HTML import. A partial Web rectangle omits the full fragment. Desktop exports HTML and a UTF-8 JSON document in the existing clipboard marker. Older flat copies use the destination width for the explicit Paste Table action.

A paste into existing cells transfers content. The destination owns its headers, widths, colors, alignment and cell identities. Extra rows and columns are appended when needed. A full table pasted outside a grid keeps source styling.

When pasting into an existing grid, Web checks the combined dimensions of all pasted tables and any growth of the destination. The limits are 1,000 rows, 1,000 columns and 10,000 cells. An oversized paste leaves the document unchanged and consumes the clipboard event, including any TSV fallback.

## Regression mapping

| Flutter | Web | What to verify |
| --- | --- | --- |
| `simple_table_style_operation_test.dart` | `SimpleTable.interactions.test.ts` and the latest axis case in `simple-table-integrity.spec.ts` | Explicit cell alignment, matching row or column marker, stale markers, lowercase and title-case keys |
| `web_table_clipboard_test.dart` | Full table clipboard and Desktop full table paste in `simple-table-integrity.spec.ts` | Both headers, widths, cell tint, formatted link, per-cell override, row move, saved row and column styles |
| Clipboard service, copy command and grid paste tests | Desktop paste into existing cells, partial rectangle and rich HTML cases, `table-fragment.test.ts` | Only selected cells, empty cells, adjacent values, rich runs, destination layout, history and reload |

The Flutter fixture is the decoded Web editor copy with ephemeral IDs removed. Flutter's widget test drives the paste command using an in-memory clipboard. The return fixture in `playwright/fixtures/editor/desktop-simple-table.json` comes from Flutter's copy operation after moving row 1 to 0, setting axis styles and reopening through DocumentDataPB. The inline color test adds a color to the JSON only, so an HTML fallback cannot pass it. Playwright wraps that output as the Desktop clipboard service does, writes browser HTML and uses keyboard paste in the Slate/Yjs editor in both themes.

These checks cover the two clipboard formats and local persistence. They do not exercise a running Desktop app exchanging the system clipboard with Chrome, a live Cloud session, or arbitrary third-party HTML.

## Phase 4 merge and unmerge

The table keeps every row, cell and cell ID. Each member stores a table-local string `merge_id`. The top-left cell also stores positive integer `row_span` and `column_span`. The numbers include the anchor itself. For example, a two-column header has a row span of 1 and a column span of 2.

Merge appends nonempty cells as paragraphs in row order. It preserves inline formatting, including legacy paragraphs stored in `data.delta`, and skips empty placeholders. Covered cells retain their own layout and one empty paragraph. Unmerge removes the three attributes and leaves the combined paragraphs in the anchor. Undo restores the original content distribution.

Both readers verify the full rectangle and check that every covered cell is empty before hiding it. If the dimensions or membership no longer match, or a covered cell has been edited, render the individual cells. Unmerge can remove stale membership. This is a display safeguard. Concurrent structural changes still need independent conflict tests.

| Flutter | Web | Scenario |
| --- | --- | --- |
| `simple_table_merge_test.dart` | `SimpleTable.interactions.test.ts` | Horizontal, vertical and rectangular selections, history, cell identities, persistence and Web replica projection |
| `simple_table_interaction_regression_test.dart` | `simple-table-integrity.spec.ts` | Drag, Cell actions, Tab, merge and unmerge. Flutter also checks a tap below the anchor row. |
| `web_table_clipboard_test.dart` | Web merge returns from Desktop in `simple-table-integrity.spec.ts` | A 4×4 Web table with a 2×2 merge containing Ana Lee, Plan, Bo and Sent. Flutter reads the Web fragment, renders 13 visible cells, reopens DocumentDataPB and exports the clipboard document and HTML. Web pastes the returned fixture and checks the span, rich text, link and neighbor after reload. |

The return fixture is `desktop-merged-table.json`. The original Web fragment is `web_merged_table_fragment.json` in the Flutter tests. Both use fictional data. These tests exchange serialized clipboard data and exercise local history. Live Cloud collaboration, OS clipboard handoff and mobile gestures require separate validation.

## Structural edits inside a merge

- Inserting strictly inside a span extends it. Inserting at an outer edge leaves it unchanged.
- Deleting a covered row or column reduces the corresponding span. A single remaining cell becomes ordinary. Removing the entire region deletes its contents.
- In an isolated Web draft, deleting the anchor row or column moves its rich blocks into the first surviving cell and preserves that cell's ID. In a document that can sync, Web disables deletion when it would require that move. Concurrent row and column deletions could otherwise erase both copies. Unmerge first and move any content you want to keep out of the row or column before deleting it.
- Clearing contents keeps the original cell IDs, styles and merge. Clearing a covered row or column leaves the anchor's text intact.
- Duplicating an axis containing a whole merge creates a fresh group. Duplicating a slice extends the existing group with empty members and copies unmerged neighbors normally.
- An edit that breaks a rectangle removes its merge fields. New content in covered cells stays visible. Validation alone does not write to the document.

Regression coverage pairs Flutter's `simple_table_merge_test.dart` and native clipboard widget test with Web's `SimpleTable.interactions.test.ts` and the Playwright structural merge cases. The latter exercise both axes from the menus through Undo, Redo and reload.
