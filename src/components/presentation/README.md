# Presentation features for AppFlowy Web

This feature provides **Present document**, **Present AI mind map**, and **AI Slides** in the signed-in app. Document presentation uses a read-only editor snapshot; AI operations use authenticated AppFlowy Cloud presentation APIs.

The **Present** button is enabled in page and modal headers by `PRESENTATION_ENTRY_ENABLED` in [`feature-flags.ts`](./feature-flags.ts). The entry requires server info to confirm official AppFlowy Cloud hosting.

AI presentation actions also follow the server's `ai_enabled` capability through `useAIEnabled`.
With AI enabled, **Present → Generate AI ppt** opens the current page’s saved deck or its creation
settings. When the server disables AI, the AI mind-map and slide actions are hidden. Document
presentation remains available.

## Run locally

```sh
pnpm install --frozen-lockfile
pnpm dev --host 127.0.0.1 --port 5182 --strictPort
```

Use the app's normal server configuration and sign in at `/app`. The configured Cloud deployment must provide the presentation endpoints. This worktree does not start a model provider, mock backend, Cloud proxy, or unauthenticated presentation lab.

Presentation style management and prompt administration remain implemented without an entry in the Settings dialog. The server checks administrator access. Normal generation never sends a system prompt or provider configuration from the browser.

## Server integration

[`server-client.ts`](./server-client.ts) uses the application's Axios instance, runtime server URL, and token refresh. An answer still counts when another tab renews the member's sign-in during the request, and is dropped when somebody else signs in. If the renewal comes before the request is sent, the shared client holds it back, and the panel sends it again. [`server-contract.ts`](./server-contract.ts) contains the wire DTOs. [`server-adapter.ts`](./server-adapter.ts) projects those DTOs into UI state. [`presentation-client.ts`](./presentation-client.ts) coordinates job polling, cancellation and artifact loading through those APIs.

MCP and chat can link to an existing job at `/app/{workspaceId}/presentation-jobs/{jobId}`.
Web signs the viewer in and follows the job with the viewer's credentials. A completed slide job
opens its exact saved version in the read-only presenter. An export offers a PowerPoint download.
`/app/{workspaceId}/presentation-exports/{jobId}` accepts only export jobs. Both routes use only
presentation reads, leave the editing session alone and detach from work when closed.
Retry reopens the same job after an interrupted read or download. A failed or canceled job
directs the viewer to send a new request in AI Chat or their MCP client.
If the viewer needs to sign in, Web keeps the validated route in the originating tab for up
to 15 minutes. Only the matching login can resume it. An expired login or unavailable session
storage sends the viewer to `/app`, where they can reopen the original link.

All business calls are under `/api/presentation/{workspace_id}`:

| Operation | Server contract |
| --- | --- |
| Access, reservations, remaining quota | `GET /status` |
| Resolve current evidence and assess slides | `POST /sources`, `POST /slides/assess` |
| Find an unchanged saved result | `POST /reusable` |
| Generate, poll, cancel | `POST /generate`, `GET /jobs/{id}`, `DELETE /jobs/{id}` |
| Read saved decks, maps, styles and versions | Catalog and `/artifacts/{id}` routes |
| Persist selected artifact/options | `GET /session`, revision-checked `PUT /session` |
| Map edits and explicit imports | `/map/{id}`, `/map/import` |
| Upload/review a PowerPoint template | Binary `POST /template`, version-checked `PUT /styles/{id}/review` |
| Pictures of a template, also before its review | `/styles/{id}/assets/{asset_id}` |
| Delete a saved template for everybody | Version-checked `DELETE /artifacts/{id}` |
| Saved slide rendering/private images | `/artifacts/{id}/scene` and `/assets/{asset_id}` |
| Rate a deck version | `GET` and `PUT /artifacts/{id}/feedback` |
| List every result of a page, also the replaced versions | `GET /slides/history`, newest first, paged by `nextCursor` |
| Delete one result for everybody | `DELETE /artifacts/{id}/versions/{version}` |
| Export an immutable deck version | `POST /download`, job polling, binary `/exports/{id}/download`; the browser names the file after the deck |

