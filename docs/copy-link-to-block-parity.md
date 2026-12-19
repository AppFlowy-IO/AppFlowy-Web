# Copy link to block: design and Flutter parity

Reference: [Figma 14610:51016](https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=14610-51016), inspected through Figma MCP. Flutter reference: `AppFlowy-Premium` commit `338ec2b1e9fe88a05f9a0de4df723b0862ed723b`.

## Behavior

- Copy uses the document host's workspace and view IDs, including documents opened inside another page. Published pages retain their public address. Clipboard success uses the shared “Copied to clipboard” toast, after the write succeeds; failure shows the shared error toast.
- The existing 20px link SVG has the same path as Figma's copy-link asset. Shared six-dot menus use a 240px paper, 12px corners, 32px regular-weight rows and 20px icon slots. Paragraph, Callout, Bookmark, File, Audio and Video show their applicable headers. Dedicated media menus and Simple Table's specific rows keep their own implementations.
- Pasted block references use the existing Flutter-compatible `mention: {type: 'page', page_id, block_id}` attributes. Web's `@` and Flutter's `$` placeholders both remain readable. No migration or new saved fields are needed.
- Same-page labels use block content; cross-page labels include the page title. Media uses its filename, an empty table uses the page title, and a populated table uses its first populated cell. Existing permission, deleted-page and metadata-retry handling remains in place.
- Pasted block references retain the general mention styling: always underlined, shared 80% text opacity, existing icons, padding and 330px truncation.
- Navigation reveals the correct document host and paints a translucent blue fill above opaque media without intercepting controls. There is no bright outline. Repeated navigation resets the five-second highlight lifetime.

## Flutter source and test mapping

Paths below are relative to `frontend/appflowy_flutter`.

| Flutter source / scenario | Web coverage |
| --- | --- |
| `integration_test/desktop/cloud/document/document_copy_link_to_block_test.dart`: correct copied URL | Browser clipboard assertion and `copy-block-link.test.ts` |
| Same file: copy/paste into another page, navigate, update block text | Real Slate/Yjs browser flow with two documents and a mocked metadata/navigation boundary |
| Same file: copy/paste into the same page, update label, navigate | Browser flow including persistence and visible target highlight |
| Same file: deleted referenced page | Browser revocation event, unavailable label and no navigation; existing mention metadata unit tests |
| `test/unit_test/document/copy_paste/paste_from_block_link_test.dart`: normal block URL | `withPasted.test.ts` verifies page and block IDs; browser compares the real Y.Text delta with the native fixture |
| Same file: database-row URL | Existing Web test preserves the `?r=` URL for Web's separate Paste as flow. Native row conversion is intentionally not imposed on block-link paste |
| `test/unit_test/simple_table/simple_table_style_operation_test.dart` (update table align) | Web block menu tests cover hover, keyboard selection, persisted row and column fields, and the mixed-state indicator. Native rendering and Cloud sync are outside this menu check. |
| `integration_test/desktop/bdd/document/simple_table_block_mention.feature` | Browser slash insertion, six-dot copy, empty-table paragraph icon/page-title fallback, live first-cell label |
| Native file/media/math/meeting label handling in `mention_page_bloc.dart` | `block-reference-text.test.ts` and existing Image/PDF/Math mention component tests; browser image filename and painted highlight |
| `block_action_option_button.dart`: shared action-menu surface, type headers and themed actions; `block_action_option_cubit_test.dart`: block-menu action dispatch | Browser six-dot audit across 25 empty/filled/text/media/structural cases per theme; `ControlsMenu.copy-link.test.tsx` covers 11 database/gallery/meeting types with the real Yjs editor and clipboard boundary |

Related person mentions/invitations/notifications, date mentions, database-row names and unsupported mention types were inventoried. They have separate schemas and workflows and are not replaced by this change. Flutter multi-block clipboard copying is also outside this single-block menu change.

## Saved-data interoperability

`playwright/fixtures/block-link/mentions.json` contains Web and native mention payloads. The browser test compares the actual Web Y.Text writer result with the Web payload, allowing only the runtime-generated target block ID to differ.

