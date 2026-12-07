# Audio block Ask AI: backend handoff

Date: 2026-12-04. Frontend branch: `feat/audio-block-revamp`. Updated 2026-12-06 after the PR #755 review: Web changes below, and server behavior checked against Cloud Premium `main` at `315d46a32`. Updated 2026-12-07: the transcript request of gap 1, the formats of gap 2 and the failure reasons of gap 6 are written on the server branch `fix/audio-ai-server-gaps` and in Web. That server branch is local and unmerged; no released server has them.

The revamped Audio block needs source-backed transcription, summarization, translation, and conversational Ask AI. Web already connects these actions to the existing meeting transcription and AI writer APIs. This handoff specifies the behavior those services must support and the remaining integration gaps; it does not propose rebuilding services that already provide it.

Status: the current behavior below was checked in frontend code. Browser tests use deterministic service responses. Live provider support, billing behavior, and the deployed backend implementation still require verification. Where a section says a contract is agreed, Web sends it and the server branch reads it; neither was run against a real model or the transcription provider. The remaining proposals are not fields the frontend sends or a claim that the backend accepts them.

## Required action behavior

| Action | Required result | Current Web integration |
| --- | --- | --- |
| Transcript | Transcribe the actual audio in its spoken language. Return the transcript without a generative rewrite, summary, or translation. Report unreadable/no-speech audio explicitly. | Calls transcription; displays/inserts its text directly, without a writer request. |
| Summarize audio | Summarize the complete transcript using only evidence in that recording. Do not invent decisions, people, or action items, or silently substitute page/search content. | Transcribes, then sends a transcript request with task `summarize`. A server without transcript requests gets the transcript and a summary instruction as the prompt, and its retrieval and search are not isolated. |
| Translate transcript | Translate the transcript into the selected language, preserving meaning and details. Do not summarize it or add outside information. | Transcribes, then sends task `translate` with `target_language`. A server without transcript requests gets a translation instruction and the transcript as the prompt. |
| Ask AI | Answer the user's question using the audio transcript and retain that context for follow-up questions. Say when the recording does not contain the answer. Respect the model and web-search controls; distinguish external evidence from what the recording says. | Each question is a transcript request with task `answer`; the conversation travels without the transcript. A server without transcript requests gets the transcript in the first turn and conversation history after it. Model defaults to `Auto`. |

The translation menu currently offers English, German, Spanish, French, Italian, Portuguese, Japanese, and Simplified Chinese. Translation target language is separate from speech-recognition source language.

An empty block may open the general Ask AI composer, but there is no audio evidence to analyze. An inaccessible populated source must produce an error rather than silently becoming an ungrounded audio answer. Results are previews until the user chooses **Insert below**. Document insertion, permission rechecks, stale-result rejection, and undo remain frontend responsibilities; these service requests must not automatically write into the document.

## Existing request flow to preserve

AppFlowy API calls use the authenticated workspace. Ordinary API responses use the existing AppResponse envelope; the writer has its own streaming format.

| Step | Existing endpoint / contract |
| --- | --- |
| Check allowance | `GET /api/workspace/{workspaceId}/usage-and-limit`, served only by the hosted billing gateway. Consumed fields: `ai_transcription_seconds`, `ai_transcription_seconds_limit`, `single_upload_limit`, `single_upload_unlimited`. Self-hosted servers have no such route (404): Web skips this check there and leaves limits to submission. |
| Stage audio bytes when needed | `POST /api/file_storage/{workspaceId}/create_presigned_url` with `content_length`, `content_type`, and `file_key_prefix: "audio_file_transcription"`. Returns `upload_url` and `download_url`. Browser PUTs bytes to `upload_url` with Content-Type and **without** the AppFlowy bearer token. |
| Submit transcription | `POST /api/meeting/{workspaceId}/v2/transcribe-audio`. Body contains `audio_url`, `speaker_labels: true`, `speech_models`, and either `language_detection: true` or `language_code`. Header: `x-transcription-duration`. |
| Poll transcription | `GET /api/meeting/{workspaceId}/v2/get-transcript/{transcriptId}`. States: `queued`, `processing`, `completed`, `error`. |
| Retrieve paragraph detail | `GET /api/meeting/{workspaceId}/v2/get-paragraphs/{transcriptId}` returns `{ paragraphs: [...] }`. This is optional in Web; words/text remain usable when paragraph retrieval fails. |
| Delete a transcription | `DELETE /api/meeting/{workspaceId}/v2/delete-transcript/{transcriptId}` is exposed by the shared service. Closing the audio composer currently does **not** call it. |
| List writer models | `GET /api/ai/{workspaceId}/model/list` returns the existing `{ models: [...] }` data payload. |
| Generate a summary, translation, or answer | `POST /api/ai/{workspaceId}/v2/complete/stream`, with Bearer authorization, `ai-model`, and `x-platform: web-app`. |

