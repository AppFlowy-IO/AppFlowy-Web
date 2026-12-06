# Presentation features for AppFlowy Web

This feature provides **Present document**, **Present AI mind map**, and **AI Slides** in the signed-in app. Document presentation uses a read-only editor snapshot; AI operations use authenticated AppFlowy Cloud presentation APIs.

The **Present** button is enabled in page and modal headers by `PRESENTATION_ENTRY_ENABLED` in [`feature-flags.ts`](./feature-flags.ts). The entry requires server info to confirm official AppFlowy Cloud hosting.

AI presentation actions also follow the server's `ai_enabled` capability through `useAIEnabled`.
When AI is disabled, including self-hosted servers without a configured model, the AI mind-map and
slide menu items, direct AI generation button, and **Share → AI Slides** tab are hidden. The AI
catalog panel does not mount or load in that state. Document presentation does not require AI.

## Run locally

```sh
pnpm install --frozen-lockfile
pnpm dev --host 127.0.0.1 --port 5182 --strictPort
```

Use the app's normal server configuration and sign in at `/app`. The configured Cloud deployment must provide the presentation endpoints. This worktree does not start a model provider, mock backend, Cloud proxy, or unauthenticated presentation lab.

- **Share → AI Slides** lists up to 30 authorized workspace presentations. Catalog cards read titles and slide counts with at most four artifact reads in flight; slide scenes load only for the deck opened by Preview, Present or Download. A failed artifact stays local to its card. This is a workspace catalog, not a current-page list. Successful metadata lists are reused for a minute per user; Retry, or closing an AI presentation dialog, lists it again.
- Presentation style management and prompt administration remain implemented without an entry in the Settings dialog. The server checks administrator access; normal generation never sends a system prompt or provider configuration from the browser.

## Server integration

[`server-client.ts`](./server-client.ts) uses the application's Axios instance, runtime server URL, token refresh, and signed-in session fencing. [`server-contract.ts`](./server-contract.ts) contains the wire DTOs. [`server-adapter.ts`](./server-adapter.ts) projects those DTOs into UI state. [`presentation-client.ts`](./presentation-client.ts) coordinates job polling, cancellation and artifact loading through those APIs.

All business calls are under `/api/presentation/{workspace_id}`:

| Operation | Server contract |
| --- | --- |
| Access, themes, reservations, remaining quota | `GET /status` |
| Resolve current evidence and assess slides | `POST /sources`, `POST /slides/assess` |
| Find an unchanged saved result | `POST /reusable` |
| Generate, poll, cancel | `POST /generate`, `GET /jobs/{id}`, `DELETE /jobs/{id}` |
| Read saved decks, maps, styles and versions | Catalog and `/artifacts/{id}` routes |
| Persist selected artifact/options | `GET /session`, revision-checked `PUT /session` |
| Deterministic map, map edits and explicit imports | `/map/structure`, `/map/{id}`, `/map/import` |
| Upload/review a PowerPoint template | Binary `POST /template`, version-checked `PUT /styles/{id}/review` |
| Saved slide rendering/private images | `/artifacts/{id}/scene` and `/assets/{asset_id}` |
| Export an immutable deck version | `POST /download`, job polling, binary `/exports/{id}/download` |

Generation submits source IDs, native revision fences, options, and immutable artifact/style references. It does not submit client roles, plan scenarios, usage counters, raw editor contents, or provider credentials. Generated artifacts are already saved by Cloud and are never reimported to simulate saving. Technical retries reuse their operation identity; new requests get a new identity. Cancellation attempts to cancel the durable server job.

Before assessment, the studio checks for a successful result with the same source and generation
settings. A match shows **Open presentation** or **Open mind map**, skips assessment and opens the
saved artifact without a new generation request. Any generation-setting change removes the match
immediately; late network replies cannot restore Open for obsolete inputs. Open revalidates, and a
miss never silently submits paid generation. AI Slides first opens the saved deck for the current
page, without preparing sources or assessing them. Regenerate opens settings; a page with no deck
opens settings directly. Share-provided decks render immediately from their existing plan/scene.
Loading, preview and settings share one dialog with fixed viewport-bounded dimensions. The footer
stays at the bottom while the settings body scrolls; its progress line has reserved space.
Opening settings and editing options perform no source preparation or AI assessment. **Generate**
first prepares current evidence with the selected options, checks for an unchanged saved result,
and then assesses the source before submitting generation. A matching result opens without an
assessment or generation request. The same prepared source and selected design pass into generation,
avoiding a second preparation read. Analysis shows progress after the click; an ambiguous source
asks for a purpose, and answering it waits for another Generate click before reassessing.
When the selected request exceeds the allowance, an existing match still opens for free;
otherwise, the primary action offers workspace upgrade before assessment or generation.
Source preparation remains unavailable until status loads or when edit access is missing.
Completed assessments survive panel visits in a bounded studio cache and saved jobs. Reuse requires
matching source revisions, extraction options, purpose, reviewed template and prompt bundle.
Changing settings or leaving the panel cancels the submitted analysis and ignores late replies.
Existing background saved-result lookups never start assessment; an explicit click waits for their
result before opening or analyzing the selected source.

