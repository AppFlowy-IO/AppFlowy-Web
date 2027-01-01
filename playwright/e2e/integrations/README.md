# Browser integration tests

## Code blocks and Mermaid

Run `pnpm test:e2e:code-block` for the light and dark editor suites. CI allows
25 minutes for Chromium/system dependency setup, both theme projects, and
uploading `code-block-browser-results` screenshots and traces.

## PDF Embed

```sh
pnpm test:e2e:pdf
# Exercise the same two-worker scheduling used by CI:
pnpm test:e2e:pdf --workers=2
```

The PDF suite runs the production editor and PDF.js worker in isolated browser
contexts, with a separate Vite server per worker. On macOS the PDF config requires
the dedicated Chrome for Testing executable; it never attaches to an existing
browser or personal profile. No Cloud account is required.

Both light and dark projects cover upload and replacement, drag-and-drop ordering,
captions, resizing, selection, menus and hover colors, filename mentions,
fullscreen/browser previews, password challenges, AI actions, permission changes,
upload limits, and persistence. CORS fallback tests verify request counts, retained
original URLs, password retries without refetching, and invalid-file handling.
Replacing an in-flight source verifies cancellation before accepting the new PDF.

PDF files, uploads, and AI responses are controlled fixtures. These tests exercise
the real browser UI and parsing, but do not validate Cloud storage or a live public
host. Server-side proxy policy and streaming have separate unit tests under
`api/_lib/__tests__`.

CI runs the two theme projects concurrently and retains screenshots and failure
traces in `pdf-browser-results`. Its job timeout includes browser installation
and artifact upload as well as test execution.

## Drive and Calendar

Run from the web repository; no running Cloud, Google credentials, or shared test account is required:

```sh
pnpm exec playwright install chromium firefox webkit
pnpm test:e2e:integrations --workers=1
```

For a visible connection flow:

```sh
pnpm test:e2e:integrations --project=chromium --headed --grep 'google-drive: consent'
```

`connections.spec.ts` runs the production Connections panel, hooks, HTTP client and OAuth helper in Chromium, Firefox and WebKit. Each test gets an isolated browser context and network fixture. It clicks Connect, navigates a real popup through a simulated consent page, and executes Cloud's callback HTML on a different origin. The fixture rejects unexpected API requests and external traffic. CSP bypass is disabled. As in the web repository's server configuration, the fixture does not add a Cross-Origin-Opener-Policy (COOP) header.

Covered cases:

- Drive and Calendar authorization, one confirmation, account lookup and reload.
- Denial, popup close, Cancel, panel unmount, timeout and subsequent retry.
- Popup-blocked guidance and connection-start network failure.
- Actual cross-origin messages with incorrect origin, source window or state; duplicate callbacks.
- Failed account loading and confirmation, with recovery.
- Provider availability changes after Refresh.
- Multiple accounts, disconnect confirmation/cancellation, failure preservation and targeted removal.

The popup-blocked case overrides `window.open` to return `null`; it checks the UI response rather than a particular browser's popup-blocker policy. Timeout uses Playwright's clock. Other popup cases use real windows and `postMessage`, without synthetic `MessageEvent` objects or arbitrary sleeps.

### AI Meeting coverage

Run [the server-backed meeting scenarios](../../bdd/meeting-cloud.md) with a disposable local Cloud stack to check recording ownership, calendar filing, template IDs, Gateway forwarding, and compatibility with older servers.

Run the eleven Gherkin scenarios locally with `pnpm test:e2e:bdd --project=chromium --workers=1 --grep @ai-meeting`.
The [feature](../../bdd/features/editor/ai-meeting.feature) uses a local Vite server, generated audio, real browser storage and mocked service responses.
It covers one-click microphone recording, feed previews, access changes, an incoming Desktop recording, temporary server failures, background transcription, two-tab recovery, speaker preferences and switching languages during a Calendar launch.
The Desktop scenarios exercise a remote Yjs change, a recording in another note and a simultaneous Calendar launch that reopens a database row. The browser uses simulated Cloud responses for Desktop activity.

