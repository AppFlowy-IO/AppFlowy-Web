# Audio block: design and Flutter test mapping

Reference implementation: AppFlowy-Premium `338ec2b1e9fe88a05f9a0de4df723b0862ed723b`.
Design: [Audio behavior showcase, 14394:34422](https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=14394-34422).
Inspected through Figma MCP on 2026-12-04, including the empty/filled blocks, upload/link pickers, uploaded/external action menus, AI submenu, playback speed and volume controls. Audio-specific SVGs are the exported Figma assets.

## Implementation

- A 112px player with an 88px cover, play/pause/replay, duration, seek, mute/volume and six playback speeds. Native HTML audio owns playback; React observes its events. Caption edits, hover, window focus and screenshots retain the same media element and resource.
- The six-dot menu and three-dot menu share one implementation. Empty/filled selection uses blue fill without an outline; the upload picker uses its separate neutral active state. The menus, the Turn into submenu, the speed menu and the upload picker handle viewport collisions. Leaving the submenu's trigger and panel closes it after a short gap-crossing delay; keyboard entry and Escape restore focus correctly, including when panels first mount.
- A 400px upload/link picker matching the latest Flutter screenshot: no Cancel/Upload footer, “Drag & drop a file or click to Upload” inside the clickable drop zone, automatic upload after native selection or drop, ordered multiple uploads, replacement, retry and persistent terminal quota classifications. Upload results are scoped to the original block/source and current write permission.
- File identity and actions: filename mentions, copy-to-clipboard success feedback, duplicate, delete, Page conversion, separate Download and Open in browser, and original-link copying for externally sourced audio. Non-audio web URLs become bookmarks; pasted audio URLs support Paste as → Embed.
- Page conversion follows Flutter’s `BlockActionOptionCubit.turnIntoPage`: retain the parent document and selection instead of automatically opening the child. Restore DOM editor focus so the next keyboard Undo reaches the conversion history. The regression exercises both action-menu triggers, original audio/caption restoration, Redo and reload.
- Captions reuse the synchronous controlled draft in `DriveCaption`, including external changes, undo, native IME composition, selection replacement and removal.
- No AI actions (2026-12-07). The block offers no Ask AI, Summarize audio, Transcript or Translate transcript, and requests neither a transcription nor the AI writer. See [Released without AI](#released-without-ai-2026-12-07).

## Direct Flutter audio tests

Paths below are relative to `frontend/appflowy_flutter/`. Web browser cases are in `playwright/e2e/integrations/audio.spec.ts` and run against the real Slate/Yjs editor, AppTheme and persisted fixture document.

| Flutter source/scenario | Web equivalent |
| --- | --- |
| `integration_test/desktop/document/document_with_audio_test.dart`: local audio player | Native file chooser uploads the Flutter `sample-3s.mp3`; actual player decodes it, persists duration and reloads. Device-local filesystem URLs cannot be opened by Web. |
| Same: network audio player | Embed URL, decode, play/pause, seek, volume, all speeds and replay. The fixture serves real MP3 bytes and HTTP byte ranges. |
| Same: slash creates empty audio and opens picker | Real `/audio` typing and slash selection; picker copy/dimensions, native selection and automatic upload. |
| Same: embed audio and non-audio fallback | Audio URL is playable; non-audio URL becomes a bookmark with feedback; unsafe protocols are rejected. |
| `uploader/tab_views/embed_link_tab_view.dart` + `audio/audio_block_models.dart`: nonempty input enables Embed; malformed input shows an audio error toast without insertion | Browser regression types a leading `(` URL, clicks Embed, verifies the inline error and shared toast, then removes the extra character and submits with Enter; runs for insertion and replacement, including persisted playback after reload. Empty/whitespace remains inert; unsafe protocols fail through the same validation. Flutter's existing embed integration case covers a valid non-audio bookmark fallback, not malformed syntax; the malformed-input cases are additional Web coverage. |
| Same: paste URL → Audio Embed | Native browser clipboard paste followed by Paste as → Embed; filename and player verified. |
| Same: replace with selected local file | Three-dot Replace opens the picker; selection immediately changes the source/name. Uploaded files have an empty, focused Embed Link field. |
| `integration_test/mobile/document/audio_test.dart`: local, network, slash, embed/fallback, replace | The corresponding five browser scenarios above. The Flutter native bottom sheet/file picker is adapted to the Web popover/file input; this is not a claim of running Flutter mobile tests. |
| `test/unit_test/document/audio/audio_duration_reader_test.dart`: immediate, delayed, absent duration | `AudioPlayer.test.tsx`: metadata events, delayed duration with stable player identity, and unknown duration without invalid writes. `transcription-media.test.ts` additionally verifies decoder cleanup, cancellation and timeout. |

## Related shared tests and historical regressions

| Flutter source / previous requirement | Web coverage or adaptation |
| --- | --- |
| `test/unit_test/file_storage_upload_limit_test.dart`: single upload/storage limits retain server identity and suppress Retry | `audio-upload.test.ts` ports safe classification, persisted error codes and terminal Retry suppression. Browser reload case verifies the resulting UI. Uploads still use the injected application upload service; no plan limit is overridden. |
| `test/bloc_test/file_upload_progress_bloc_test.dart`: loading/completion/error | Browser upload/failure/retry cases and upload-state lifecycle tests. Web's editor upload callback exposes a Promise, not byte-progress events; the block shows an indeterminate indicator instead of invented percentages. |
| `integration_test/desktop/cloud/document/document_file_upload_test.dart`: retry until successful | Browser failure → persisted local recovery file → reload → Retry → playable result. This mocks Cloud's upload boundary, not a live Cloud outage. |
| `test/unit_test/document/option_menu/block_action_option_cubit_test.dart`: deletion/duplication | Real editor duplicate/delete case, independent native players; shared multi-block action behavior is unchanged. |
| `test/unit_test/shared/local_first_media_cache_test.dart`: account isolation, old results, focus stability, resource cleanup | `useAudioSource.test.tsx` covers account changes, stale completion, source replacement, same-account stability and blob revocation. `audio-file-cache.test.ts` covers one download per account and source, shared by playback and Download, cancelled with its last holder, failing after 30 seconds without bytes, and replaced on Retry. Protected audio downloads only when played or downloaded. `audio-upload-lifecycle.test.ts` covers real Yjs source transitions/unmount/reconnect. Native SQLite/offline-cache reopening and atomic Save As are native-only; Web does not gain a persistent offline media cache in this change. |
| `test/unit_test/core/helpers/media_url_launcher_test.dart`: protected routes and external destinations | Existing `file-storage-url.test.ts` and `download.test.ts` cover exact-origin routes, self-hosted paths, authentication, external lookalikes and anonymous published-file fallback. The shared fetch helper now accepts an abort signal. Browser Open/Download verifies the two distinct actions. |
| Prior PDF/Image/Drive selection, theme and menu regressions | Browser cases for both action-menu triggers, empty/filled blue fill, neutral picker state, menu width, destructive hover, viewport containment and the Turn into submenu in both actual AppTheme modes. |
| Caption reset/caret/refresh/mention regressions | Real typing at the start/middle/end, multiline/native IME, selection replacement/removal, persistence, external changes and undo; screenshot/focus/visibility events do not reload the player. Filename mention retains shared truncation and underline. |
| AI composer dismissal and real source content | Not applicable since 2026-12-07: the block has no AI actions. One browser case checks, for a populated and an empty block through both menu triggers, that no AI action is offered and that nothing is sent to transcription or the AI writer while the server reports both as available. The transcription service keeps its own tests (provider failure, cancellation, retries, source limits, usage checks); the AI meeting block uses it. |

## Boundaries

- Flutter upload and URL validation accept MP3, WAV, OGG, FLAC, AAC, WMA, ALAC, AIFF and M4A (`lib/shared/patterns/file_type_patterns.dart`). MPGA is not in that Flutter allowlist; Web additionally accepts it to match the Figma hint. This is extension acceptance, not a codec compatibility certification.
- Figma includes Comment for media. The current Web inline-comment API requires a nonempty text range; audio is a void block and has no compatible anchor. Flutter's audio menu also omits Comment. This change does not add an inert Comment action or change the comment storage contract.
- The Figma audio AI actions are implemented neither in Flutter's audio menu nor, since 2026-12-07, in Web's. Web's integration was removed before release and is kept in PR #768.
- [Audio Ask AI backend handoff](audio-block-ask-ai-backend.md) records the contracts and the service behavior that Transcript, Summarize, Translate and Ask AI need before they return.
- Native filesystem access, operating-system media players, Flutter platform codecs and native mobile bottom sheets are not browser equivalents. Supported decoding depends on the browser; decode failures expose Retry without losing the source.
- Tests launch a dedicated Chrome for Testing with a temporary Playwright profile. They never attach to a personal Chrome session. Browser fixtures use no live account or workspace data.

## Verification commands

```sh
pnpm exec playwright test -c playwright.audio.config.ts
pnpm exec tsc --noEmit -p playwright/tsconfig.integrations.json
pnpm exec jest src/components/editor/components/blocks/audio/__tests__ \
  src/utils/__tests__/download.test.ts src/utils/__tests__/file-storage-url.test.ts \
  src/components/editor/components/panels/paste-as-panel/__tests__ \
  src/components/editor/components/leaf/mention/__tests__ --no-coverage --runInBand
pnpm lint
```

## Verified on 2026-12-04

- 26 audio browser scenarios × 2 actual AppTheme modes: all 52 validated. The full run passed 51 and exposed an Escape focus-return bug in the light-theme translation submenu. After fixing the focus effect, the affected submenu and final upload-spacing scenarios passed in both themes (4/4 targeted rerun). Dark-mode submenu coverage also passed in the full run.
- 232 tests across 18 unit/service suites passed, including all new audio suites and related transcription, file-access, mention and paste coverage.
- 6 shared PDF Ask AI/summary browser cases passed after the MediaAssistant integration.
- `pnpm lint` passed (error catalog, Web TypeScript and full ESLint). The dedicated Playwright TypeScript project, final touched-source lint, CI YAML/script validation and `git diff --check` passed.
- Added `pnpm test:e2e:audio` and the light/dark Audio CI job with screenshot/trace artifacts. The GitHub job itself has not been run remotely.
- User-facing app: `http://localhost:3009`, served from `feat/audio-block-revamp`. Verified the changed source and beta runtime configuration, and beta's allowed localhost origin. No live-account login or live transcription was claimed.

- Upload-picker follow-up: removed both footer buttons to match the latest Flutter screenshot and changed the copy to “Drag & drop a file or click to Upload”. All 8 light/dark click-upload, drop, replacement and short-viewport/dismissal browser checks passed; the Playwright TypeScript check and focused source lint also passed.

- Menu/Undo follow-up: the new regressions first reproduced stuck submenus and missing immediate keyboard Undo. All 16 focused light/dark cases are now validated (14 passed in the initial final run; after correcting the six-dot hover helper, all 6 six-dot cases passed on rerun). Coverage includes both menu triggers, Page conversion/Undo/Redo and persisted caption restoration, pointer exit, portaled and flipped submenu entry, independent nested-translation dismissal, keyboard focus and Escape, short viewports and toolbar icon contrast. Full `pnpm lint`, the Playwright TypeScript project and `git diff --check` passed. The testing browser retains its native user agent so Slate’s platform-specific Redo shortcut agrees with Playwright’s modifier keys.

## React review follow-up (2026-12-04)

- Reproduced and fixed Retry displaying 2x while native playback returned to 1x. The chosen speed now updates `defaultPlaybackRate` as well as `playbackRate`; native rate events keep the menu synchronized. Both public-URL and protected-blob retries are covered.
- Reproduced a detached audio element retaining its source. A resource effect now captures and releases the native element on source/attempt changes or unmount, with setup that also survives StrictMode replay. Caption edits and ordinary rerenders retain the current resource.
- Reproduced a pending upload committing after an account switch. Upload ownership now captures the editor's committed account scope during staging and network work, including retry and A → B → A transitions. Rejected late completions preserve the recovery file for a new explicit retry.
- Verification: 55 audio unit/lifecycle tests passed, including real Yjs account-transition cases and StrictMode cleanup. All 26 targeted browser cases passed across light/dark themes: the new regressions, captions, upload recovery/order, transcription actions, native playback controls, duplication, preview retry, and read-only playback. Full `pnpm lint` (error catalog, Web TypeScript, and ESLint), the Playwright TypeScript check, and `git diff --check` passed. These browser cases use isolated Chrome for Testing and mocked service boundaries. Confirmed `http://localhost:3009` serves both the resource cleanup and account-scoped upload guard.

## Invalid-link feedback follow-up (2026-12-04)

- Reproduced the user's leading-parenthesis URL leaving Embed disabled, which made the existing submission error unreachable. Match Flutter's nonempty-input button behavior, with whitespace treated as empty.
- Clicking Embed or pressing Enter now leaves malformed/unsafe URLs and the original block intact, marks the field with the shared destructive variant, associates inline error text for accessibility, focuses the field and shows the standard error toast. Both use “This audio link isn't valid.” instead of the inherited PDF wording. Editing clears the inline error; valid non-audio URLs still use the bookmark fallback.
- Verification: all 10 targeted light/dark browser cases are validated (8 passed initially; the bookmark test's ambiguous toast selector was corrected and both affected cases passed on rerun). The 20 URL/format unit tests, full `pnpm lint`, dedicated Playwright TypeScript check, and `git diff --check` passed. Inspected both themed error screenshots and confirmed `http://localhost:3009` serves the updated input and submission logic. Browser audio URLs use deterministic media fixtures, not live providers.

## Additional React review (2026-12-04)

- Reproduced a stale Replace picker overwriting a collaborator's newer audio. The picker now captures its opening source through lazy state and checks that source and current write access before link submission, bookmark conversion or upload staging. A conflict closes the picker with feedback and preserves the newer source/caption. The existing async upload guard continues to protect changes after staging starts.
- Reproduced a playback error unmounting the speed menu's anchor, then Retry reopening that menu against the detached element and making the editor inaccessible behind its modal. Retry now clears speed/volume anchors in the event handler before recreating controls, retaining the chosen playback settings.
- Added browser cases for all three stale replacement paths and failure/retry with both playback popovers. These extend the Flutter/history mapping with Web-specific collaborator and React DOM-lifetime regressions.
- Verification: all 28 targeted Playwright cases passed in light/dark themes, including the 10 new regression cases, along with 55 audio unit tests. Full `pnpm lint` (error catalog, Web TypeScript and ESLint), the Playwright TypeScript check and `git diff --check` passed. Browser tests use isolated Chrome for Testing with real editor state and mocked service boundaries. Confirmed `http://localhost:3009` serves both fixes.

## PR #755 React review follow-up (2026-12-06)

- Protected audio no longer downloads when a document opens. The first Play, AI action or Download fetches it once per account and source, and the others reuse those bytes. A download fails only after 30 seconds without bytes.
- Playback progress re-renders only the time and seek bar. A drag seeks once, on release; MUI's commit for a key that changed nothing no longer seeks to an earlier drag's value. Popper options keep their identity, so a submenu is not repositioned and refocused on every render. The player loads with the first audio block.
- Transcript, Summarize, Translate and Ask share one transcription per block, account and source. Audio AI requires `enable_meeting`; self-hosted servers skip the gateway-only usage check. Audio writer requests use the `Flex` layout, and only Ask starts with web search on.
- The browser drag case first failed intermittently on warm loads: the press reached the link picker's closing backdrop, which outlives the picker's content. `embed()` now waits for the popover root to unmount.
- Verification: 540 unit tests in 29 suites and all 47 browser cases in both themes (94 runs) passed. Nine browser and four unit mutations, each restoring one old behavior, failed the test that guards it. `pnpm lint` and the Playwright TypeScript project passed. Transcription and the writer are mocked at their HTTP boundaries; no live Cloud or AssemblyAI run was made.

## Released without AI (2026-12-07)

- The Audio block's AI actions are removed: the Ask AI toolbar button, the Ask AI row of both menus with Summarize audio, Transcript and Translate transcript, the audio assistant, and the general Ask AI that an empty block offered. The block requests neither a transcription nor the AI writer.
- Not changed: playback, upload and link pickers, captions, Turn into Page, Download and Open in browser, mentions and paste, and the AI meeting block's own transcription.
- `MediaAssistant` is the file it was before the Audio block. PDF, Image and Google Drive use it as before.
- The removed integration and the review fixes made to it are kept in PR #768.
- Verification: the audio browser suite passed in both themes (39 cases, 78 runs). The new no-AI case failed 4 of 4 on the earlier block: on the Ask AI toolbar button for a populated block and on the menu's rows for an empty one. The PDF, Image and Google Drive Ask AI and summary cases passed (14 runs). 3,988 unit tests in 239 suites passed. `pnpm lint`, the Playwright TypeScript project and `git diff --check` passed. Services are mocked at their HTTP boundaries; nothing ran against a live server.
