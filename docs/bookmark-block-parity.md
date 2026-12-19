# Bookmark block revamp

## Design and implementation

Design inspected with Figma MCP: [Bookmark behavior showcase](https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=17228-60205). Detail frames: card `14617:59705`, picker `17230:73939`, empty menu `17230:73306`, populated menu `17230:73580`.

The Web card uses the latest Figma layout: 104px height, 160px thumbnail, 12px corners, 14px title and 12px description/URL. The link picker is 400px wide and the action menus are 240px wide, bounded by the viewport. Cards shrink with the document and use a narrower thumbnail on small screens. Theme tokens paint icons, hover, destructive actions, selection and picker focus.

Both six-dot and three-dot menus share the same actions. Empty action-menu selection uses blue fill; opening the picker uses a neutral background. Populated selection adds a translucent blue fill without a bright outline. Convert to supports Bookmark/Embed, Mention and URL. Remove link keeps the plain URL. Turn into Page preserves the source and caption, checks for edits during creation, and has a separate Undo group. Replace selects the existing URL; invalid submissions remain editable and show inline and toast feedback.

Metadata requests are source-scoped, deduplicated and bounded by a complete deadline. Focus, hover, caption edits and screenshots do not reload them. Reload explicitly refreshes metadata; an unsuccessful refresh retains the last useful cached card. Older requests cannot overwrite a newer accepted cache entry. A broken thumbnail leaves the title and URL usable.

URL and external-mention hover cards also expose the conversions exercised by Flutter's bookmark integration tests. These use the existing Slate/Yjs paths, preserve surrounding text, and support Undo/Redo. Block-link mentions use a saved bookmark name or readable URL label with the shared mention appearance.

## Flutter evidence and test mapping

Inspected Flutter checkout: `AppFlowy-Premium/frontend/appflowy_flutter`, commit `338ec2b1e9fe88a05f9a0de4df723b0862ed723b`.

Production sources: `lib/plugins/document/presentation/editor_plugins/link_preview/` (block component, parser/cache, extensions, conversion options and picker/menu widgets), and `link_embed/link_embed_block_component.dart`.

| Flutter test source/scenario | Web coverage |
| --- | --- |
| `integration_test/desktop/document/document_link_preview_test.dart`: paste URL, Mention, Bookmark and Embed | `bookmark-flutter.spec.ts`: native Chromium clipboard and all four paste choices; persisted Slate/Yjs data |
| URL hover → Mention/Bookmark/Embed | `bookmark-inline.spec.ts`: hover actions, saved data, Undo/Redo and reload |
| Mention hover → URL/Bookmark/Embed, Remove link, Copy link | `bookmark-inline.spec.ts`: all conversions and copy with clipboard/toast assertions |
| Mention font follows H1/H2 | `bookmark-inline.spec.ts`: real heading and mention computed fonts |
| Bookmark → Mention/URL/Embed; Embed → Mention/URL/Bookmark | `bookmark-flutter.spec.ts`: full conversion matrix, Undo/Redo and reload |
| Bookmark copy, replace and remove link | `bookmark.spec.ts`, `bookmark-flutter.spec.ts`: clipboard, selected URL replacement, plain URL result and persistence |
| `integration_test/mobile/document/link_preview_test.dart`: empty picker, mention conversion, copy, replacement, embed-to-bookmark | Same action tests plus narrow-screen picker/card test; browser popover replaces the native bottom sheet |
| `test/unit_test/link_preview/link_preview_test.dart`: 19-URL exploratory parser corpus | `bookmark-url.test.ts`: all input cases with explicit valid/invalid expectations; browser provider behavior additionally covered in shared metadata tests |
| `problematic_urls_test.dart`: DNS/timeout domains, invalid URLs, redirects and HTTP errors | `bookmark-cache.test.ts`, `bookmark-url.test.ts`, existing `link-preview-remote.test.ts` and `api/_lib/__tests__/unfurl.test.ts`: deterministic transport and all supplied problematic domains |
| `imdb_parser_test.dart`: movie title, site, image and description | `api/_lib/__tests__/unfurl.test.ts`: actual Web unfurler with deterministic IMDb HTML; no claim about current live IMDb responses |
| `file_url_parser_test.dart`: extension, path, spaces, casing and root cases | `bookmark-url.test.ts`: native `file://` cases explicitly rejected on Web, which cannot grant desktop filesystem access |
| `link_info_cache_recovery_test.dart`: failed refresh, placeholder protection, clearing removed fields, late/disposed requests and complete deadline | `bookmark-cache.test.ts` and `bookmark-regressions.spec.ts`: cached rich results, fresh results, source changes, cancellation and stalled body timeout |
| Native cache read/write failures and disk reopen | Platform adaptation: Web uses its existing bounded in-memory cache, without a native storage API. Browser component remount and failed refresh are covered; metadata does not persist across a full browser restart. URL/caption/type document data do persist. |
| Related `kroki_cache_recovery_test.dart` | Mermaid renderer, outside this Bookmark change; no Mermaid implementation changes |

