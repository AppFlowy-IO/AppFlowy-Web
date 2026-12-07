# Video block Ask AI — backend handoff

> **Status, 2026-12-07.** The Video block is released without these actions: Web's Video block does not call transcription or the AI writer. "What Web currently does" below describes the integration as it was before its removal; its code is in PR #758 at `eaa55a886`. This document stays as the record of what the services need to provide before the actions return.

Updated 2026-12-05. This describes the current Web integration and the backend
work needed for complete video assistance. Proposed contracts below are requirements,
not claims that endpoints or provider integrations have been deployed.

## User-facing actions

| Action | Required result |
| --- | --- |
| Transcript | Actual spoken content, with paragraph/speaker boundaries and timestamps. Do not generate a substitute transcript. |
| Summarize video | A summary supported by the available video evidence. In the current implementation that evidence is speech only. |
| Translate transcript | Translate actual transcript content into the selected language; retain source segments and timestamps. |
| Ask AI | Answer the user's question using authorized evidence from the selected video; support follow-up questions and the selected model. Explain missing evidence instead of guessing. |

The menus and composer must work for both uploaded videos and supported external
sources. Playback support and AI support are separate capabilities.

## What Web currently does

`src/components/editor/components/blocks/video/VideoAssistant.tsx` uses
`AudioFileTranscription` and then the shared `MediaAssistant`/`WriterRequest`.

1. For an AppFlowy-protected file, fetch the authorized bytes, wrap them as a
   `File`, and use the existing prerecorded transcription upload flow. This
   currently downloads and reuploads the video; a backend file-reference path
   would avoid that transfer.
2. For a direct HTTP(S) media URL, pass the URL to the transcription service.
   The browser does not fetch that public media for transcription. File extensions
   accepted by playback are broader than those accepted by transcription; an AVI
   or H.264 link can therefore fail AI validation even when a player accepts it.
3. Check workspace usage, submit/poll the job, and read transcript/paragraphs.
   Empty speech results are rejected. Paragraph/word segments are valid evidence
   even if the top-level transcript text is missing or blank.
4. Transcript displays the returned text without an LLM call. Summary, translation,
   and questions send transcript text to the existing completion stream. Follow-up
   history retains that evidence. “Insert below” is a separate user action.

The transcription routes are defined in
`src/application/services/js-services/http/meeting-api.ts`; generation uses the shared
writer in `src/components/chat/request/writer-request.ts`:

| Operation | Existing request |
| --- | --- |
| Usage | `GET /api/workspace/{workspace_id}/usage-and-limit` |
| Upload preparation | `POST /api/file_storage/{workspace_id}/create_presigned_url`, then a signed storage PUT |
| Transcribe | `POST /api/meeting/{workspace_id}/v2/transcribe-audio` with `audio_url`, speaker/language options and `x-transcription-duration` |
| Poll | `GET /api/meeting/{workspace_id}/v2/get-transcript/{id}` |
| Paragraphs | `GET /api/meeting/{workspace_id}/v2/get-paragraphs/{id}` |
| Explicit cancellation/deletion | `DELETE /api/meeting/{workspace_id}/v2/delete-transcript/{id}` |
| Generate answer | `POST /api/ai/{workspace_id}/v2/complete/stream` |

The frontend transcription allowlist includes MP4, MOV and WebM. This is not a
verification that every codec/container is accepted by the deployed service.
Direct URL jobs send duration `0`; the backend must determine their actual duration.

The writer currently uses `AskAIAnything`, the selected `ai-model`, completion
history and the composer's web-search choice (initially enabled). With empty
`ragIds`, `WriterRequest` falls back to the containing document ID. This is not a
dedicated, video-only grounding contract: the backend must distinguish video
evidence, document context and optional web sources in the answer/citations.

## Backend support required

### Source resolution and capabilities

- Accept an authorized AppFlowy file reference or external URL, together with
  workspace, document, block and immutable source identity/version. Resolve private
  files on the server; never place bearer tokens, provider credentials or signed
  download URLs in collaborative document data.
- Report per-source capabilities: speech transcription, summary/question answering,
  translation and visual analysis. Include a typed reason when unavailable.
- Add explicit provider handling for YouTube, Twitch, Vimeo and other providers
  the product chooses to support. Use permitted captions/media access, honor private,
  deleted, expired, region-restricted and live-stream states, and return unsupported
  status where access is unavailable. Do not pass a provider webpage to a media decoder.