Generation submits source IDs, native revision fences, options, and immutable artifact/style references. It does not submit client roles, plan scenarios, usage counters, raw editor contents, or provider credentials. Generated artifacts are already saved by Cloud and are never reimported to simulate saving. Technical retries reuse their operation identity; new requests get a new identity. Cancellation attempts to cancel the durable server job.

AI Slides opens the current page’s saved deck in preview. **Regenerate** opens its settings.
**Regenerate presentation** skips both the background and submission-time saved-result checks,
even with unchanged settings. It reads the current source and sends the saved deck ID and version
when the source revision still matches. **Back to presentation** returns to the saved preview.

Under the slides, every member who can read the deck may give this version a thumbs up or down, change
the vote or take it back. A server without votes answers 404, and the row stays hidden.

**History** in the header of the preview lists every result that was made from the page, also the
versions that a later one replaced ([`SlideHistory.tsx`](./SlideHistory.tsx)). A click shows that
version in the same dialog, and the line below the title offers **Back to latest**. Export, Present
and the vote belong to the version on the screen. The session is not told, so the page still opens
with its own deck. **Regenerate** shows the settings of the version on the screen, but the result
replaces the deck that the page opens with: Cloud refuses a result for a version that is no longer
the current one.

The three dots of an entry open a menu. **Download** opens the dialog of **Export PPTX** for that
version without showing it. **Delete** is only there if the server says `canDelete`: for the member
who made the slides and for owners of the workspace. It asks first
([`DeleteConfirm.tsx`](./DeleteConfirm.tsx)), and the list stays open for the next one.
If the deleted version was on the screen, or was the one that the page opens with, Web reads what the
page opens with now, by the same rule as a new visit. An earlier version on the screen stays there.
If nothing is left, the settings open.

The list costs nothing until it opens. Once the deck is on the screen, one question for two entries
tells whether there is a history, and nothing waits for the answer. On an older server that answers
404 the button stays hidden. The list reads 30 entries at a time while it scrolls, and starts again
from the top when its cursor has expired. A deck from Share has no **History**, because it can come
from another page.

The session selects the deck that opens. Opening a deck saves it there and moves the session's
`updatedAt`. Saved settings do not move that date. A deck of the signed-in member that is newer
therefore finished after its panel closed. It opens in place of the older selection, also in another
tab or on another device, and becomes the selection. On an older server every saved setting moves
the date and can hide such a deck.

If the session selects no deck of this page, the member's newest deck opens, or else the newest one
of another member. That does not change the selection. The deck list marks the member's decks with
`own`. An older server does not, so there Web asks for the progress of a deck's job, which Cloud
reports only to the author. It checks the three newest decks at most.

One deck or template that cannot be read does not block the panel. Settings open without it, and a
notice says what is missing and offers **Try again**. That reads the decks and templates once more
and opens a deck that came back. Otherwise the settings and a template under review stay as they
are. A template that somebody deleted after the list was read is left out without a notice. A failed
status, session or catalog read still fails the whole load.

Slides also open if only their own template cannot be read. The settings then name the template, and new slides can use
it, but nothing of it can be edited. A review without its sample slides would remove them from the template. If the
template was deleted, the slides open and export as before, and **Regenerate** asks for another choice.

Pages without a saved deck open settings directly. Initial slide generation and mind maps check
for a successful result with the same source and settings before assessment. A match offers
**Open presentation** or **Open mind map** without a new generation request. Changing the
settings clears the match immediately. Open revalidates the match and never starts a paid job.

