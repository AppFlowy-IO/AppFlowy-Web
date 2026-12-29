# Video block: Flutter port and verification

Reference: AppFlowy-Premium `338ec2b1e9fe88a05f9a0de4df723b0862ed723b`, under
`frontend/appflowy_flutter/`. The Web task starts at `origin/main` `9bc6c02c` in
the independent `AppFlowy-Web-worktrees/video-block-revamp` worktree.

Design: Figma Page, `13562:26528`. The MCP inspection included the empty/uploaded
menus, upload and link pickers, empty surface, hover toolbar, playback controls,
compact controls, error preview, central play action and seek preview. Existing
matching AppFlowy menu icons are reused; the video, play and error assets were
downloaded from those Figma frames. The video picker retains the design's
Cancel/Upload footer; choosing a file starts uploading immediately.

## Flutter scenario mapping

| Flutter source and scenarios | Web coverage / adaptation |
| --- | --- |
| `integration_test/desktop/document/document_with_video_test.dart`: local/network playback, slash insertion, valid video and bookmark fallback, replacement, playback speed | `playwright/e2e/integrations/video.spec.ts`, with the real editor, file chooser/drop, saved Yjs data, native `<video>`, and service-boundary mocks |
| `integration_test/mobile/document/video_test.dart`: local/network playback, insertion, fallback, replacement | Same behavior scenarios; the Web compact player and keyboard controls replace Flutter's native mobile sheets |
| `integration_test/desktop/bdd/document/video_playback.feature`: upload, changing decoded frames, pause | `video-playback.spec.ts`: actual Flutter `assets/test/videos/sample.mp4`, elapsed time and changing canvas frames, then pause |
| `video_fullscreen.feature`: playback, fullscreen, changing frames, exit, continued playback, pause | Same DOM/decoder retained through the browser Fullscreen API; browser test checks element identity, increasing time and rendered frames |
| `integration_test/desktop/bdd/document/file_paste.feature`: file clipboard creates a video block | `videoClipboard.test.ts` and real Chromium `beforeinput` tests with video bytes plus HTML, no duplicate/file block, playback and reload. Database first-body uploads retain their detached owner and publish a cloud video; OS file-URI clipboard access is adapted to browser file bytes |
| `test/plugins/document/presentation/editor_plugins/video/video_player_size_test.dart`: cached/delayed dimensions, invalid dimensions, retained valid dimensions, errors/cleanup | `VideoPlayer.test.tsx`; real-browser sizing and four pointer/keyboard resize handles in `video-playback.spec.ts` |
| `video_block_tab_activity_test.dart`: initially hidden/inactive or offscreen resources | Visibility-gated first mount in the browser suite. Once loaded, the Web player remains mounted across scrolling, focus and screenshots. This intentionally avoids the historical embed-refresh regression |
| `video_block_component.dart`, `video_block_models.dart`, `document_data_pb_extension.dart`: shared attributes and native reads | `cross-platform-blocks.json` runs through real Web Slate/Yjs creation/editing, Axios page creation, and Flutter's production block reader/widget/writer. `video-playback.spec.ts` checks Web geometry, source actions and reload; `flutter_compatibility_test.dart` checks native reader/widget compatibility in both themes |
| `video_player_error_test.dart`, missing-audio-device integration scenario | Browser decoder failures, Retry and retained source are covered. Native mpv's audio-output-driver diagnostic is not a browser API; it is not simulated as a claim of native parity |
| `video_player_configuration_test.dart`: Linux hardware decoding and macOS texture/software rendering | Native-only configuration; browsers own codec and GPU selection. No Web equivalent is claimed |
| `integration_test/shared/document_video_test_operations.dart` and video BDD step helpers | Scenarios ported using Playwright/native media state and actual frames, not copied Dart widget discovery or native texture IDs |
| `test/unit_test/file_storage_upload_limit_test.dart`, `test/bloc_test/file_upload_progress_bloc_test.dart`, cloud document upload/retry tests | Upload state/ownership tests, persisted recovery-file Retry, terminal quota suppression, hosted upgrade behavior and successful permitted upload in the browser suite |
| `test/unit_test/document/option_menu/block_action_option_cubit_test.dart` | Six-dot/three-dot menu parity, delete, independent duplicate, filename mentions, Page conversion with immediate keyboard Undo/Redo |
| `test/unit_test/shared/local_first_media_cache_test.dart` | Web authenticated-fetch ownership/abort/object-URL cleanup and staged-file retry tests. Native SQLite/filesystem cache, cookies and native reopen behavior are not claimed |
| `test/unit_test/core/helpers/media_url_launcher_test.dart` | Shared Web authenticated file-route/download tests plus Open in browser vs Download browser actions; tokens are never persisted in block data |

The former live-signup `playwright/e2e/video-embed.spec.ts` scenarios are migrated to
`video-links.spec.ts` and the main video suite. Protocol normalization is preserved;
valid non-video links now follow Flutter's bookmark fallback with feedback.

