# Simple Table clipboard and alignment

Web base `beeae5b8` and Flutter Desktop base `7fa1b896ab` use the same document keys. No document migration is needed.

A full Web selection writes a URI-encoded, base64 Slate fragment on the HTML table. Desktop reads the table, row, cell and paragraph hierarchy into fresh nodes and filters text marks and table attributes. Invalid fragments and unsupported block types use ordinary HTML import. A partial Web rectangle omits the full fragment. Desktop exports HTML and a UTF-8 JSON document in the existing clipboard marker. Older flat copies use the destination width for the explicit Paste Table action.

A paste into existing cells transfers content. The destination owns its headers, widths, colors, alignment and cell identities. Extra rows and columns are appended when needed. A full table pasted outside a grid keeps source styling.

## Regression mapping

| Flutter | Web | What to verify |
| --- | --- | --- |
| `simple_table_style_operation_test.dart` | `SimpleTable.interactions.test.ts` and the latest axis case in `simple-table-integrity.spec.ts` | Explicit cell alignment, matching row or column marker, stale markers, lowercase and title-case keys |
| `web_table_clipboard_test.dart` | Full table clipboard and Desktop full table paste in `simple-table-integrity.spec.ts` | Both headers, widths, cell tint, formatted link, per-cell override, row move, saved row and column styles |
| Clipboard service, copy command and grid paste tests | Desktop paste into existing cells, partial rectangle and rich HTML cases, `table-fragment.test.ts` | Only selected cells, empty cells, adjacent values, rich runs, destination layout, history and reload |

The Flutter fixture is the decoded Web editor copy with ephemeral IDs removed. Flutter's widget test drives the paste command using an in-memory clipboard. The return fixture in `playwright/fixtures/editor/desktop-simple-table.json` comes from Flutter's copy operation after moving row 1 to 0, setting axis styles and reopening through DocumentDataPB. The inline color test adds a color to the JSON only, so an HTML fallback cannot pass it. Playwright wraps that output as the Desktop clipboard service does, writes browser HTML and uses keyboard paste in the Slate/Yjs editor in both themes.

These checks cover the two clipboard formats and local persistence. They do not exercise a running Desktop app exchanging the system clipboard with Chrome, a live Cloud session, or arbitrary third-party HTML.