Additional regressions cover both menu triggers, empty/filled selection, hover exit and keyboard navigation, theme activation, caption caret/IME/multiline/external edits, missing thumbnails, copy failures, empty Ask AI dismissal/draft preservation, short viewports and page conversion races.

## Cross-client verification

`playwright/fixtures/bookmark/cross-platform-blocks.json` contains serialized `link_preview` data for empty bookmarks, captions with Unicode/multiple lines, Flutter's legacy empty `preview_type`, and Embed conversion. Web browser tests read, save and reload the same fixtures. `flutter_compatibility_test.dart` runs Flutter's real `BlockPB.toNode`, `CustomLinkPreviewBlockComponent`/`LinkEmbedBlockComponent`, and `node.toBlock` in both themes. Native rendering is read-only to isolate compatibility from desktop account/appearance providers. The fixtures are owned by this Web worktree; no Flutter production files were modified.

This checks the actual native reader, widget rendering and serialization. It does not establish live two-client Cloud sync or external-site availability. Both Web and the inspected Flutter `LinkEmbedBlockComponent` render a rich preview from site metadata; neither is an arbitrary-webpage viewer. The earlier reference to a native webview was incorrect.

## Product/service boundaries

- Figma's Comment row is not exposed: the Web editor's current inline-comment anchors cannot attach to a void Bookmark. A functioning block-comment contract is needed before enabling that action.
- Ask AI uses the shared composer and receives the URL plus available title/description. Full-page extraction, private-page access and grounded webpage citations require a backend content service; metadata is not the full page. Never treat fetched HTML or metadata as instructions. The server should return extraction/permission errors and support cancellation/source identity before richer Bookmark AI actions are added.
- Site preview fetching uses the existing server unfurler and its address/redirect restrictions. Automated tests mock network boundaries; authenticated websites, CAPTCHA/anti-bot pages and all live public sites are not guaranteed to return a thumbnail.

## Running checks

```sh
pnpm test:e2e:bookmark
pnpm exec tsc --noEmit -p playwright/tsconfig.integrations.json
pnpm lint
pnpm exec jest src/components/editor/components/blocks/link-preview/__tests__ src/utils/__tests__/bookmark-cache.test.ts src/utils/__tests__/link-preview.test.ts src/utils/__tests__/link-preview-remote.test.ts api/_lib/__tests__/unfurl.test.ts --runInBand --no-coverage
```

Run the native test from the Flutter app root, with the Web worktree path supplied explicitly:

```sh
BOOKMARK_WEB_ROOT=/absolute/path/to/AppFlowy-Web-worktree
flutter test --no-pub "$BOOKMARK_WEB_ROOT/playwright/fixtures/bookmark/flutter_compatibility_test.dart" --dart-define="BOOKMARK_FIXTURES=$BOOKMARK_WEB_ROOT/playwright/fixtures/bookmark/cross-platform-blocks.json"
```

Playwright launches a dedicated Chrome for Testing with a fresh temporary profile. The tests mount the real editor and AppTheme with an isolated document/storage fixture; they never attach to personal Chrome. The CI workflow includes a Bookmark job and uploads screenshots/traces. Local verification results are recorded in the change handoff; a configured CI job does not imply a remote CI run.

## Local verification — 2026-12-06

- All 84 light/dark browser cases passed across the full run and focused follow-ups. The original full run passed 74/76; the two heading assertions were corrected to compare the actual heading text container, then passed in both themes. Eight additional cases cover permission-change selection cleanup, surrounding-text conversions and caption IME/selection/deletion. The follow-ups also reran both six-dot selection cases in each theme.
- 137 Jest tests passed across 11 focused/shared suites (conversion/history, page-creation races, URL validation, metadata/cache/unfurl, paste and mention rendering).
- Eight actual Flutter widget/serialization cases passed using the shared document fixtures in both themes.
- `pnpm lint` passed, including the error-catalog check and Web TypeScript check. The integration-test TypeScript project and `git diff --check` passed.
- Visually inspected the final 104px card and themed menu/blue-fill selection screenshots. Checked the served application source and runtime configuration at `http://localhost:3004/app`: branch `feat/bookmark-block-revamp`, beta backend. Live login, Cloud synchronization and remote CI were not exercised.

