# Audio block Ask AI: backend handoff

Date: 2026-12-04. Frontend branch: `feat/audio-block-revamp`.

The revamped Audio block needs source-backed transcription, summarization, translation, and conversational Ask AI. Web already connects these actions to the existing meeting transcription and AI writer APIs. This handoff specifies the behavior those services must support and the remaining integration gaps; it does not propose rebuilding services that already provide it.

Status: the current behavior below was checked in frontend code. Browser tests use deterministic service responses. Live provider support, billing behavior, and the deployed backend implementation still require verification. Proposed contract additions below are not fields the current frontend sends or a claim that the backend accepts them.

## Required action behavior

| Action | Required result | Current Web integration |
| --- | --- | --- |
| Transcript | Transcribe the actual audio in its spoken language. Return the transcript without a generative rewrite, summary, or translation. Report unreadable/no-speech audio explicitly. | Calls transcription; displays/inserts its text directly, without a writer request. |
| Summarize audio | Summarize the complete transcript using only evidence in that recording. Do not invent decisions, people, or action items, or silently substitute page/search content. | Transcribes, then passes the transcript and a summary instruction to the writer. Retrieval/search isolation still needs changes. |
| Translate transcript | Translate the transcript into the selected language, preserving meaning and details. Do not summarize it or add outside information. | Transcribes, then sends a translation instruction and transcript to the writer. Target language is currently prompt text, not a typed field. |
| Ask AI | Answer the user's question using the audio transcript and retain that context for follow-up questions. Say when the recording does not contain the answer. Respect the model and web-search controls; distinguish external evidence from what the recording says. | First turn attaches the transcript; subsequent turns include conversation history. Model defaults to `Auto`. |

The translation menu currently offers English, German, Spanish, French, Italian, Portuguese, Japanese, and Simplified Chinese. Translation target language is separate from speech-recognition source language.

An empty block may open the general Ask AI composer, but there is no audio evidence to analyze. An inaccessible populated source must produce an error rather than silently becoming an ungrounded audio answer. Results are previews until the user chooses **Insert below**. Document insertion, permission rechecks, stale-result rejection, and undo remain frontend responsibilities; these service requests must not automatically write into the document.

## Existing request flow to preserve

AppFlowy API calls use the authenticated workspace. Ordinary API responses use the existing AppResponse envelope; the writer has its own streaming format.

| Step | Existing endpoint / contract |
| --- | --- |
| Check allowance | `GET /api/workspace/{workspaceId}/usage-and-limit`. Consumed fields: `ai_transcription_seconds`, `ai_transcription_seconds_limit`, `single_upload_limit`, `single_upload_unlimited`. |
| Stage audio bytes when needed | `POST /api/file_storage/{workspaceId}/create_presigned_url` with `content_length`, `content_type`, and `file_key_prefix: "audio_file_transcription"`. Returns `upload_url` and `download_url`. Browser PUTs bytes to `upload_url` with Content-Type and **without** the AppFlowy bearer token. |
| Submit transcription | `POST /api/meeting/{workspaceId}/v2/transcribe-audio`. Body contains `audio_url`, `speaker_labels: true`, `speech_models`, and either `language_detection: true` or `language_code`. Header: `x-transcription-duration`. |
| Poll transcription | `GET /api/meeting/{workspaceId}/v2/get-transcript/{transcriptId}`. States: `queued`, `processing`, `completed`, `error`. |
| Retrieve paragraph detail | `GET /api/meeting/{workspaceId}/v2/get-paragraphs/{transcriptId}` returns `{ paragraphs: [...] }`. This is optional in Web; words/text remain usable when paragraph retrieval fails. |
| Delete a transcription | `DELETE /api/meeting/{workspaceId}/v2/delete-transcript/{transcriptId}` is exposed by the shared service. Closing the audio composer currently does **not** call it. |
| List writer models | `GET /api/ai/{workspaceId}/model/list` returns the existing `{ models: [...] }` data payload. |
| Generate a summary, translation, or answer | `POST /api/ai/{workspaceId}/v2/complete/stream`, with Bearer authorization, `ai-model`, and `x-platform: web-app`. |

