# Simple table user scenarios

Use the desktop reference workflows in `AppFlowy-Premium/frontend/user_cases/document/tables/` to compare experiences. The table identifies the closest Web checks and where their scope differs. A row with tests does not imply every step on every platform has been exercised.

| Workflow | Web checks | Scope |
| --- | --- | --- |
| DTB01 • Edit a roster and its headers | [Roster](bdd/features/editor/simple-table-roster.feature), [page](e2e/page/simple-table.spec.ts), [headers](bdd/features/editor/simple-table-headers.feature) | Slash-insert a table, populate it, insert, duplicate, clear and delete on both axes. Check all remaining cells and header states after navigation and reload. Separate tests cover keyboard activation and intersection styling. |
| DTB02 • Retain column widths and alignment | [Capacity plan](bdd/features/editor/simple-table-roster.feature), [block actions](bdd/features/editor/simple-table-block-actions.feature), [reorder](bdd/features/editor/simple-table-reorder.feature) | Resize, distribute and fit to page. Verify widths and alignment after moving and reopening the draft. |
| DTB03 • Convert and undo | [Block actions](bdd/features/editor/simple-table-block-actions.feature) | Check surrounding paragraphs, tab-separated text, database contents, identity, keyboard history and reopening. For merged tables, check that all four values survive conversion and undo restores the original owners. |
| DTB04 • Distinguish cell, range and document editing | [Keyboard BDD](bdd/features/editor/simple-table-keyboard.feature), [page](e2e/page/simple-table.spec.ts), [integrity](e2e/integrations/simple-table-integrity.spec.ts), [block actions](bdd/features/editor/simple-table-block-actions.feature) | Select cell text with Shift and arrow keys, go through the lines of a nested list with the arrow keys, Tab, replace a range, delete the document and undo. Web Select All targets the whole body on the first press. Desktop selects the cell text first. |
| DTB05 • Reorder without losing layout | [Roster](bdd/features/editor/simple-table-reorder.feature), [integrity](e2e/integrations/simple-table-integrity.spec.ts) | Move complete rows and columns in an isolated draft, also below a merged title. Shared tables restrict moves. |
| DTB06 • Grow a wide table | [Growth](bdd/features/editor/simple-table-growth.feature), [add row](bdd/features/editor/simple-table-add-row-scroll.feature), [selection](bdd/features/editor/simple-table-selection-scroll.feature) | Check all 24 values, empty additions, widths and surrounding text after reopening each of four variants. The bottom control preserves horizontal position. The corner control reveals the new column. The manual draft expects a fixed horizontal position for both controls. |
| DTB07 • Drag beyond the viewport | [Roster](bdd/features/editor/simple-table-reorder.feature) | Drag a row through the upper edge of a seeded 20-row draft, release, scroll normally and reopen. |

## Merge behavior

* [Signed-in editing](bdd/features/editor/simple-table-merge.feature) covers reverse selection, one-axis groups, empty cells, headings and lists, editing, unmerge, shared delete protection, undo, redo and reload.
* [Disconnected editors](bdd/features/editor/simple-table-sync.feature) open two independent browser contexts with the same Yjs document. They edit independently and exchange updates in the test. The assertions cover row and column deletion, concurrent merge and unmerge, a live caret, empty members, read-only display and persisted values.
* [Clipboard](bdd/features/editor/simple-table-merge-clipboard.feature) checks cut and undo through a partial group, of some text in a merged cell and of a selection that ends in one, preservation of the uncopied link, independent ownership after a page-to-page copy, and flattened rich text in an existing grid.
* [Conflict tests](../src/components/editor/components/blocks/simple-table/__tests__/SimpleTable.merge-conflicts.test.ts) replay old-client deletes and both delivery orders on fresh documents. [Browser integrity](e2e/integrations/simple-table-integrity.spec.ts) also checks the legacy desktop clipboard fixture, structural actions, history, menus and navigation in both themes.

## Run and audit

Run these commands from the Web root. The signed-in scenarios require the Playwright test stack. The isolated browser suites start their own fixture server. Keep the clipboard cases serial.

```sh
pnpm exec bddgen test -c playwright.bdd.config.ts
pnpm exec playwright test -c playwright.bdd.config.ts --workers=1 playwright/.features-gen/playwright/bdd/features/editor/simple-table- --list
pnpm exec playwright test -c playwright.bdd.config.ts --workers=1 playwright/.features-gen/playwright/bdd/features/editor/simple-table-
pnpm exec playwright test -c playwright.block-link.config.ts simple-table-integrity.spec.ts
pnpm exec playwright test --project=chromium playwright/e2e/page/simple-table.spec.ts
pnpm test:table-merge-conflicts
```

The [simple-table-bdd CI group](../.github/playwright-groups.json) selects every generated editor feature with the `simple-table-` prefix. The page and integration suites run separately. Count scenario examples once per project. Counts overlap across suites and cannot establish a percentage of user behavior.

## Remaining manual checks

Verify Web and native desktop side by side on a real synchronized workspace, including reconnecting an older installed client and a physical clipboard round trip. Verify touch controls and IME composition on supported devices. Recheck HTML-only fallback in older clients. The conversion scenarios verify retained values and undo, without specifying how every export format should represent a span.