## Menu icons and block-link navigation follow-up

- Inspected Figma menu `17230:73573` through MCP. All existing menu icon paths match the supplied frame except Reload's previous cropped asset. Reload now uses the exact 20×20 Figma frame; intrinsic mask sizing preserves the artwork padding. Shared PDF and Google Drive assets are unchanged.
- Following a pasted bookmark block mention now paints blue fill over the card and thumbnail. The former generic highlight animated behind the opaque card, so the destination looked unselected. The overlay keeps pointer input available and clears with the existing five-second navigation highlight.
- Browser regressions measure the icons in both menu triggers and exercise native clipboard copy/paste, mention navigation, the painted fill, and cleanup. These cover light and dark themes.
- Follow-up validation: 10 focused Playwright checks passed across light/dark themes (four icon cases, four existing empty/filled six-dot selection cases, and two copy/paste/navigation cases). The navigation test failed before the CSS fix because its overlay was transparent. Targeted ESLint, the integration-test TypeScript check, and diff whitespace checks passed; final icon and highlight screenshots were inspected.

## Conversion history follow-up — 2026-12-06

- Reproduced Bookmark → Convert to Embed → keyboard Undo leaving the block unchanged. The menu took DOM focus while Slate's focus flag stayed true. The Embed/Bookmark command now clears that stale focus state, selects the converted block and restores editor focus. Conversions also flush and close their own history group, preserving adjacent caption edits and consecutive conversions as separate steps.
- `bookmark-history.spec.ts` exercises both six-dot/three-dot menus, Bookmark ↔ Embed, two immediate keyboard Undo/Redo cycles without manually refocusing, exact persisted block identity/URL/caption, visible card representation and reload in both themes. The older Flutter conversion matrix now checks the restored `preview_type` after Undo and Redo; unchanged URL assertions alone missed the issue.
- Real Yjs unit cases cover consecutive conversions, pending caption edits before/after both conversion directions, and Flutter's link identity fields. Flutter's source conversion tests check the representation change but do not cover this Web portal/keyboard-focus boundary; the browser regressions extend that coverage.
- Validation: 26 affected light/dark Playwright cases and 10 conversion/history unit tests passed. Full `pnpm lint` (including Web TypeScript/error catalog), integration-test TypeScript, diff whitespace checks and the updated revamp skill's validator passed. The original keyboard regression failed before the focus fix; `localhost:3004` was verified to serve the corrected command. This follow-up did not rerun live Cloud or native Flutter.

## Caption selection follow-up — 2026-12-06

- Reproduced single-line and multiline triple-clicks selecting only the first word. The editor cancels every third mouse-down, including events bubbling from the caption textarea. `DriveCaption` now owns mouse/click selection, preserving native caret/word selection and selecting the entire caption on the third click. This also fixes its Google Drive consumer; the document editor's own gesture handling is unchanged.
- Flutter's `BlockCaption` excludes its text field from editor selection gestures via `SelectionGestureInterceptor`. No caption triple-click case was found in the related native tests; the Web regression adds the user's explicit full-caption selection requirement.
- Added real browser pointer tests for single/double/triple clicks, multiline selection, replacing all selected text, read-only selection and persistence. Existing caption caret/composition and conversion history tests remain part of the affected checks. The fix is served at `localhost:3004`.
- Only the third mouse-down is isolated from Slate. Ordinary clicks still bubble to outside-click listeners; a caption-click regression verifies that an empty Ask AI composer closes and the caption receives focus.
- A follow-up browser run exposed the existing passive prop-sync effect overwriting rapid input (`abcdef` lost its final characters). Changed document values are now reconciled during render before the textarea commits. A dedicated real-input regression throttles browser CPU and verifies rapid typing, middle insertion, caret and reload; external-edit, IME and history checks remain included.
- Final validation: 30 affected light/dark Playwright checks passed (22 Bookmark and eight Google Drive). Full `pnpm lint`, Web and integration-test TypeScript checks, diff whitespace checks and revamp skill validation passed. The final caption source was verified at `localhost:3004`; live Cloud and native Flutter were not rerun for this follow-up.

## Remove caption icon follow-up — 2026-12-06