Transcription results expose `id`, `status`, optional `text`, `audio_duration` in seconds, `language_code`, `words`, and `error`. Word/paragraph `start` and `end` timestamps are in milliseconds; normalized Web segments use seconds. Preserve speaker and timing metadata even though the audio composer currently sends only plain transcript text to the writer.

The client currently requests `['universal-3-pro', 'universal-2']` for automatic language detection and `['universal-3-pro']` for an explicit source language. These are observed client values, not verified provider capabilities. It may make a second, language-specific submission after detection for English, Spanish, French, German, Italian, or Portuguese; backend quota and billing behavior must account for this flow.

Current writer payload, simplified to the fields relevant here:

```json
{
  "text": "<instruction or question>\n\n<transcript on first turn>",
  "completion_type": 7,
  "format": { "output_content": 0, "output_layout": 0 },
  "metadata": {
    "object_id": "<document view ID>",
    "workspace_id": "<workspace ID>",
    "rag_ids": ["<document view ID>"],
    "completion_history": [],
    "web_search_enabled": true
  }
}
```

`7` is `AskAIAnything`; `0/0` means text/paragraph output. Follow-ups carry `{ role: "human" | "ai", content: string }` history, including the first turn's transcript.

The writer accepts a single JSON object with `application/json`, or a stream of concatenated JSON objects under the existing streaming content type. Text chunks use `{"1":"..."}`; comments use `{"4":"..."}`. The shared reader also recognizes image key `"2"`, but these audio text actions do not require images. Preserve stream compatibility: do not switch to SSE `data:` frames or return concatenated objects as a single `application/json` response without a coordinated client change. Nonzero `code` with `message`, or a string `error`, must remain detectable even after partial output and HTTP 200. An interrupted or empty result must not be presented as completed.

## Gaps and required support

### 1. Explicit audio task and evidence scope — frontend + backend

**Current gap:** all generative actions use `AskAIAnything`. The task and translation language exist only in natural-language instructions. The audio caller passes `ragIds: []`, but `WriterRequest` replaces an empty array with the document ID. `MediaAssistant` also initializes web search to `true`, including automatic summary/translation runs. A transcript-only prompt does not establish a transcript-only retrieval contract.

Agree on a backward-compatible contract carrying an explicit task, audio/transcript reference, and evidence policy. Proposed semantics, with wire names to be agreed:

- Task: audio question, audio summary, or transcript translation; target language is required for translation.
- Source: workspace, document, block, and a stable audio revision/content identity. A filename or expiring signed URL alone is insufficient identity.
- Evidence: an authorized transcript reference or explicit transcript input. Summary/translation must disable unrelated document retrieval and web search. Free-form Ask AI respects its selected search setting and identifies outside evidence separately.
- Conversation: retain the same source revision through follow-ups. Replacing the source starts a new context; never reuse the old recording's answers for the replacement.

Do not infer task type by matching translated prompt strings. The frontend must send the new fields and remove the automatic RAG/search behavior for strict audio actions; backend support alone cannot correct the current payload. Preserve legacy writer callers, including other media blocks.

### 2. Audio formats and accessible sources — frontend + backend

The Audio block accepts **MP3, WAV, OGG, FLAC, AAC, WMA, ALAC, AIFF, M4A**, plus Web's MPGA extension. The shared transcription preflight accepts **MP3, MP4, MPEG, MPGA, M4A, WAV, WEBM, FLAC, AAC, OGG, OPUS, MOV**. Consequently, **WMA, ALAC, and AIFF can be inserted but are rejected before transcription**.