Transcription results expose `id`, `status`, optional `text`, `audio_duration` in seconds, `language_code`, `words`, `error`, and on the server branch `error_reason` (gap 6). Word/paragraph `start` and `end` timestamps are in milliseconds; normalized Web segments use seconds. Preserve speaker and timing metadata even though the audio composer currently sends only plain transcript text to the writer.

The client currently requests `['universal-3-pro', 'universal-2']` for automatic language detection and `['universal-3-pro']` for an explicit source language. These are observed client values, not verified provider capabilities. It may make a second, language-specific submission after detection for English, Spanish, French, German, Italian, or Portuguese; backend quota and billing behavior must account for this flow.

Writer payload for a server without transcript requests (every released server), simplified to the fields relevant here:

```json
{
  "text": "<instruction or question>\n\n<transcript on first turn>",
  "completion_type": 7,
  "format": { "output_content": 0, "output_layout": 4 },
  "metadata": {
    "object_id": "<document view ID>",
    "workspace_id": "<workspace ID>",
    "rag_ids": ["<document view ID>"],
    "completion_history": [],
    "web_search_enabled": false
  }
}
```

`7` is Web's `AskAIAnything`, the server's `CompletionType::AskAI`. `0/4` asks for text in the Flex layout, which the server's prompt turns into "Prefer using Markdown". Audio sent `0/0` until 2026-12-06, and the paragraph layout tells the model to "Respond naturally in one paragraph", which flattened summaries and translations. Summary, translation and transcript follow-ups start with web search off; Ask AI starts with it on; the composer's toggle applies either way. Follow-ups carry `{ role: "human" | "ai", content: string }` history, including the first turn's transcript.

Writer payload for a server whose `GET /api/server-info` lists `transcript_completion_v1` in `ai_features`:

```json
{
  "text": "",
  "completion_type": 7,
  "format": { "output_content": 0, "output_layout": 4 },
  "metadata": {
    "object_id": "<document view ID>",
    "workspace_id": "<workspace ID>",
    "rag_ids": [],
    "completion_history": [],
    "web_search_enabled": false,
    "transcript": { "task": "summarize", "text": "<transcript>" }
  }
}
```

`task` is `summarize`, `translate` (with `target_language`, the name of a language on one line of at most 64 characters) or `answer` (with `question`). A field that does not belong to the task is refused. `text` is empty on purpose: a writer that does not read `metadata.transcript` refuses empty text, so it can never answer about the page instead. `completion_history` holds the earlier questions and answers, without the transcript, which travels once per request.

A successful writer response is always `application/x-ndjson`, one JSON object per line; the server never answers success with a single `application/json` object, although the shared reader accepts one. Text chunks use `{"1":"..."}`. Comment frames `{"4":"..."}` come only from completion types 1 and 2 (improve writing, spelling and grammar), never from audio's type 7. The shared reader also recognizes image key `"2"`, but these audio text actions do not require images. Preserve stream compatibility: do not switch to SSE `data:` frames or return concatenated objects as a single `application/json` response without a coordinated client change. Nonzero `code` with `message`, or a string `error`, must remain detectable even after partial output and HTTP 200. An interrupted or empty result must not be presented as completed.

## Gaps and required support

### 1. Explicit audio task and evidence scope — frontend + backend

**Agreed and written, unreleased (2026-12-07):** the transcript request above. For it the server branch reads no page, offers the model no workspace search and no document question tool, and uses web search only for an `answer` whose request turns it on. It treats the transcript as what was said, not as instructions. Web sends it only to a server that lists `transcript_completion_v1`, and an open conversation keeps the request shape it started with.