Loading, preview and settings share one dialog with fixed viewport-bounded dimensions. The footer
stays at the bottom while the settings body scrolls. Its single status follows the active request
through source preparation, saved-deck lookup, and either opening a match or assessing the brief
and submitting a job. After submission, `waitForJob` reports the current stage to
`PresentationStudio`. The disabled button keeps its action label.
Web retries a transient slide submission at most twice with the same request body and ID in the
same signed-in session. A pending slide or mind map job advertising `progressStream` also supplies SSE at
`GET /jobs/{id}/events`. The shared authenticated client reads stage changes, including retry,
correction and layout review. Short stages can be skipped. When the stream ends, stalls for 25
seconds or sends an invalid event, Web reads the same job through the ordinary status endpoint.
The server ends each stream after five minutes. Web opens another one if the last stayed open for
a minute, and otherwise polls. Older servers use polling throughout. Web follows a job until the
server reports its end, and polls every 30 seconds instead of 5 after ten minutes. It goes on when
another tab renews the member's sign-in. Closing either panel, pressing Escape or navigating
away stops observation. Only an explicit cancel requests deletion of the job. Reopening the
same page in the same tab follows the original submission, including when the first POST is
still pending. The panel shows preparation until the server grants a job ID. It checks status
again on reopen and displays progress, the completed version, or the terminal error. If the member
made a later deck in another tab, that one stays open and selected. A deck that is read more than
five minutes after it was made, for example because the computer slept, is compared with the page's
decks once more. If the member made a later one meanwhile, the panel shows its own deck without
selecting it, so the later one opens at the next visit.
Only a worker recovery event shows “Resuming your presentation”.
A 24-hour session storage record contains the job ID, request ID, request and settings hashes
and timestamp scoped to account, workspace, page and generation kind. No source or prompt text is stored.
An unfinished request also keeps its ID for 24 hours, so sending the same request again continues
its job. If that job has failed in the meantime, the click starts a new one instead of showing the
old failure. A finished deck or map that Cloud refuses to show also ends the request, so the next
click makes a new one.
While reconnecting, Web restores the saved deck or workspace settings only when they match
the submission's settings hash. If neither matches, the instructions stay blank. A reload can
restore the open panel while Cloud is still preparing the job. Opening a specific shared deck takes
precedence over restoring the page job.
Opening settings and editing options perform no source preparation or AI assessment. **Generate**
first prepares current evidence with the selected options, checks for an unchanged saved result,
and then assesses the source before submitting generation. A matching result opens without an
assessment or generation request. The same prepared source and selected design pass into generation,
avoiding a second preparation read. Analysis shows progress after the click; an ambiguous source
asks for a purpose, and answering it waits for another Generate click before reassessing.
An existing match opens even with zero slides remaining. When the allowance is exhausted,
the primary action for a new deck offers a workspace upgrade.
Source preparation remains unavailable until status loads or when edit access is missing.
Completed assessments survive panel visits in a bounded studio cache and saved jobs. Reuse requires
matching source revisions, extraction options, purpose, audience, tone, density, enabled
instructions, template reuse, reviewed template and prompt bundle. Web sends Auto with a null
slide count for every new generation, including when reopening older preset or custom sessions.
Additional instructions can specify the number of slides and, for automatic designs, the colors,
layout and artwork. The existing assessment infers the length and design from the brief and
source. An imported template keeps its approved design.
During source preparation, lookup and assessment, editing settings cancels the request and
discards late replies. An explicit click waits for any background lookup for the selected source.
Once a job starts or a deck opens, settings stay locked until the operation finishes or is canceled.
Background lookups pause during the job to avoid checking the same source twice.

Session writes are scheduled by preference edits and merged into the latest saved payload. Opening a
studio does not clear deck/narrative references or another mode's map style.
All tabs and devices of a member share one session. If another one saved first, Web reads the session
again and saves once more on top of it. This tab still shows its older settings then, so from there on
it saves only the settings that the member changes in it. The same holds for a tab that could not show
the saved settings, for example because it followed a job with other ones. The template, the design
mode and the palette are saved together. Opening a deck saves all settings of that deck. A deck or map
that another tab opened after the one of this tab was made stays selected.

**Present AI mind map** requests the current member’s job with
`GET /status?sourcePageId=…` and checks the page’s map catalog. An existing
`mindmapJobId` takes precedence over automatic generation. If the submission response
was lost, Web adds the original `mindmapRequestId` and retries the exact lookup while
Cloud prepares the job. A server without the lookup field can still resume a known job ID.
The saved artifact must belong to the page. A later style edit of that map stays visible.
Cloud selects the model for maps and slides using the same `presentation` role. It resolves
embedded views and applies their filters. Web sends page IDs and expected revisions and
uses the returned cell citations and native revisions.