`flutter_compatibility_test.dart` runs in the Flutter repository. It reads those deltas with the production `BlockPB.toNode` reader, parses them with `MentionBlockKeys`, renders the production `MentionPageBlock` in both themes, edits through an `EditorState` transaction, and serializes through `Node.toBlock`. The resulting `flutter-saved.json` is reopened in the real Web editor, edited with keyboard Undo/Redo, persisted and reloaded.

Run native compatibility from `frontend/appflowy_flutter`, replacing `/path/to/web` with this worktree:

```sh
flutter test --no-pub /path/to/web/playwright/fixtures/block-link/flutter_compatibility_test.dart \
  --dart-define=BLOCK_LINK_FIXTURES=/path/to/web/playwright/fixtures/block-link/mentions.json \
  --dart-define=BLOCK_LINK_OUTPUT=/path/to/web/playwright/fixtures/block-link/flutter-saved.json
```

The two original native paste unit tests and four native reader/widget/writer checks passed locally. The native widget uses `initialView` to isolate its metadata boundary; it does not verify live native Cloud navigation, remote block-text retrieval, or synchronization. Native desktop does not yet implement this Figma block-reference hover card. These are compatibility checks for persisted references, not a claim that the native UI was changed.

## Web validation

```sh
pnpm test:e2e:block-link
pnpm exec tsc --noEmit -p playwright/tsconfig.integrations.json
pnpm lint
pnpm exec jest --runInBand src/components/editor/components/leaf/mention/__tests__ \
  src/components/editor/utils/__tests__/copy-block-link.test.ts \
  src/components/editor/plugins/__tests__/withPasted.test.ts src/utils/__tests__/url.test.ts
```

The Playwright suite runs in light and dark modes with the real AppTheme, editor, clipboard and Yjs storage. It uses an isolated Chrome for Testing profile, the browser's native user agent, and OS-appropriate keyboard Undo/Redo. The suite waits for the lazy editor toolbar before hovering and runs clipboard cases serially. The dedicated CI job uploads screenshots and failure traces. Fixture metadata, cover images and page access are deterministic; no live account is needed. Physical trackpad input and live Cloud synchronization remain separate verification boundaries.

## Task separation

The hover card was moved at the user’s request into the independent `feat/block-mention-hover-card` branch and `../block-mention-hover-card` worktree, based on the same `39894dd1` commit. This branch keeps copied URL identity, clipboard feedback, menu details, filename/table labels, transient destination highlighting, the Flutter interoperability fixtures and their tests. It contains no hover-card implementation or snapshot preview.

Before separation, the combined change passed the browser, unit, TypeScript and lint checks documented during development. Post-split validation is recorded below after running each task independently. The retained app continues at `http://localhost:3002/app` with its beta configuration.

Post-split verification: all 18 copy-link Playwright cases and 72 focused Jest tests passed. The Web and integration-test TypeScript projects, full lint and error-catalog checks passed. Source and served-module checks confirm that this branch has no hover-card implementation. The copy-link suite does not prohibit future hover-card behavior, so it can coexist with the independent task when merged. The remaining pre-split changes were compared with a preserved backup and match byte-for-byte outside the intended split files.

## Six-dot menu follow-up

The reported Bookmark menu was using `ControlsMenu`, whose desktop styling was restricted to text blocks. The fix applies the shared surface, typography, icon sizing and destructive hover to all generic menu consumers, using the applicable Flutter media headers. The Bookmark Figma action-menu frame `17230:73573` was inspected through MCP for dimensions and tokens. After integration with main at `930ea8d9`, Bookmark, Audio and Video use dedicated menus for both the six-dot handle and the three-dot options button. File still uses the shared menu.

The browser audit opens actual six-dot handles and copies the selected block for Bookmark/File/Audio/Video (empty and filled), paragraph/heading/lists/todo/toggle/quote/callout/divider/outline/page links, and dedicated Image/PDF/Drive/Code/Equation menus. It verifies row typography, icon size, generic paper geometry, destructive hover and clipboard feedback in both themes. Simple Table retains its dedicated layout and existing browser copy/paste scenario. Database layouts, image gallery and the AI meeting root use the same generic component and are covered by component interaction tests; no live database or meeting service is claimed. Internal column, table-cell and meeting-section nodes delegate controls to their owning/child blocks and do not gain new standalone menus. No saved document schema changes are introduced by the menu styling.