Session writes are scheduled by preference edits and merge only those fields into the latest saved
payload. Opening a studio does not clear deck/narrative references or another mode's map style.

**Present AI mind map** checks the current page’s map catalog. It restores the selected version
if it belongs to this page, then falls back to the latest map from the page. On its first open
or after a synced source edit, Web looks for a matching AI result. An editor with AI allowance
can generate once for that opening. The saved map stays visible while it updates and on failure.
Retry starts another attempt. Imported maps keep their contents. Cloud’s `mapContentRevisions`
lets Web check research-backed and manually styled AI maps without treating changed settings or
expired research as an edit. On earlier Cloud versions Web checks the full source revision for AI
maps generated without web search. **From page structure** remains an explicit free choice.
Source preparation, durable idempotency and Gateway
settlement use the existing AI generation workflow. Late AI results remain available without
overriding a later view choice or its session selection. Readers can explicitly open an authorized
saved structural map without creating a new artifact.

Slide setup checks saved results as part of the existing load/generation flow. The primary action
is **Open presentation** for a match, **Generate presentation** for an allowed new selection, or
**Upgrade workspace** for a known plan/slide restriction. It never asks users to run a separate
saved-presentation search. A known limit has one explanatory prompt; changing to an available
slide count restores Generate, and an existing match stays usable at zero allowance. Upgrade
uses the existing workspace-owner/member billing flow and preserves the settings draft.
Request errors apply only to the settings and plan access that produced them, so changing to an
allowed design or receiving updated plan access restores the appropriate primary action.

The server owns slide/export quotas, AI accounting, source permissions and deployment policy. The UI uses returned maximum and remaining slide counts. Preset/custom choices retain their explicit request mode. Proactive controls explain known restrictions; the API remains authoritative for admission. Unknown or unavailable AI accounting does not become an unlimited allowance. Error reason, retryability, quota details and retry delay survive transport decoding.

### Paywall and status integration

`GET /status` adds `isPro`, `generatedSlides`, `remainingExports` (null means unlimited),
`exportAvailable`, `maxExportSlides`, and `capabilities.{customSlideCount,mindmapStyles,companyStyles}`.
They are optional in the Web DTO for rollout compatibility. Explicit values win; older responses
fall back to `plan` and existing export usage. `maxSlides` is the current request budget (including
zero), separate from the immutable deck's export-size limit. The Free allowance counts **12
generated slides per workspace**, not 12 decks; its single export is independent of generation.

Free Custom is gated even for four slides. A request above the remaining slide allowance offers
Auto/smaller presets and Upgrade while retaining settings. Known shared-AI exhaustion offers
Upgrade for a new AI mind map; unknown, unmetered and unlimited accounting never manufacture an
exhaustion claim. Explicit `aiResponses.unlimited: true` overrides stale finite/zero counters.
Left-facing, two-sided, top-down and curved map edits are paid. After downgrade,
the viewer uses right-facing/rounded rendering without rewriting saved map content or preferences.
Saved opening, previews, presenting, outline editing and ordinary template uploads remain usable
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

[`ServerSlideCanvas.tsx`](./ServerSlideCanvas.tsx) renders the saved server scene used by native PowerPoint export. All thumbnails share one scene load and deduplicated, bounded private image reads; a deck read with its scene reuses that scene and fetches only its images. Slides render before their images, and an image that cannot be shown is marked unavailable without hiding the deck. Images use authenticated Blob requests with workspace, artifact version and asset revision. Object URLs are revoked on replacement/unmount. Source changes or permission failures do not fall back to fixture generation.

Each asset revision publishes only to its own mounted image copies, so image arrivals and failures
leave unrelated images, text and slide geometry untouched. Presenter shortcuts preserve native
Space activation on buttons and ignore handled events, modified keys and other dialogs.

## Editing and compatibility

Story-plan editing preserves the saved artifact version and source revision. Accepting an unchanged initial outline opens the already-generated artifact. Applying a changed outline regenerates through Cloud. Map text and appearance edits use expected-version checks; rejected writes retain the accepted content. The root map label remains the approved source title. Structural maps also come from Cloud: loading, failure and retry states never synthesize a replacement map in the browser.

Reopening an imported-template deck restores its exact immutable style version, including layouts,
text slots and analysis; scene theme tokens alone do not constitute a complete template. A new
generation reuses the already-resolved style when its reference matches, avoiding another read.
Words baked into template images remain artwork; only native text slots can be rewritten.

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
| Free Custom4 intercepted before model work; settings preserved | `server-controls`, `setup-paywalls`, `PresentEntry` |
| 8 requested / 4 remaining: smaller preset plus Upgrade | `setup-paywalls` |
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

### Optional web search

The setup toggle sends `allowWebSearch` with the existing source/generation options. Cloud
retrieves bounded external snippets through appflowy-ai only when it is enabled; the helper
explains that page titles and headings become search queries. Toggle changes invalidate the
source/assessment identity, while layout/theme/count changes keep their existing assessment
reuse behavior. External citation tooltips show the source hostname and snippet; citation
navigation uses the validated web URL. Saved decks open directly as before. Cloud reuses web
evidence for one hour while its provider configuration and native dependencies remain current.