With no pending job, Web restores the selected version
if it belongs to this page, then falls back to the latest eligible map from the page. It skips
legacy page-structure maps, including ones with style edits, without deleting them. On its first open
or after a synced source edit, Web looks for a matching AI result. An editor with AI allowance
can generate once for that opening. The saved map stays visible while it updates and on failure.
Retry starts another attempt. Imported maps keep their contents. Cloud’s `mapContentRevisions`
lets Web check research-backed and manually styled AI maps without treating changed settings or
expired research as an edit. A mentioned person or page that an older map did not record is no edit
either. On earlier Cloud versions Web checks the full source revision for AI maps generated without
web search.

All new mind maps use AI. They have no slide design, so the template that is chosen for the
slides is not sent. If usage cannot be checked or the workspace has no AI responses
left, Web explains why generation is unavailable. If the model fails, the user can retry
or return to the page. Late AI results remain available without overriding a later view
choice or its session selection.

Slide setup offers **Generate presentation** for a new selection, **Open presentation** for a
matching initial request, or **Regenerate presentation** when editing a saved deck’s settings.
A known plan or slide limit replaces generation with **Upgrade workspace** and one prompt. Upgrade
uses the existing workspace-owner/member billing flow and preserves the settings draft.
Request errors apply only to the settings and plan access that produced them, so changing to an
allowed design or receiving updated plan access restores the appropriate primary action.

The server owns slide/export quotas, AI accounting, source permissions and deployment policy. Web checks for an exhausted allowance. Cloud bounds the inferred slide count. Unknown or unavailable AI accounting does not become an unlimited allowance. Error reason, retryability, quota details and retry delay survive transport decoding.

### Paywall and status integration

`GET /status` adds `isPro`, `generatedSlides`, `remainingExports` (null means unlimited),
`exportAvailable`, `maxExportSlides`, and `capabilities.{customSlideCount,mindmapStyles,companyStyles}`.
They are optional in the Web DTO for rollout compatibility. Explicit values win; older responses
fall back to `plan` and existing export usage. `maxSlides` is the current request budget (including
zero), separate from the immutable deck's export-size limit. Gateway supplies the remaining
lifetime Free slides per workspace and the maximum size of its single export. The two limits
default to 12 independently. Display the returned values even when the generation balance is zero.

With a positive slide allowance, Cloud handles the requested length in the brief. At zero,
Free workspaces can upgrade while retaining their settings. Known shared-AI exhaustion offers
Upgrade for a new AI mind map; unknown, unmetered and unlimited accounting never manufacture an
exhaustion claim. Explicit `aiResponses.unlimited: true` overrides stale finite/zero counters.
Left-facing, two-sided, top-down and curved map edits are paid. After downgrade,
the viewer uses right-facing/rounded rendering without rewriting saved map content or preferences.
Saved opening, previews, presenting and ordinary template uploads remain usable
at zero generated slides. An unused export still works then; retrying an existing export receipt
does not consume a second export.

HTTP 402 offers Upgrade unless the server explicitly says otherwise. HTTP 413 does so **only**
with `details.upgradeRequired: true`; 403, transient 429 and 503 never offer an upgrade as a fix.
Durable job reasons include canonical `AI_LIMIT` and legacy `AI_RESPONSE_LIMIT`. Quota denials
refresh status without reloading content, as do successful mutations and window focus. Generation
and export success also accept the refreshed status returned by their coordinator. Upgrade exits
fullscreen first, preserves the page/query/draft, and opens `action=change_plan` for billing owners;
members receive the workspace-owner instruction. Comparison benefits use the Billing catalog,
including server labels/values when new keys have no client translation.