Follow-up validation: the 25-case menu audit passed in both themes against `http://localhost:3002` with isolated browser storage and fixture data. The other 18 copy-link cases passed across the complete run and focused reruns. Initial runs exposed slow cold-server startup and a test typing before Slate registered a table-cell click; readiness/selection waits now cover those boundaries. The mixed-document audit scrolls each block into view, waits for the handle's actual owner, and tolerates multiple simultaneous success toasts. Across the affected component suites and targeted reruns, 483 Jest tests passed (42 suites).

For local debugging against this worktree's running Vite server:

```sh
PLAYWRIGHT_INTEGRATIONS_URL=http://localhost:3002 pnpm test:e2e:block-link
```

The optional override accepts only local HTTP origins. CI keeps the default independent Vite worker; the final local menu audit does not establish a remote CI result. Cold workers exceeded their startup wait on this Mac during the wider checks, so the final menu audit used the running task server. Fixture routes/data remain separate from signed-in app data, and the dedicated Chrome for Testing profile remains mandatory.

## Document-link background colors (2026-12-06)

The six-dot menu now offers the existing background-color palette for both `sub_page` and `linked_page`. It stores the same `bgColor` tint tokens used by text blocks; `view_id`, page navigation and inline mention styling remain intact. Color choices revalidate the target and permissions, form separate history steps, and restore DOM editor focus after closing the palette.

The new `block-link.spec.ts` scenario exercises both page-link types in light/dark themes: choose a tint, immediate keyboard Undo/Redo twice, reopen the palette with the current swatch selected, reset to Default, Undo the reset, reload, and read-only state. Both theme cases pass in isolated Chrome for Testing against localhost:3002. The existing color-subscription and shared-menu suites pass (12 tests). Full `pnpm lint` (including Web TypeScript and the error catalog) and the integration TypeScript check also pass.

Native compatibility boundary: inspected `actions/option/background_color_block_action.dart`, `option_actions.dart`, `sub_page/sub_page_block_component.dart`, and `linked_page/linked_page_block_component.dart`. Flutter uses `bgColor` with the same `appflowy_them_color_tint*` tokens, but its color-action allowlist excludes these two page-link types, and their components do not apply the saved background. Flutter needs the corresponding color-action enablement and themed background rendering. Existing native color-subscription tests cover free/Pro palettes; there is no equivalent page-link color case to port. No Flutter code or live Cloud round trip was changed or verified for this follow-up.


## Bookmark, Audio and Video integration (2026-12-14)

The three dedicated menus now use the editor host for Copy link to block. Copy link to original continues to use the media or bookmark URL. The shared page mention label and icon come from `MentionLabel.tsx`. Audio and Video use their existing filename helpers. Bookmarks use the saved link name or the URL preview title.

- `block-link.spec.ts` exercises empty and populated six-dot menus and checks the clipboard against the selected block ID. The three-dot tests simulate a drawer by keeping a different page, row query and fragment in the address bar. They check the exact copied URL, success toast, menu dismissal and label after pasting into the editor in both themes.
- `block-reference-text.test.ts` covers saved media names, encoded paths, invalid media URLs, named and unnamed bookmarks, and empty bookmark fallback. Bookmark metadata and media files are local fixtures.
- The existing Flutter tests cover the persisted page and block reference attributes. The new menu cases exercise Web routing and clipboard behavior. Live Cloud sync and native media playback are outside these checks.

On 2026-12-14 the final local run passed 28 Playwright cases in isolated Chrome for Testing, 358 Jest tests across 38 suites, full lint and the integration TypeScript check. Four Flutter widget and serialization tests produced the same bytes as `flutter-saved.json`. Earlier menu runs lost the handle when both the document and body scrolled. The fixture now scrolls inside one viewport and waits for the scroll event to finish before hovering.