Additional regression coverage includes neutral picker vs blue-fill menu selection,
themed icons and destructive hover, pointer/keyboard submenus, viewport collisions,
replacement drafts and stale completion, captions/IME/caret/undo/reload, copy success
toasts, source/account cancellation and supported link validation. Since 2026-12-07
one case checks that the block offers no AI action; see
[Released without AI](#released-without-ai-2026-12-07).

The user's replacement correction adds full-URL selection when Embed Link opens.
Both menu triggers are covered in each theme, including real typing, caret edits,
tab switching, reopening, and persistence. Uploaded files still start with an
empty focused URL field; this is an explicit Web UX requirement.

## Compatibility and boundaries

- Upload extensions follow Flutter: MP4, MOV, AVI, WebM, FLV, M4V, MPEG and H264.
  Browser decoding depends on the actual container/codec. Unsupported playback
  leaves the source intact with Retry and replacement actions.
- Both numeric Web `video_type` and Flutter `url_type` are written for new sources.
  The shared `url_type` takes precedence when Flutter replaces a Web source and
  leaves its legacy numeric key unchanged. Flutter intrinsic dimensions plus
  `size_factor` are supported; legacy Web pixel widths retain their displayed size
  when intrinsic metadata arrives. Missing alignment defaults to Center, matching
  Flutter. Unresized portrait videos use Flutter's natural size calculation.
  Resizing cancels if its source/account/saved size changes.
- Flutter's `VideoBlockComponentState.videoWidth/videoHeight` read doubles directly.
  Ordinary JavaScript JSON serialization emits `480` rather than `480.0`, which
  throws in that reader. The shared Web block-data writer preserves decimal
  literals for video dimensions and `size_factor` on creation and subsequent edits.
  Turn into Page and database-row first-body requests use the same representation,
  including through Axios' request transformations. Other blocks and integer
  metadata keep their existing serialization. This prevents new incompatible writes;
  it does not migrate every previously saved document. A defensive Flutter reader
  follow-up should accept `num` and convert to double for historical integer data.
- Provider titles come from the initialized SDK, with an eight-second bound and replacement/name guards. Existing provider playback uses ReactPlayer's provider integration. Provider
  availability, private-video permissions, advertising and third-party cookies
  remain external boundaries; fixture tests are not live provider certification. The provider-boundary fixture retains the real ReactPlayer and cross-origin iframe to verify clicks, scrolling, resize capture and stable identity.
- Native full screen is adapted to the browser Fullscreen API. The underlying
  video is retained, including position, speed and volume.
- Flutter's current video action menu omits Comment. The Figma mock includes it,
  but Web has no supported void-media comment target. No inert Comment item is added.
- No AI actions (2026-12-07). The block offers no Ask AI, Summarize video,
  Transcript or Translate transcript, and requests neither a transcription nor the
  AI writer. What the services need to provide before the actions return is in
  `video-block-ai-backend.md`.

## Commands

```sh
pnpm exec jest src/components/editor/components/blocks/video/__tests__ \
  src/application/slate-yjs/__tests__ \
  src/application/row-document/__tests__/first-body-files.test.ts \
  src/components/editor/components/blocks/pdf/__tests__/pdfClipboard.test.ts \
  src/components/editor/plugins/__tests__ \
  src/utils/__tests__/video-url.test.ts src/utils/__tests__/download.test.ts \
  src/components/_shared/file-dropzone/__tests__/FileDropzone.test.tsx \
  src/application/services/js-services/http/__tests__/video-page-compatibility.test.ts \
  src/application/services/js-services/http/__tests__/page-api.test.ts \
  src/application/services/js-services/http/__tests__/atomic-row-creation-api.test.ts \
  --runInBand --no-coverage
pnpm exec playwright test -c playwright.video.config.ts --workers=2
pnpm exec tsc --noEmit -p playwright/tsconfig.integrations.json
pnpm lint
```

The common `playwright/fixtures/video/cross-platform-blocks.json` contains the exact
block-data strings verified against Web's real Slate/Yjs writer. Its six cases cover
uploaded landscape, portrait, small portrait, right-aligned resized, full-width,
  and a Flutter replacement retaining a stale Web source type. The browser tests
render them in both themes and verify sizing, alignment, menus and reload.

Run the same data through Flutter's production `BlockPB.toNode`, real video widget
and `Node.toBlock` writer, from `AppFlowy-Premium/frontend/appflowy_flutter`:

```sh
flutter test --no-pub "$WEB_VIDEO_WORKTREE/playwright/fixtures/video/flutter_compatibility_test.dart" \
  --dart-define=VIDEO_FIXTURES="$WEB_VIDEO_WORKTREE/playwright/fixtures/video/cross-platform-blocks.json"
```

Set `WEB_VIDEO_WORKTREE` to this Web worktree's absolute path. The widget uses an
inactive tab to exercise its actual reader and layout without native decoder or
network initialization. This is cross-platform saved-data coverage, not a live
Cloud sync or native playback test. Converting fixture dimensions back to integer
literals reproduces the Flutter type error and fails the test.

The Playwright configuration launches Chrome for Testing in an isolated temporary
profile and tests both themes through the real AppTheme provider. It never connects
to an everyday Chrome profile or requires a live Cloud account.

## Verified locally (2026-12-05)

- React review follow-up: error/timeout cleanup now releases the removed native
  video element; source/account changes cancel block-owned Download/Open transfers;
  AI falls back to transcript segments when top-level text is whitespace. Coverage
  includes delayed responses after replacement/removal, both download menu entry
  points, Retry playback, and real-composer evidence assertions. These are Web
  lifecycle regressions, in addition to the Flutter behavior mapping above.
- Review validation: **122 focused unit tests across 10 suites** and **56 focused
  Playwright cases across both themes** passed. The source-only cancellation case
  was subsequently isolated from account switching and its six-test hook suite
  passed again. Full `pnpm lint` (including the application TypeScript check), the
  integration-test TypeScript check and `git diff --check HEAD` also passed.
- Video browser suite: **134 passed**, 67 scenarios in each theme, including actual
  decoded video frames, fullscreen playback continuity and cross-platform saved data.
- Focused unit/regression suite: **300 tests passed across 31 suites**, including
  shared Slate/Yjs history, page creation, row first-body requests and all video cases.
- Shared browser regressions: **20 passed** (10 image clipboard cases, 4 image AI
  cases and 6 PDF AI cases, covering both themes).
- Full `pnpm lint` (including the application TypeScript check), integration-test
  TypeScript check and `git diff --check HEAD` passed.
- Inspected the upload picker and populated action menu in both themes against
  the MCP references. The compact player's controls also remain separately
  clickable at its minimum width.
- Alignment-icon follow-up: the toolbar now uses the saved Left/Center/Right
  icon, matching Flutter's `align.svg` behavior. The expanded alignment/resize
  browser test passes in both themes, including all three glyphs, menu selection
  and reload; focused component lint and both TypeScript checks also passed.
- Cross-platform follow-up: **12 Flutter widget tests passed**, using the actual
  production block reader and video widget in both themes. The old integer-number
  fixture fails with the reproduced double-cast error. Native decoding and live
  Cloud synchronization are outside that widget test.

The local preview is `http://localhost:3005/video-preview.html`, and the app is
`http://localhost:3005/app`. Its real
Slate/Yjs editor uses isolated fixture data and mocked Cloud services. The served
source was verified against this worktree; runtime configuration still points to
`beta.appflowy.cloud`. Port 3010 was rejected by beta's CORS policy; port 3005's
preflight is allowed, and isolated Chrome for Testing can read beta auth settings
and server info (both HTTP 200). One password sign-in reached beta and returned
`invalid_credentials`; no retry was made. A completed sign-in, live upload,
transcription and provider permissions remain unverified. The browser suite mocks
those boundaries and does not certify deployed backend behavior or native-only
Flutter cases.

## Released without AI (2026-12-07)

- The Video block's AI actions are removed: the Ask AI toolbar button, the Ask AI row of both menus with Summarize video, Transcript and Translate transcript (and its language list), and the video assistant. The block requests neither a transcription nor the AI writer.
- Not changed: playback, upload and link pickers, captions, alignment and resizing, Turn into Page, Download and Open in browser, mentions and paste, and the AI meeting block's own transcription. The menu keeps two submenus, Turn into and Align, with the same hover, keyboard and pointer-exit behavior.
- `MediaAssistant` is the file it was before the Audio and Video blocks. PDF, Image, Google Drive and Bookmark use it as before.
- The removed integration is in PR #758 at `eaa55a886`. The verification notes above that mention AI describe that earlier block.
- Verification (local, services mocked at their HTTP boundaries; nothing ran against a live server):
  - Video browser suite: 134 passed, 67 cases in each theme. Before the removal the same branch passed 152, 76 in each theme; the 11 AI scenarios gave way to 2 no-AI cases, and the two submenu cases now use Turn into and Align.
  - The new no-AI case failed 4 of 4 on the block of PR #758: on the Ask AI toolbar button for a populated block and on the menu's rows for an empty one.
  - Audio browser suite: 78 passed. Ask AI and summary cases of Bookmark (8), PDF (6), Image (4) and Google Drive (4) passed, one Bookmark case only on a rerun after a cold-start timeout. Image paste and clipboard cases: 22 passed.
  - 4,317 unit tests in 263 suites passed (editor, integrations, Slate/Yjs, row documents, page and row requests, errors, writer requests, file drop zone and utilities). `pnpm lint` and the Playwright TypeScript project passed.
  - Not rerun on this branch: the full Bookmark, PDF, Image and Google Drive browser suites, the BDD groups and the Flutter widget tests.