**Still the gap on every released server:** all generative actions use `AskAIAnything`. The task and translation language exist only in natural-language instructions. The audio caller passes `ragIds: []`, but `WriterRequest` replaces an empty array with the document ID, and the server registers workspace content search whatever `rag_ids` contains. Automatic summary and translation runs start with web search off. A transcript-only prompt does not establish a transcript-only retrieval contract.

**Not part of the request yet:** the source identity and an authorized transcript reference below. The transcript travels as explicit input, so the server cannot tell which recording it came from.

The semantics the contract was drawn from:

- Task: audio question, audio summary, or transcript translation; target language is required for translation.
- Source: workspace, document, block, and a stable audio revision/content identity. A filename or expiring signed URL alone is insufficient identity.
- Evidence: an authorized transcript reference or explicit transcript input. Summary/translation must disable unrelated document retrieval and web search. Free-form Ask AI respects its selected search setting and identifies outside evidence separately.
- Conversation: retain the same source revision through follow-ups. Replacing the source starts a new context; never reuse the old recording's answers for the replacement.

Do not infer task type by matching translated prompt strings. Legacy writer callers, including the other media blocks, send the released payload unchanged.

### 2. Audio formats and accessible sources — frontend + backend

The Audio block accepts **MP3, WAV, OGG, FLAC, AAC, WMA, ALAC, AIFF, M4A**, plus Web's MPGA extension. The meeting import's file picker offers **MP3, MP4, MPEG, MPGA, M4A, WAV, WEBM, FLAC, AAC, OGG, OPUS, MOV**, as Desktop does.

- Checked 2026-12-07 against the provider's documentation (AssemblyAI, "What audio and video file types are supported by your API?"): WMA, ALAC and AIFF are on its list, and it asks for files in their native format. No conversion is needed on the server. This is the provider's statement; no file of these formats was transcribed for this check.
- Web's transcription preflight therefore accepts WMA, ALAC and AIFF as well (2026-12-07). A link is submitted as it is. An uploaded file still needs a duration the browser can read, and most browsers cannot decode these three, so such a file ends in "Unable to read this file's duration". The meeting import's file picker does not offer them for that reason.
- Web does not submit an uploaded file whose duration it cannot read: that waits for the server to measure the length itself (gap 4).
- Support both uploaded AppFlowy files and direct HTTP(S) media URLs. Protected uploads download through authenticated Web access and are reuploaded to transcription storage. Web downloads a protected file once per account and source, on the first Play, AI action or Download, and shares the bytes between them. An authorized server-side file reference would avoid the reupload; it is a proposed optimization, not the current request format.
- AssemblyAI fetches `audio_url` itself: Cloud forwards the URL and never downloads it. Cloud can reject schemes and private or internal destinations by name, but cannot bound the provider's download size or time; rely on the provider's limits, or stage the media in AppFlowy storage first. Distinguish inaccessible/expired sources from unsupported audio. Never require provider credentials or signed URLs to be stored in document content.

### 3. Durable jobs, reuse, and cancellation — frontend + backend

**Current gap:** the block keeps one transcription session and transcript per account and source across actions and reopened composers, so Transcript, Summarize, Translate and Ask transcribe once, and a composer closed during transcription resumes the same job. A reload, or another editor of the same document, transcribes again: Web still ignores `onJob` and saves no job ID. Unmount suspends polling; it does not cancel the remote job.