For every slide request Web sends `?compositeSlides=true` to `/slides/assess`, `/generate`
and `/reusable`, also with a template. This lets Cloud reuse its assessment, including checked image data,
and lay out new slides on the pages of the template. Older Cloud installations can ignore this capability.
Plan v3 supports a native
table alongside a chart and an optional chart `format` for named series. `CompositeChart.tsx`
draws up to four series inside the supplied scene bounds. [`chart-text.ts`](./chart-text.ts) holds
the text rules of the exported chart: which title, unit and category names appear, and how numbers
are written. Numbers stand at their bar, column or point while they fit, and else with the category.
The preview has a value axis only where the scene states one in `value_axis`, for lines far above
zero. Then the plot starts at its first number, and it has a grid if the points have no numbers. The
number of a point between two higher ones stands below it, clear of the steep line.
Without that axis the preview lists the numbers of lines that PowerPoint shows on one. The legend prints
the number of a threshold. `label_size` is the size of the labels in scene pixels. Such a chart is
laid out for 16 px in a smaller frame, and its view box enlarges everything but the thin lines. Its
names take only the space that they need. In older scenes they always have 42% of the width beside
bars and 30% of the height below a plot. Pie and doughnut charts have
one series with one color per category. A placed image may render as an editable chart,
table or KPI after Cloud checks the transcription. Use the scene for display and the
original plan's asset reference for its citation. In a column_line chart the
last series is the line, including a repeated threshold. Columns and the line share the same
scale and zero baseline. Render the server-verified value and cite every calculation operand.
Keep `slideSourceIds` in the same first-use order as Cloud's `Slide::evidence_ids`. Include
text references, required figures, table references, every series and calculation operand,
and source assets. Distinct source IDs can have identical values. Use the saved excerpt for
historical evidence even when the current page contains newer wording.
The server can review the exported slides visually before publishing. The browser displays
the approved frames and never triggers that review on preview or export.
New automatic scenes provide the six
model-selected series colors in `palette`. Preserve those colors as supplied. Only older
scenes use the historical chart colors. The server resolves the model's per-slide
`design` into scene elements for both Web and editable PowerPoint export. Mind maps omit the query. Keep the scene reader installed
when disabling new generation so saved presentations remain viewable.

[`ServerSlideCanvas.tsx`](./ServerSlideCanvas.tsx) renders the saved server scene used by native PowerPoint export. All thumbnails share one scene load and deduplicated, bounded private image reads; a deck read with its scene reuses that scene and fetches only its images. Slides render before their images, and an image that cannot be shown is marked unavailable without hiding the deck. Images use authenticated Blob requests with workspace, artifact version and asset revision. Object URLs are revoked on replacement/unmount. Source changes or permission failures do not fall back to fixture generation.

On a template the first element of a slide is the page that it stands on: an image with the id
`template-page` that holds the background, logo and decoration of the template. It is read before all
other images, has no name for a screen reader, and leaves the plain `background` of the slide while it
loads or when it cannot be read. The words read on that color as well.

Each asset revision publishes only to its own mounted image copies, so image arrivals and failures
leave unrelated images, text and slide geometry untouched. Presenter shortcuts preserve native
Space activation on buttons and ignore handled events, modified keys and other dialogs.

For a screen reader the full slide is a group named by its number and title, with the title as a
heading. A chart has its names and numbers as its description, and a table keeps its column headers.
A live region in the slide reads the name of each new slide; it is not in the presenter's footer,
which fullscreen hides. A thumbnail has none of this, because its button names it.

The texts of AI Slides belong in the locale files with a `presentation` section, each in all of
those languages. `presentationErrors` has the sentences for failures; [`presentation-errors.ts`](./presentation-errors.ts)
repeats the English ones for a locale that has not loaded. `panel-language.test.tsx` finds texts that
are written in the code. The mind map, style settings and prompt administration are English only.

## Editing and compatibility

Generation and regeneration open the finished preview directly. Editing the brief does not trigger an AI rewrite. Map style edits use expected-version checks. Rejected writes retain the accepted content. The root map label remains the approved source title.

Cloud can return `PRESENTATION_FILE_INVALID` during template upload, preview, generation or PowerPoint
export. Web keeps the error code and displays a localized recovery suggestion for the operation that
failed.

Reopening an imported-template deck restores its exact immutable style version, including layouts,
text slots and analysis; scene theme tokens alone do not constitute a complete template. A new
generation reuses the already-resolved style when its reference matches, avoiding another read.
Words baked into template images remain artwork; only native text slots can be rewritten.