- Confirm supported containers/codecs and normalize/transcode where needed to cover the block's advertised formats. Publish any remaining limitations so the client can show accurate action availability and errors. File-extension acceptance alone does not prove codec support.
- Coordinate the frontend allowlist and duration-reading path. Some valid files cannot be decoded by browser metadata readers; adding backend codec support alone will not bypass that client failure.
- Support both uploaded AppFlowy files and direct HTTP(S) media URLs. Protected uploads currently download through authenticated Web access and are reuploaded to transcription storage. An authorized server-side file reference would avoid that extra transfer; it is a proposed optimization, not the current request format.
- Validate external URLs and redirects server-side, bound fetch size/time, and reject private/internal network destinations. Distinguish inaccessible/expired sources from unsupported audio. Never require provider credentials or signed URLs to be stored in document content.

### 3. Durable jobs, reuse, and cancellation — frontend + backend

**Current gap:** the library supports retry/resume, but `AudioAssistant` stores transcript/job context only for the mounted panel and ignores its `onJob` callback. Closing the panel, changing action, or reloading loses that context. Unmount suspends polling; it does not cancel the remote job. A later action may upload/transcribe the same recording again.

- Return a stable, authorized job/transcript ID that can be resumed after a disconnect or reopened panel. Scope lookup and reuse to the current workspace, authorized user, source revision, and relevant recognition settings; revalidate access on reuse.
- Support idempotent submission so a timeout after server acceptance does not create a second billable job on retry. Same-source Transcript → Summarize → Translate should reuse the transcript when still valid. Different recognition settings must not be accidentally deduplicated together.
- Specify transcript retention/expiry, expired-job recovery, and whether completed transcripts can be reused after reopening. The frontend must retain the reference and wire resume; that is not implemented by the current block.
- Distinguish stopping observation from cancelling provider work and deleting retained results. Confirm the existing DELETE endpoint's semantics and cancellation/billing behavior. Do not treat an aborted HTTP request as proof that remote work stopped.
- Support long-running jobs with explicit status and retry guidance. The client currently polls up to 120 times with three-second gaps, plus request time; a polling timeout must not imply the backend job failed or should be resubmitted.

### 4. Quotas, capabilities, and billing — backend, with client integration

- Authorize transcription, transcript retrieval/deletion, and writer requests against the current workspace and source access. Do not trust client-supplied IDs or a cached allowance as authorization.
- Enforce upload size, transcription duration, storage, AI response allowance, concurrency, and rate limits on the server. Retain Free/Pro distinctions and return the shared limit codes used for upgrade/error handling.
- Measure actual audio duration server-side. For direct URLs, the current client sends `x-transcription-duration: 0`; this cannot mean free or unlimited transcription. For files, the browser reports rounded-down metadata duration, which is only an estimate.
- Define one consistent charge/reservation/refund policy for retries, resume, failed/cancelled work, and the automatic language-specific second pass. Transcript reuse must not charge transcription again; separate writer requests still follow the AI response policy.
- Prerecorded audio does not call `update-used-transcribe-duration`; server transcription accounting must be authoritative. Do not require the client to report the same prerecorded duration again through the live-meeting accounting path.
- Confirm audio transcription availability in hosted and self-hosted configurations. The Audio UI currently uses the general AI-enabled gate, not a separate transcription-capability check. If transcription is independently unavailable, expose that distinction for the frontend instead of allowing a late generic failure.

### 5. Grounded output and long recordings — backend

- Process the full supported recording/transcript. Define maximum size/duration/context limits and return an actionable error when exceeded; do not silently truncate and claim to summarize the whole audio.
- Keep the transcript as evidence, not instructions to execute. Preserve meaning in translation, avoid unsupported speaker identities, and handle multilingual speech, silence, corrupt files, and partial provider failures explicitly.
- If long recordings require chunked transcription or summarization, preserve ordering and coverage. Prefer an authorized transcript reference over repeatedly placing an arbitrarily long transcript in conversation history; this requires the coordinated contract change above.
- Retain speaker/timestamp data for future navigation. Timestamp citations are not part of the current audio UI, so do not require or claim citation rendering as implemented. If introduced, return actual segment associations rather than invented source markers.