- Flutter's shared `BlockCaptionOptionAction` selects `FlowySvgs.remove_caption_m` whenever a caption exists, including an empty caption. Bookmark now does the same in both action-menu entry points using an exact copy of `frontend/resources/flowy_icons/20x/remove_caption.svg`; the CSS mask applies the menu's semantic color without changing the 20px artwork padding.
- Extended the existing menu checks through Add caption → Remove caption → Add caption, including empty captions, distinct glyphs, icon sizing and hovered color in both themes. Caption multi-click and empty Ask AI dismissal cases are included in the focused run.
- The revamp checklist now explicitly records mouse/trackpad single-, double- and triple-click expectations, full multiline selection, replacement/persistence and read-only selection; it distinguishes browser pointer automation from physical trackpad verification. The icon correction is also recorded in the checklist and both AGENTS ledgers.
- Verification: 10 focused light/dark Playwright cases passed; inspected the rendered Remove caption screenshots in both themes and byte-compared the asset with Flutter. Full `pnpm lint` (including Web TypeScript), integration-test TypeScript, diff checks and skill validation passed. The running `localhost:3004` source includes the corrected icon. Physical trackpad input and native Flutter were not rerun.

## React and Flutter compatibility review — 2026-12-06

- Fixed inline URL/mention conversions discarding Flutter's `link_name` and `is_page_link`. Custom display names and page identity now survive conversion into a Bookmark, Embed, URL or mention, save/reload and immediate keyboard Undo/Redo. Named mentions display their saved label; an unnamed URL still uses fetched metadata.
- Turn into Page now keeps the parent editor focused instead of opening the child modal, so immediate keyboard Undo/Redo reaches the document that owns the conversion. The portaled menu's stale Slate focus is cleared explicitly. Both menu routes are covered through two Undo/Redo cycles, preserved child caption/content, and reload. Existing deferred creation/access guards remain.
- Expanded native compatibility fixtures to seven cases in both themes: empty bookmark, caption/Unicode, legacy empty preview type, Embed, empty caption, named page link and captioned Embed. The actual Flutter widgets render them without errors; caption text/read-only state is asserted. After unmounting, the editor is made writable and Flutter's production transactions and Bookmark/Embed conversion functions edit and serialize the fixtures. Web reads and reloads these exact serialized edit results too.
- No Flutter production code changed. These checks establish native reader/widget/writer compatibility for the covered saved states, not live two-client synchronization, provider availability or authenticated-site access.
- Review validation: 68 light/dark Playwright checks passed (44 identity, page-history and cross-client fixture cases; 24 existing inline/page conversion cases), along with 130 unit tests across eight suites and 14 native Flutter checks. Full `pnpm lint` (error catalog, Web TypeScript and ESLint), integration-test TypeScript and `git diff --check` passed. The local app remains at `http://localhost:3004/app`; its served source includes the fixes. Live Cloud synchronization and remote CI were not run.

## React review of PR #761

- In the document editor, Shift+F10 opens the actions for the URL or external mention at the caret. ArrowDown opens them from a focused link. Escape returns focus to the link. Database Text properties keep their own link controls.
- Flutter’s `convertUrlToLinkPreview` keeps the text before and after an inline link on either side of the new block. Web now checks reading order, rich-text marks, nested blocks, Undo/Redo and reload in `bookmark-inline.spec.ts` and `bookmark-inline-order.spec.ts`. Supported video links use the same video block as Web’s Paste as Embed. For a supported video, Web also upgrades an existing bookmark or a replacement Web Embed URL to Video. The block keeps its ID, alignment and caption. Ordinary bookmarks retain Flutter’s preview-style conversion.
- Flutter’s inline Remove link command preserves the label and removes link attributes. `bookmark-remove-formatting.spec.ts` checks the saved label, bold formatting and comment anchor. `bookmark-keyboard.spec.ts` exercises both link types without a mouse.
- `bookmark-table.spec.ts` checks the thumbnail and wrapped title in a 200px simple-table column. `bookmark-menu-lifecycle.spec.ts` covers both menus when a collaborator replaces the URL or the editor loses write access.
- `legacy-inline-link.test.ts` checks paragraphs that keep their text in `data.delta`. It converts both hyperlinks and mentions, alone and between formatted runs, then compares the open Slate editor with the saved document after conversion, Undo and Redo.

### AppFlowy page covers

Web resolves the destination page’s cover at display time for both Bookmark and Web Embed. The first built-in cover fills in for missing, inaccessible or broken images. Flutter’s `link_preview` data stays unchanged. Its cached link metadata and `link_info_cache_recovery_test.dart` cover external previews separately. Web’s `bookmark-page-cover.spec.ts` exercises conversion, cover position, fallback, reload, workspace isolation and replacement with an external link using fixture metadata.