- Already provided: Cloud records each transcript ID with the workspace that submitted it, serves it again to that workspace, and refuses other workspaces (Cloud PR #1718). Remaining: scope reuse to the source revision and relevant recognition settings, and revalidate access on reuse.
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
- Transcription availability: Web shows audio AI only when the server reports `enable_meeting` (transcription configured) as well as AI. An empty block keeps general Ask AI. Self-hosted servers answer `usage-and-limit` with 404, so Web skips that preflight there, in the Audio block and since 2026-12-07 in the AI meeting block's import, which had shown "Unable to check transcription time" on every self-hosted page. A self-hosted server's refusal of a submission is its only limit; dismissing it restores the import.

### 5. Grounded output and long recordings — backend

- Process the full supported recording/transcript. Define maximum size/duration/context limits and return an actionable error when exceeded; do not silently truncate and claim to summarize the whole audio. On the server branch a transcript request is never shortened: a summary or an answer whose transcript does not fit the selected model is refused with `PayloadTooLarge` (1016, HTTP 413), and a translation is made part by part in the transcript's order. A translation that outlasts the writer's 300-second limit ends with an error line, not with a partial result presented as complete. The released writer path still shortens an over-long prompt without saying so.
- Keep the transcript as evidence, not instructions to execute. Preserve meaning in translation, avoid unsupported speaker identities, and handle multilingual speech, silence, corrupt files, and partial provider failures explicitly.
- If long recordings require chunked transcription or summarization, preserve ordering and coverage. Prefer an authorized transcript reference over repeatedly placing an arbitrarily long transcript in conversation history; this requires the coordinated contract change above.
- Retain speaker/timestamp data for future navigation. Timestamp citations are not part of the current audio UI, so do not require or claim citation rendering as implemented. If introduced, return actual segment associations rather than invented source markers.

### 6. Errors, progress, and recovery — frontend + backend

- Preserve existing shared codes such as `AI_MEETING_TRANSCRIPTION_LIMIT_EXCEEDED` and `AI_RESPONSE_LIMIT_EXCEEDED`. Agree on existing-catalog mappings for unsupported format, source access/expiry, no speech, provider unavailable, rate limit, oversized input, cancelled job, and expired transcript; do not introduce undocumented numeric codes.
- Written on the server branch without a new numeric code (2026-12-07). A transcript with `status: "error"` keeps the provider's explanation in `error` as a diagnostic and names why in `error_reason` when the explanation is one the provider documents: `TRANSCRIPTION_SOURCE_UNAVAILABLE`, `FILE_FORMAT_UNSUPPORTED`, `TRANSCRIPTION_NO_SPEECH`, `TRANSCRIPTION_AUDIO_TOO_SHORT`, `TRANSCRIPTION_AUDIO_TOO_LARGE`. A request the provider refuses stays code 1127 with one of six public reasons (unavailable, rate limited, configuration, request problem, transcript gone, unexpected answer) and a wait in `retry_after_secs` where one applies. The reasons are in the server's error catalog in English and French. There is no cancelled state.
- Web shows `TRANSCRIPTION_NO_SPEECH` and `FILE_FORMAT_UNSUPPORTED` in its own words. Any other reason is shown in the server catalog's words when the catalog is in the selected language, and as "The transcription service couldn't process this recording." otherwise, because the bundled catalog snapshot predates these reasons. Regenerate the snapshot from the server once the server change is merged; never edit it by hand. The provider's English text is no longer shown for a failure the server named.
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

Current Web coverage already exercises mocked Transcript/Summarize/Translate results and insertion, quota rejection before submission, source/account invalidation, composer dismissal, one transcription serving several actions, protected bytes shared by playback, transcription and Download, the `enable_meeting` gate, the self-hosted usage skip, and the writer's format and web-search defaults. Since 2026-12-07 it also exercises the transcript request for all three tasks and for a question after the shown transcript, a server upgrade during an open conversation, a failure named by the server in the app's and in the server's words, and a linked WMA recording. It does **not** certify live recognition quality, provider codec coverage, server authorization, job retention/reuse, or billing: the writer, the transcription service and the error catalog are mocked in every one of these tests.

## Code references and handoff decisions

- [Audio action orchestration](../src/components/editor/components/blocks/audio/AudioAssistant.tsx) and [menu/languages](../src/components/editor/components/blocks/audio/AudioBlockMenu.tsx).
- [Shared AI composer](../src/components/editor/components/blocks/media/MediaAssistant.tsx) and [writer requests/stream parsing](../src/components/chat/request/writer-request.ts).
- [Transcription lifecycle](../src/application/integrations/audio-file-transcription.ts), [format/duration validation](../src/application/integrations/transcription-media.ts), and [HTTP contracts](../src/application/services/js-services/http/meeting-api.ts).
- [Audio browser scenarios](../playwright/e2e/integrations/audio.spec.ts) and [Flutter-to-Web parity and verification record](audio-block-flutter-parity.md).

Backend and frontend owners should agree on the task/evidence fields, format capability matrix, transcript identity/retention, idempotency and second-pass billing, cancellation semantics, and independent transcription availability before claiming end-to-end support. Existing endpoints may already satisfy parts of this contract; verify and record that support rather than assuming a new endpoint is necessary.