On servers with meetings and AI enabled, Web can show Calendar reminders and offer live transcription. In a signed-in desktop browser, **Open in AppFlowy** opens the current page or database row in the desktop app. **Transcription options → Start in browser** requests the microphone. Mobile browsers and notes without a Desktop link keep the direct **Start transcribing** action. **More actions** offers optional meeting tab audio. Calendar navigation alone never requests capture. The integration tests use generated audio, simulated Calendar events and local responses for the speech and summary services. The editor suite separately opens the full application against Cloud.

| Area | Test cases |
| --- | --- |
| Connected calendar in the Web app | `editor/ai-meeting/ai-meeting-calendar.spec.ts` supplies a connected calendar and server meeting support, then checks for calendar reads, reminders, browser capture and streaming requests before and after reload. It creates a first notes page against Cloud, checks the parent space’s privacy and reopens the attendee notes. |
| Calendar reminder lifecycle | `connected-features.spec.ts` dismisses an event, reloads, starts its rescheduled occurrence, opens Meet, creates private notes and saves the final speech turn. A cancellation after the reminder closes the notification and the reserved Meet window. `google-calendar.test.ts` covers declined invitations, account and workspace changes, polling, rescheduling and duplicate events. |
| Live audio | `meeting-audio-capture.spec.ts` measures microphone and shared-tab tones in outgoing 100 ms PCM16 frames, including a stereo microphone whose channels cancel when averaged. It verifies retry after permission denial, switching a silent microphone without opening a second stream, and track cleanup on Stop. Silent recordings are cleared. Audible recordings with no recognized words retain a local WAV for recovery. `meeting-transcription.test.ts`, `meeting-audio-worklet.test.ts` and `AIMeetingRecording.test.tsx` cover missing audio, sample rates, permissions, quotas, streaming errors and cleanup. |
| Recording continuity | `meeting-audio-capture.spec.ts` checks that both tracks stay live across navigation and that the arrow returns to the same note. The inline and floating controls share a single Stop button with a live waveform. It verifies the summary on return. Another case skips normal shutdown, reloads the saved document, downloads the WAV and recovers the last unfinished turn. `meeting-recovery.test.ts` covers account isolation, tab ownership and sign-out. `meeting-recorder.test.ts` checks lost access, deletion, competing edits and sync cleanup. |
| Meeting notes and preferences | `meeting-audio-capture.spec.ts` enters `/meeting`, types notes, records a timed speaker turn and checks that the summary uses both sources. `meeting-settings.spec.ts` saves a database destination, a transcript language and speaker preferences in both themes. `meeting-filing.test.ts` verifies workspace policy, recurrence and distinct meeting IDs in new database rows. |
| Filing rules | `meeting-settings.spec.ts` creates, changes and removes a recurring Google Calendar rule, checks explicit saves and verifies the workspace owner's required destination takes precedence. |
| Narrow editor | `ai-meeting-notes-first.spec.ts` checks keyboard section selection in a 330px column, the persisted Desktop tab index and expansion back to full tabs. |
| Starting and importing AI Transcripts | `meeting-availability.spec.ts` exercises the slash command, server settings and a queued live-recording action. `ai-meeting-imports.spec.ts` uses a file chooser, a direct media URL and a YouTube caption track and reopens the saved text. The audio-file, URL dialog and import-hook unit suites cover validation, progress, cancellation, retries, quota and job resumption. |
| Reading, editing and presenting | `ai-meeting-notes-first.spec.ts` checks Desktop-authored data, speaker corrections and read-only behavior. The `editor/ai-meeting` suite covers titles, tabs, read-only access, copy, summary templates, retrying generation, reopening the saved summary and following a citation to its transcript paragraph. The AI Meeting block unit suites cover speaker inference, languages, quota, duplicate and undo. `presentation/meeting-lists.spec.ts` covers presenting saved summaries. |

GitHub Actions runs the calendar and import fixtures in Chromium in the standalone **Connections (Chromium, Firefox, WebKit)** job. The **editor** job runs the Cloud-backed AI Meeting cases. To run the latter against a local Web and Cloud environment, use `pnpm exec playwright test playwright/e2e/editor/ai-meeting`.