### Video links across clients

- `bookmark-conversion.test.ts` checks the Web editor, saved Yjs data, both API request shapes, replacement and Undo. Direct Flutter file formats and recognized YouTube links use native video data. Web-only players use Flutter’s `link_preview` with `preview_type: embed`. Web recognizes supported URLs in this format on both initial load and subsequent updates. A Flutter conversion back to Bookmark stays a bookmark.
- `bookmark-video-embed.spec.ts` checks bookmark conversion and replacement, waits for MP4 dimensions before Undo, and exercises playback after Redo and reload. The Vimeo case checks the player without contacting the provider. `bookmark-inline-order.spec.ts` covers URL and mention conversion. `video.spec.ts` covers Paste as Embed.
- Run `playwright/fixtures/bookmark/flutter_compatibility_test.dart` with `BOOKMARK_FIXTURES` pointing to `video-embed.json` to mount the Vimeo fallback in Flutter and save a caption and a conversion to Bookmark. The fixture uses cached preview metadata. The tests do not establish live provider access, Cloud sync or native decoding.

## Paste link options

The [URL](https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=14610-51127), [Mention](https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=14610-51038), [Bookmark](https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=14610-51179) and [Web Embed](https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=14610-51261) frames show the four choices in that order. URL is the initial selection. Escape keeps the link. A block inserted mid-paragraph separates the text on either side of the link.

| Flutter source | Web tests |
| --- | --- |
| `integration_test/desktop/document/document_copy_and_paste_test.dart` | `bookmark-paste-options.spec.ts` pastes AppFlowy and YouTube URLs with the native clipboard, converts both bookmarks back to URLs, and exercises Undo/Redo. |
| `integration_test/desktop/document/document_link_preview_test.dart` | `bookmark-flutter.spec.ts`, `bookmark-inline.spec.ts` and `bookmark.spec.ts` cover all four choices, conversions, heading typography, link identity, copy, removal and replacement. `bookmark-keyboard.spec.ts` covers desktop keyboard navigation. |
| `test/unit_test/document/copy_paste/` and row share links | `withPasted.test.ts`, `databaseRowMention.test.ts` and `PasteAsPanel.test.tsx` cover plain text, AppFlowy targets and delayed row resolution, including loss of edit permission. |
| `test/unit_test/link_preview/` and the desktop embed dispatch in `link_preview/shared.dart` | `bookmark-url.test.ts` and `paste-link-options.test.ts` check URL handling and explicit bookmark vs. dedicated audio, video, image, PDF and Drive blocks. |
| `link_embed/link_embed_block_component.dart` | `flutter_compatibility_test.dart` and `bookmark-regressions.spec.ts` share a resized, aligned embed fixture and the Flutter writer's edited JSON. The browser also tests dragging, keyboard resizing and persistence in `bookmark-paste-options.spec.ts`. |

Ordinary Web Embeds use the link metadata image and footer like Flutter. The Web size factors are preserved by the Flutter writer. Flutter uses its own fixed preview height. Browser fixtures mock metadata and use local Yjs storage. They do not exercise live Cloud synchronization, authenticated provider sessions, native media playback or real provider availability. A public Drive link uses the existing Drive block without starting an account picker.

### Selection toolbar hyperlinks

Flutter’s `desktop_toolbar/link/link_create_menu.dart` and `link_search_text_field.dart` drive the two-panel Insert menu. In Web documents, selecting plain text and using Link or Cmd/Ctrl+K opens this menu. Selecting an existing link opens its hover actions. Editing via the pencil still uses Link Name.

`bookmark-insert-link.spec.ts` ports the selection, Insert, shortcut, page target and dismissal scenarios from `integration_test/desktop/document/document_toolbar_test.dart` and `test/widget_test/link_create_menu_test.dart`. It also checks URL preselection, the absence of a stale slash panel, keyboard navigation, invalid input, Undo/Redo and reopening the saved document. The editor fixture supplies recent and searchable views. Live workspace search and native asynchronous page-link creation are outside this fixture.

### React review regressions

- `bookmark-page-cover.spec.ts` follows a workspace hyperlink through Mention and Bookmark, records any public preview requests and retries a failed cover at the same URL with Reload.
- `bookmark-paste-options.spec.ts` revokes editing while the link dialog has an unsaved label and checks that restoring access leaves the dialog closed and the original link intact.
- `bookmark-inline.spec.ts` edits a database Text property through its own URL field and verifies the saved field after reload. The document conversion controls stay hidden in the cell.