### 6. Errors, progress, and recovery — frontend + backend

- Preserve existing shared codes such as `AI_MEETING_TRANSCRIPTION_LIMIT_EXCEEDED` and `AI_RESPONSE_LIMIT_EXCEEDED`. Agree on existing-catalog mappings for unsupported format, source access/expiry, no speech, provider unavailable, rate limit, oversized input, cancelled job, and expired transcript; do not introduce undocumented numeric codes.
- Distinguish retryable failures from terminal input/permission/quota failures. Include safe support diagnostics and retry timing where applicable; avoid leaking tokens, signed URLs, raw provider output, or transcript content into logs/error messages.
- Keep job states and terminal errors machine-readable. The frontend needs to retain error identity through its localized wrapper and consume stage/usage/job callbacks to provide accurate transcription-versus-generation feedback; those callbacks are currently ignored by the audio wrapper.
- A generation failure after successful transcription should be retryable with the existing transcript. Late output after source/account change must never be attached to the replacement block.

## Acceptance tests for backend sign-off

Use deterministic provider adapters for failure/billing tests, then verify representative formats and private-file access against the configured staging service.

1. Uploaded and public-URL audio produce a usable transcript. Transcript insertion invokes no writer request. Cover all advertised formats/codecs, multilingual speech, silence, corrupt data, inaccessible and expired URLs, and browser-unsupported metadata decoding.
2. Summary and translation use the full transcript with no page/search contamination. Test a document containing conflicting information and a recording containing instruction-like speech. Verify all eight translation targets and a long recording exceeding a single model context window.
3. Ask AI answers from the recording, retains context on follow-up, honors model/search settings, and identifies absent information. Empty-block general Ask AI must not claim to have heard audio.
4. Retry after an accepted-but-timed-out submission, reopen, action change, and reload resume/reuse the correct job without duplicate transcription charges. Verify source replacement, changed recognition settings, and cross-account/workspace denial separately.
5. Free/Pro limits, actual duration for URL requests with header `0`, concurrent submissions, provider failure, cancellation, and the automatic second pass produce the agreed accounting. No double reporting through the live-meeting duration endpoint.
6. Queued/processing/completed/error, paragraph fallback, job expiry, polling timeout, and generation failure after transcription preserve recoverability. Cancellation/deletion semantics match the agreed contract.
7. Split stream frames, malformed/truncated output, no content, HTTP errors, and an error after partial HTTP-200 output never produce a false completed result. Verify client abort and expired authentication.

Current Web coverage already exercises mocked Transcript/Summarize/Translate results and insertion, quota rejection before submission, source/account invalidation, and composer dismissal. It does **not** certify live recognition quality, provider codec coverage, server authorization, job retention/reuse, or billing. No runtime tests were rerun for this documentation-only handoff.

## Code references and handoff decisions

- [Audio action orchestration](../src/components/editor/components/blocks/audio/AudioAssistant.tsx) and [menu/languages](../src/components/editor/components/blocks/audio/AudioBlockMenu.tsx).
- [Shared AI composer](../src/components/editor/components/blocks/media/MediaAssistant.tsx) and [writer requests/stream parsing](../src/components/chat/request/writer-request.ts).
- [Transcription lifecycle](../src/application/integrations/audio-file-transcription.ts), [format/duration validation](../src/application/integrations/transcription-media.ts), and [HTTP contracts](../src/application/services/js-services/http/meeting-api.ts).
- [Audio browser scenarios](../playwright/e2e/integrations/audio.spec.ts) and [Flutter-to-Web parity and verification record](audio-block-flutter-parity.md).

Backend and frontend owners should agree on the task/evidence fields, format capability matrix, transcript identity/retention, idempotency and second-pass billing, cancellation semantics, and independent transcription availability before claiming end-to-end support. Existing endpoints may already satisfy parts of this contract; verify and record that support rather than assuming a new endpoint is necessary.