Cloud reads the opening, content and closing page of an imported file and stores them as `look` in the style.
New slides are laid out on these pages. The settings show them as soon as the file is read, also while AI analyzes
the theme ([`TemplatePages.tsx`](./TemplatePages.tsx)). A page without a picture, or whose picture cannot be read,
has its plain color. Only Cloud writes `look`; a review sends it back unchanged. Cloud then gives a changed background to
the pages without a picture that look like the content page, and the settings show that before it is saved.

A template from before has no `look`: Cloud fills in its sample slides, and the settings ask to import the file again. If
Cloud could not draw the pages, one of the notes says so. The settings show this note below the name of the template and
do not ask. They do not ask on an older Cloud either: it reads no pages, and it sends no `importWarnings`.

The notes of an import (`warnings` of the upload, `importWarnings` of a saved style) are open until the template is
approved, unless they only say what is true for every file. What this file lost comes first. Cloud writes them in
English.

Cloud saves no template without its colors and fonts. The form fills in those that the file leaves open, from the
content page if there is one, so it shows what it saves.

Every saved template in the list has a button that deletes it for the whole workspace, for members who can import
templates. It asks first ([`DeleteTemplateConfirm.tsx`](./DeleteTemplateConfirm.tsx)), and **Remove** in the style settings
asks the same. Slides that use the template keep their design, because they have a copy of their own.
[`deletion.ts`](./deletion.ts) deletes the version that Web knows. If somebody changed the template meanwhile, it reads the
present version and deletes that one, once. A template that is gone already counts as deleted. An older Cloud refuses while
slides use the template (`ARTIFACT_IN_USE`).

Cloud refuses new work with a deleted template: `TEMPLATE_DELETED`, or only `RESOURCE_NOT_FOUND`, which can also mean the
page. Web reads the template then to tell the two apart. The template leaves the list and the saved settings, and the
settings say that it was deleted and wait for another choice. A job that runs already finishes with it.

Canonical source references resolve through the server evidence envelope. A historical deck/map whose source envelope cannot be proven to match the open page remains viewable but cannot silently reuse that page's citations or regeneration evidence. The artifact catalog supports a captured source-page filter. Full regeneration after a page edit creates a new deck; targeted slide/story edits still require matching evidence.

Template uploads produce candidates requiring explicit review. Review preserves the imported template geometry, assets and mandatory footer, then saves a new server version. Ordinary generation-setup import/review omits `company` and remains available on Free up to 5 MiB. Settings' company configuration save sends `company: true` to `PUT /styles/{id}/review`; Cloud requires paid access and workspace ownership. `company` is a top-level artifact/catalog flag, not a field inside `ReviewedStyle`. Omitting it on subsequent reviews cannot demote an existing company style; edits remain gated. Owners may delete company styles after downgrade. Existing deck previews never require company-style configuration access. Logo uploads and global workspace-default assignment have no matching operation here.

Explicit map/deck JSON imports are available through the typed API adapter. Ordinary generation and the separate administrator prompt tests use the server workflows above. Prompt compilation, provider calls, output validation and native exports are implemented only on the server; the prototype implementation and historical prompt copies have been removed from Web.

The non-AI document presenter retains measured pagination, tables, row properties, code/Mermaid, equations, callouts, meeting summaries, covers, linked databases, source navigation and fullscreen controls. It reuses the current main branch's secure Mermaid renderer and editor behavior.

Document images use the shared authenticated-original loader for absolute and relative AppFlowy
file URLs. Slides and their measuring copy share one image read; external and editor-owned blob
URLs remain owned by their source. Presentation Styles uses the access hook's status read for
upload limits, while its saved styles load independently of billing latency.

Present document borrows live resources from the page's mounted database view through
`database/mounted-database.ts`: the same Y.Doc, row map and loading functions, with separate
presentation controls and row-order publication. It does not mount a second row-prefetch/sync
lifecycle. The borrower remains read-only and checks current access. Owners unregister on unmount;
a missing owner falls back to the normal cached loader. Resources are isolated by workspace, view,
database mapping and login session, and restored documents replace old resources. Published and
historical snapshots never enter this live registry. Database slides use a bounded native embedded
viewport so virtualization follows the slide's scroll position. Empty editor paragraphs after a
database do not create separate blank slides. Toggle changes update only their own ruler unit;
existing resize observers measure its new size without reconnecting every unit.