Cloud requests may include query parameters. Match endpoint paths
with `new URL(request.url()).pathname`, and inspect meaningful query values through `searchParams`
instead of depending on parameter order. Route globs ending at an endpoint need an optional query
suffix, for example `**/api/integrations/connect/google-drive{,?**}`. Keep method, body, request-count,
and origin assertions intact.

## Editor caret

`editor-caret.spec.ts` runs the document editor from the code-block fixture in Chromium, Firefox and WebKit, in the same job. It covers caret placement, which differs by browser:

- Text typed after pressing ArrowDown on an empty line, or after clicking below it, is saved in the document.
- The AI writer preview is shown over an empty line but cannot take the caret, and Keep saves its answer.

Firefox moves the caret from an empty line into any editable element that isn't part of the document inside that line's block. Slate cannot map input there, so the browser inserts typed text natively: it appears over the placeholder and is never saved. Chromium and WebKit keep the caret in the line, so only the Firefox project shows this failure.

```sh
pnpm test:e2e:integrations playwright/e2e/integrations/editor-caret.spec.ts --project=firefox
```

## Callback fixture provenance

`playwright/support/fixtures/oauth_callback.html` is an unmodified copy of:

- Repository: AppFlowy Cloud Premium (`AppFlowy-Cloud-Preminum` locally).
- Path: `libs/appflowy-cloud-integrations/assets/oauth_callback.html`.
- Last source change: `419aee513490674352966c8c1698394a8ed4fafd`.
- SHA-256: `09b119194dda1c56cc774eb5d4cb8b8fd6d3f52e50ece8e487c7d7d262563645`.

Keep the copy and provenance updated when Cloud's callback protocol changes. To check a new Cloud callback before updating the pinned copy:

```sh
APPFLOWY_OAUTH_CALLBACK_HTML=/absolute/path/to/cloud/libs/appflowy-cloud-integrations/assets/oauth_callback.html \
  pnpm test:e2e:integrations --workers=1
```

## What still needs a deployed-stack test

Cloud API responses and persistence are simulated here. These tests do not validate Cloud's authorization-code exchange, database authorization, refresh-token rotation/revocation, multi-replica coordination, or Google scopes and consent configuration. Run those through Cloud's service-backed tests and a separate Google test project/account smoke test. The local Vite app also does not reproduce deployed HTTPS, CORS and proxy/security headers; check the deployed popup flow when those settings change.

During development, adding `COOP: same-origin-allow-popups` to the fixture severed `window.opener` in Firefox when the initial `about:blank` popup finished loading before navigation to the provider. The same flow worked without that extra header. Do not assume a COOP configuration is compatible with this asynchronous popup flow without testing the deployed headers.

This is the browser regression layer of the [Playwright API-mocking approach](https://playwright.dev/docs/mock), not a claim of live Google end-to-end coverage.

## Native Verification query parity

Run the isolated Verification browser scenarios with:

```sh
pnpm exec playwright test -c playwright.integrations.config.ts --project=chromium playwright/e2e/integrations/verification.spec.ts
```

These scenarios mount the production database condition menus, native Yjs fields/filter trees/sort lists, row selector, Verification store, and HTTP client. Only Cloud responses and the surrounding app/auth context are fixtures. Every test owns a fresh browser context and a localhost Vite origin; native document state is retained in that context's session storage for reload checks. No installed app settings, real Cloud account, or shared test storage is used. The fixture blocks external network requests and reports unexpected API requests. The test server does not watch files, so concurrent source edits cannot reload an active scenario.

Coverage includes known versus unknown status, negative/empty predicates, Number AND/OR with repeated Verification leaves, reload persistence, ordinary/Verification sort priority and keyboard reorder, and expiration-driven membership changes. Verification values are read from the Cloud snapshot bridge; no raw cell text or second filtering/sorting pass supplies them. Backend authorization and Cloud persistence remain covered by service tests rather than this controlled browser fixture.
