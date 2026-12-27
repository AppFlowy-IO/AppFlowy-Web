# Document breadcrumb on Web

Flutter Desktop reference `AppFlowy-Premium@338ec2b1e9`. The block stores
`document_breadcrumb` with empty data. Its host supplies the hierarchy. Page
moves and title edits therefore require no block mutation.

![Document breadcrumb in light mode](previews/breadcrumb/light.png)

![Document breadcrumb in dark mode](previews/breadcrumb/dark.png)

## Flutter to Web coverage

| Flutter source | Web check |
| --- | --- |
| `breadcrumb_item.dart` and `breadcrumb_block_component.dart` | `breadcrumb.spec.ts` covers empty-line replacement, adding below text, name and alias search, pointer and keyboard insertion, repeated immediate Undo/Redo, selection dismissal and reload. |
| `widgets.dart` and `breadcrumb_width_calculator.dart` | The same browser suite checks the current-page hint, ancestor and hidden-page navigation, tooltip, keyboard opening, Escape, narrow and wide layouts, read-only interaction and both themes. |
| `widgets.dart` and `row_detail_breadcrumb.dart` at `295e3795f6` | Flutter assigns the toast to the active view. Web also shows it when the container opens that same view or the direct container lacks tab data. Both browser themes check a different first tab still navigates and the appended row label shows a tooltip. Jest checks the active view during primary-cell edits. |
| `row_subpage_breadcrumb_title_test.dart` and `row_document_subpage_breadcrumb.feature` | `BreadcrumbItem.row-title.test.tsx` renders the block using real Yjs row data. It checks the primary cell before the child, stale and missing folder names, renaming, detached rows and cleanup. |
| `breadcrumb_sync_on_open_document_test.dart` | The same Jest suite switches hosts, checks that the previous title disappears and rejects stale metadata. It also covers trash, restoration and a denied parent. |

Flutter's related tests exercise the title bar. No Flutter slash insertion
test was found. Database tab deletion in `database_view_breadcrumb_delete_test.dart`
and the account sign-in steps are outside this document block's scope.
Navigation and folder services are simulated. The Flutter check uses the
production BlockPB reader, block validator, BreadcrumbRow with supplied
ancestors and native writer. It does not run the Rust folder listener,
live Cloud synchronization or an authenticated cross-device session.

## Notion guide comparison

[Notion’s advanced blocks](https://www.notion.com/help/writing-and-editing-basics)
describe a generated path to the host page. The browser suite inserts the block
and checks the saved data contains no path. The row-title suite moves the same
open page between two parents using the navigation provider and checks both
the visible labels and the new link target.

[Notion’s workspace guide](https://www.notion.com/help/intro-to-workspaces)
describes ancestor navigation and an ellipsis for intermediate pages. The
browser suite clicks visible and collapsed ancestors and returns from a
subpage preview. The guide describes workspace navigation generally. It
does not prescribe the row drawer toast or how a preview closes.

## Reproduce the saved-data check

Run from the Web worktree with `FLUTTER_APP` set to the Flutter checkout's
`frontend/appflowy_flutter` directory. Use Playwright's isolated Chrome for Testing.

```sh
web_root=$PWD
scratch=$(mktemp -d)
WEB_BLOCK="$scratch/web.json" pnpm exec playwright test -c playwright.integrations.config.ts breadcrumb.spec.ts
(cd "$FLUTTER_APP" && flutter test --no-pub "$web_root/playwright/fixtures/breadcrumb/flutter_compatibility_test.dart" --dart-define="WEB_BLOCK=$scratch/web.json" --dart-define="NATIVE_BLOCK=$scratch/native.json")
NATIVE_BLOCK="$scratch/native.json" pnpm exec playwright test -c playwright.integrations.config.ts breadcrumb.spec.ts
pnpm exec jest --runInBand BreadcrumbItem.row-title slash-menu-options SlashPanel.creation
```

## Acceptance notes

- `types.ts`, `SlashPanel.tsx`, `en.json` and `fr-FR.json` register the block and available Flutter strings. `breadcrumbs.svg` and `title_bar_divider.svg` use Flutter artwork and inherit the theme color.
- `Element.tsx` and `editor.scss` render and highlight the block. `useDocumentPath.ts` resolves its host and `BreadcrumbBlock.tsx` uses shared title sources, icons, ghost buttons, tooltips and dropdown items. The current page has an accessible current-page marker and the overflow trigger has an accessible name.
- `image.fixture.tsx` supplies a deterministic ancestor chain for the existing Slate editor harness. The test files above and `flutter_compatibility_test.dart` cover the integration.
- `component-backlog.md` records why the header's fixed-count overflow cannot serve this block. The shared SpaceIcon accepts an optional fallback and ignores outdated icon requests. Only the document breadcrumb opts into the home fallback. The header, design tokens, backend and Flutter source are unchanged. There is no separate Breadcrumb guideline or feature frame. Guest filtering, published navigation and live sync were not exercised against a real account.

## Desktop screenshot follow-up

The General → page reference shows a 14px space icon, 12px chevron, and
compact actions centered on the same line. `ControlActions.tsx` uses Flutter's
`breadcrumb-add.svg` and the existing square-dot drag artwork for this block.
The block-controls `utils.ts` applies the matching `editor.scss` rules only to
breadcrumbs. Other blocks retain their action icons and positioning.

The browser suite checks those dimensions in both themes with a catalog home
icon. It also checks that hovering the current page leaves the background
unchanged and centers the 36px tooltip 4px below the trigger. The screenshot
comparison uses the shared tooltip corner radius and the existing Web
text spacing from `SearchAIOverview`. Font rasterization and corner curvature
can differ slightly from Flutter.