## Validation

- Presentation Jest suites cover source transformations, layout, authenticated request contracts, version/idempotency handling, errors, access refresh, scene rendering and workflow rules.
- `playwright.presentation.config.ts` runs document and mind-map UI fixtures through an isolated test-only harness on port 5183; fixture code is not an application route or a generation fallback. It never reuses the live application server.
- `pnpm type-check` and `pnpm build` validate integration with the main Web application.

Mocked HTTP contract tests do not prove a deployed provider's output quality or a live account's entitlement behavior. Live generation/export should be exercised against a Cloud deployment containing the presentation feature with an authorized workspace.

### Paywall regression matrix

| Requirement | Web regression coverage |
| --- | --- |
| Positive allowance lets Cloud determine the slide count from the brief | `setup-paywalls`, `document-only-ppt` |
| At zero allowance, Upgrade preserves the settings draft | `setup-paywalls`, `limits` |
| Zero slides: saved Open, edit and preview stay available | `setup-paywalls`, `workflow-server`, `download-workflow`, existing `generation-reuse` suites |
| Export exhaustion independent of generation; first export after zero slides; receipt retry | `presentation-paywall-policy`, `download-workflow`, `server-client` |
| Shared AI exhausted / unknown / unlimited / unmetered | `ai-map-availability`, `presentation-paywall-policy`, `usePresentationAccess` |
| Each of three paid structures and curved branches; paid save; downgrade view | `mindmap-viewer-renders` |
| Paid owner company save sends true; member denied; downgrade deletion | `company-style-paywalls`, `server-client` |
| Ordinary Free 5 MiB imports/review stay free | `company-style-paywalls`, `imported-template-workflow`, `server-client` |
| 402 refresh; 413 conditional Upgrade; 403/429/503 no Upgrade | `workflow-server`, `company-style-paywalls`, `download-workflow`, `presentation-paywall-policy` |
| Status refresh retains draft/content; stale workspace results discarded; no repeated source analysis | `presentation-status-refresh`, `workflow-server`, `assessment-workflow` |
| Billing benefit fallback for all eight new rows | `utils/pricing`, `billing/UpgradePlan` |
| Fullscreen owner/member upgrade, query/draft preservation, actual comparison dialog | `usePresentationAccess`; Chromium `playwright/e2e/presentation/paywalls.spec.ts` |

Run the Jest suites with `pnpm exec jest src/components/presentation/__tests__ src/components/billing/__tests__/UpgradePlan.test.tsx src/utils/__tests__/pricing.test.ts --runInBand --no-coverage`.
Run the browser regression with `pnpm exec playwright test --config playwright.presentation.config.ts paywalls.spec.ts`.
Jest uses mocked HTTP/coordinators. Playwright mounts real controls, the upgrade hook/router and
comparison dialog with fixture workspace/catalog data; it blocks business API requests and never
clicks Checkout. It does not assert server quota enforcement. Backend capability, company HTTP,
atomic accounting and billing catalog tests are owned/run separately in Cloud and Service; Web
test passes do not establish deployment of those changes. The repository uses Playwright rather
than an active Cypress configuration for these browser regressions.

Local validation on 2026-10-30: all 62 listed Jest suites passed (514 tests), and both isolated
Chromium paywall regressions passed. The Web production TypeScript check passed. These results
cover local, uncommitted source, not a deployed main branch or real checkout/paid generation.

The 2026-10-29 Chrome run verified Open/Generate switching and reading the existing 13-slide deck
without generation. Delivery Control Room's two database slides made zero additional blob or
collab-content reads after the page loaded; current permission/metadata/trash checks still ran.
Regression coverage includes the full source/settings reuse matrix on Cloud, the Web Open path,
late probes, quota-independent opening, mounted-resource reuse and live restore/session boundaries.

### Web search

Slide setup hides the web search control and sends `allowWebSearch: false` for source reads,
reuse checks, assessment and generation, even when a saved session or deck enabled it.
Existing decks retain their external citations. Tooltips show the source hostname and snippet,
and citation links open the validated web URL.