- Keep URL resolution bounded: HTTP(S) only, validate redirects and resolved hosts,
  prevent access to private/internal services, and enforce download size/time limits.
  Forward credentials only to the service for which they were issued.

Current Web rejects provider-page AI submissions with an explanatory error. An
embedded Twitch player working on Web does **not** establish transcription support
or Flutter playback. The reported Twitch watch URL `https://www.twitch.tv/videos/2927782053`
is an HTML page. Flutter's native decoder currently lacks that provider resolver;
its bookmark display fallback is a client task, separate from backend AI support.

### Evidence and generation

- Return source identity, transcript ID/version, detected language, actual duration,
  and segments with stable IDs, text, start/end timestamps and optional speaker IDs.
  Specify timestamp units; the existing meeting response uses milliseconds and the
  frontend transcript adapter converts them to seconds.
- Treat absent/blank top-level text with populated segments as valid. A completed
  job with no speech needs a typed `noTranscript` outcome, not a successful empty
  answer that falls through to an ungrounded completion.
- If visual understanding is supported, return timestamped visual evidence separately
  from speech, including frame/scene references. Clearly distinguish “what is said”
  from “what is shown.” Never infer video content from its filename, URL or thumbnail.
- Ground answers in the selected source version. Return stable segment/time citations;
  repeated references to one segment reuse an identity. Preserve these references
  in follow-up questions and translations. Identify optional document/web evidence
  separately so it is not represented as a statement from the video.

### Job lifecycle, permissions and usage

- Scope submission, polling, results and cancellation to the authenticated account
  and workspace; recheck access when reading results. A source replacement/deletion,
  access revocation or account change must invalidate use of the earlier result.
- Provide idempotent submission/reuse keyed by authorized source version and relevant
  language/model options. Retrying or reopening the same work must not charge twice.
  Cache keys must also retain access boundaries; never share private results merely
  because two URLs or filenames match.
- Return recoverable job IDs, states/progress, retryability and bounded polling hints.
  Distinguish stopping client polling from cancelling backend work. Currently closing
  the video composer calls `suspend()` (local abort), not `cancel()`; its transcript/job
  is held only in the mounted session and is not persisted for reopening. A fresh
  composer can submit again. Backend idempotency and a recoverable client contract
  are needed before claiming durable reuse or cancellation/billing guarantees.
- Keep workspace permissions, byte/duration limits, transcription allowance and AI
  completion allowance authoritative. The frontend usage check is advisory. Do not
  trust `x-transcription-duration`, and do not double-bill prerecorded jobs through
  the live-meeting `update-used-transcribe-duration` endpoint.
- Return localized error identities plus safe parameters and retryability for invalid
  URLs, unsupported providers/codecs, unavailable/private media, no speech, quota,
  timeouts and service failures. Use the shared error catalog; do not expose upstream
  HTML, credentials or internal diagnostics as user-facing text.

## Backend acceptance cases

1. Uploaded MP4/MOV/WebM with speech: transcribe, summarize, translate and ask a
   follow-up; results cite the actual source and no repeated upload/job is billed.
2. Direct URL with redirects, an expired signed URL and a protected AppFlowy file:
   correct authorized resolution and actionable failures; no credential forwarding.
3. Provider URL: supported public source succeeds; unsupported/private/deleted/live
   cases return distinct typed outcomes. Run a provider matrix, not one YouTube test.
4. Silent video, unsupported codec, missing top-level text with valid segments and a
   wholly empty result: preserve valid segment evidence and never invent speech.
5. Replacement, deletion, permission revocation and account/workspace switching
   during upload, polling or streaming: no old result can be used for the new source.
6. Retry, composer close/reopen and concurrent duplicate requests: stable job/result
   identity, documented cancellation behavior and exactly-once accounting.
7. Free/Pro/AI allowances, exhausted quotas and unavailable usage: server-side policy
   remains enforced; missing usage data must not grant unlimited access.
8. A visual-only question when only speech is supported: explain the limitation.
   With visual analysis enabled, cite real timestamped frames separately from speech.

## Verification boundary

Web browser tests use the real editor/composer with mocked transcription and writer
responses to verify evidence flow, quotas and stale-result handling. They do not prove
deployed transcription availability, hosted-provider access, server authorization,
billing correctness or visual understanding. No backend endpoint is implemented by
this handoff document.
