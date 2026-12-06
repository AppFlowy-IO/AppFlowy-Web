# AI presentation backend handoff

Status: frontend implemented; backend work and live verification remain pending.

## Product decision — updated 2026-12-04

**Remove “Use mind map as outline” from AI PPT completely.** This supersedes the earlier optional-outline proposal in this file. There is no opt-in, switch, hint, or mind-map-guided PPT mode. Presentation generation uses the original document, including when launched with Create presentation from a mind map.

The frontend now:

- Removes the switch, description, selected-map state, revision gate and explanatory hint from PPT setup.
- Omits `narrative` from all generation and reusable-result requests, including regeneration and edited-story requests. The request adapter drops legacy runtime `narrative` values as well; its input and wire types no longer expose the field.
- Preserves independent mind-map viewing/generation and the saved map pointer in `PresentationSession.narrative`. That legacy-named session field exists to reopen a map, not to determine PPT structure.
- Skips reading the saved map when opening PPT. Missing, forbidden, stale or unlinked maps do not block generation from the current document.
- Removes the informational “N slides available for this request. Generating and regenerating use this allowance.” hint. Actual slide-limit, quota and upgrade enforcement remain unchanged.
- Preserves manual **Edit story plan** and its source/version checks. A user-edited story plan is distinct from the removed mind-map option.

## Backend changes to implement

Affected endpoints:

- `POST /api/presentation/{workspaceId}/generate`
- `POST /api/presentation/{workspaceId}/reusable`

New frontend requests use this shape (other existing options and request-ID fields omitted for brevity):

```json
{
  "task": "slides",
  "sources": [{ "pageId": "page-id", "expectedRevision": "document-revision" }]
}
```

1. **Remove mind-map guidance from PPT execution and prompt assembly.** For slides, do not load or inject map branches from the request, saved session, latest map, or an earlier deck's metadata. Both fresh generation and regeneration must follow this rule.
2. **Handle old clients compatibly.** Continue accepting a legacy optional `narrative` field if needed for wire compatibility, but ignore it for slides without resolving the map or requiring its permissions/revision. It must not change prompts, evidence, or reuse eligibility. Remove it from the active PPT contract/documentation. Retain access and revision checks on the actual document, deck and explicit `storyPlan`.
3. **Separate map persistence from PPT behavior.** Preserve the saved session map pointer and the standalone mind-map feature. Do not clear or delete users' maps to remove their influence on PPT.
4. **Invalidate incompatible reuse.** New document-based requests must not reuse earlier mind-map-guided results. Advance the prompt/reuse contract version or otherwise exclude those records. Normalize away legacy `narrative` before building new request/reuse identities; keep retries/idempotency consistent without reinterpreting previously accepted jobs.
5. **Preserve edited-story semantics.** An explicit user-edited `storyPlan` still directs regeneration and must reference its original saved artifact/source revision. Do not infer a map from it. Existing saved decks remain viewable/exportable; removal of the feature must not trigger automatic regeneration or paid requests.

## Backend regression cases

| Case | Expected result |
| --- | --- |
| No saved map; `narrative` absent | Document-based PPT |
| Saved session contains a map | Same document-based PPT behavior |
| Create presentation from a mind map | No map injected into PPT |
| Legacy client supplies a map ID/version or null | Ignored for slides; no map read or outline guidance |
| Legacy map is stale, missing, forbidden or in another workspace | Does not affect the document-based request; no map content accessed |
| Regenerate a previous map-guided deck | Do not inherit its map; honor explicit edited story plans separately |
| New request matches an old map-guided cached result | Old result is not eligible under the new contract |
| Actual document/deck is inaccessible or its revision changed | Existing access/revision validation still rejects |
| Standalone mind-map viewing/generation | Continues to work with its saved map pointer |
| Existing saved deck is opened | No automatic migration, regeneration or billing |

## Frontend verification boundary

Unit tests cover document-based generation/reuse with current, stale and unlinked saved maps; deferred source loading; map-to-PPT entry; and dropping legacy request fields. Playwright exercises the real Studio/setup UI and serialized generation/reuse requests with mocked backend responses, verifies the option and hint are absent before and after reload, and retains saved-story edit/save/reopen coverage. These tests do not establish live backend prompt assembly, cache behavior, or model output. The backend changes above remain required.

## Follow-up: mind-map and generated PPT sources all showing “1”

The frontend numbers evidence locations once across each complete mind map or presentation deck, reuses numbers for repeated IDs/aliases, and keeps the same labels when switching slides, navigating, collapsing or drilling into branches. Slide, table and chart citations share the deck-wide numbering. Different blocks, pages, source revisions, code ranges and attachment pages remain distinct.

The user reports seeing only “1” in every mind-map node, including “Pop-up decision test” in “Coffee Shop Market Research”, and has now confirmed the same symptom in generated PPT sources. **Issue #2 applies to both mind maps and generated presentations.** The specific saved map and deck have not been read: the configured test account was rejected by beta sign-in, and no authenticated user browser was accessed. The backend source exposes a shared cause for this symptom (see below), but the saved artifacts must still be inspected to confirm their actual citation IDs.

For backend verification, inspect both the map's per-node `sourceIds` and the deck's per-slide `sourceIds`, `table.sourceIds` and `chart.items[].sourceId`, resolving them against the authorized source envelope. When summaries or slide claims depend on different passages, generation must return their actual block/cell/media reference IDs rather than substituting the document's page-root ID everywhere. A map or deck that repeatedly cites one page-level ID correctly displays only one number; assigning different numbers solely by node or slide would fabricate different evidence.

Preserve repeated IDs for genuinely shared evidence. Do not generate display numbers in model output or infer citations solely from node/slide titles. Cover distinct and repeated passages in both output types, plus artifacts that legitimately cite one common source. Existing maps and decks containing only page-level citations may need user-initiated regeneration after the backend fix.

### Confirmed backend code path — 2026-12-04

Inspected Cloud Premium main commit `1a3dca668e9838a34610ba727c9ebad5e29de88a` through read-only GitHub API calls. This identifies the code behavior, not the deployed beta revision or the contents of the user's saved artifact.

1. [`source/document.rs:91`](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/blob/1a3dca668e9838a34610ba727c9ebad5e29de88a/libs/appflowy-cloud-ai/src/biz/presentation/source/document.rs#L91) constructs a native root with nested blocks, then returns `blocks: vec![root]`. The full envelope contains distinct block references.
2. [`source/model_input.rs:15`](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/blob/1a3dca668e9838a34610ba727c9ebad5e29de88a/libs/appflowy-presentation/src/source/model_input.rs#L15) collects ordinary document citations from top-level roots only. It pairs those IDs with the entire exported page text and filters ordinary descendant document references out of the model input (lines 48–58).
3. [`prompt.rs:439`](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/blob/1a3dca668e9838a34610ba727c9ebad5e29de88a/libs/appflowy-presentation/src/prompt.rs#L439) adds the `sources.plain_text.v1` instruction directing the model to cite the complete document using those IDs. This affects mind maps and slides through `source.model_input()`.
4. [`validation.rs:135`](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/blob/1a3dca668e9838a34610ba727c9ebad5e29de88a/libs/appflowy-presentation/src/validation.rs#L135) checks that node references belong to the authorized envelope. Reusing the root ID is valid under that check, so distinct summaries sharing it are accepted.

For an ordinary single-page document without separately retained numeric/media/code evidence, this path supplies one usable whole-document citation even when the page contains several distinct passages. That is sufficient to reproduce the all-“1” display without any per-node or per-slide counter reset.

### Required backend correction

- Keep the compact plain-text representation, but provide an unambiguous mapping from each citeable passage to its canonical block/section reference. A passage list containing text and source IDs is sufficient; raw CRDT data and rich-text styling are unnecessary.
- Preserve the descendant references corresponding to those passages in the model input for both `mindmap` and `slides` tasks. Adding IDs without locating them in the text is insufficient. Preserve slide, table and chart passage references through validation, artifact storage and scene construction.
- Update the injected `sources.plain_text.v1` instruction and its version/checksum so ordinary claims cite their supporting passage IDs. Reserve the page-root reference for document-level claims. A custom system prompt alone cannot recover references stripped out of the input.
- Keep permission, revision and citation-membership validation. Do not reject a shared ID merely because it appears on several nodes or slides: repeated evidence is legitimate.
- Ensure saved-result reuse keys account for the changed source-input/prompt contract. The current frontend cannot repair passage associations absent from an already-saved artifact; affected old maps and decks need regeneration after the fix, with explicit user action rather than a background paid request.

### Concrete regression case

Prepare a native document with one root and two child passages: one supporting “Pop-up decision test”, another supporting “30-day validation”. Assert that the model input contains both passage texts with their distinct canonical IDs and that the ordinary references survive filtering. Use a deterministic model response with node A citing the first passage, node B citing the second, and node C reusing the first. The resulting labels must be **1, 2, 1** (or **2, 3, 2** if a preceding root node already cites the title), including after drill-down and fullscreen. Clicking the first and second citations must navigate to different original blocks; the repeated first citation must navigate to the same block as before. Also cover nested headings, repeated text in distinct blocks, and old whole-document-only saved maps.

Repeat the regression for a generated PPT: slide A cites the first passage, slide B cites the second, and slide C reuses the first. Expect deck-wide labels **1, 2, 1**, not **1, 1, 1** or a new number per slide. Include table and chart references and alternate IDs for the same evidence location. Verify labels and navigation after changing slides, reopening the saved deck and entering presentation mode. Inspect persisted plan/scene references to ensure the passage IDs survive; test both fresh generation and regeneration. Keep the case where every slide legitimately cites the same evidence and should still show **1** throughout.

## Follow-up: imported-template text/table overlap and duplicate page numbers

Reported 2026-12-04 after importing `/Users/anniew/Downloads/McKinsey_Style_Market_Research_Example.pptx`. The generated “Coffee Shop Market Research” slide 5, “Illustrative prices frame the proposed $3.80 latte”, shows generated competitor text in three cards with a native table drawn over those cards. Two page numbers, both “5”, also appear.

### Evidence and verification boundary

- Inspected the supplied PPTX's XML without modifying the file. It contains six slides. Original slide 2 has the three-card layout and no table; slide 4 has a separate competitive-landscape table layout. These are distinct layouts in the input, not the combined layout shown in the screenshot.
- Normalized to the renderer's 1280 × 720 canvas, slide 2's card text boxes have `(x, y, width, height)` values approximately `(76.8, 271.7, 328.3, 374.4)`, `(475.8, 271.7, 328.3, 374.4)`, and `(874.9, 271.7, 328.3, 374.4)`. All three intersect the renderer's fixed table rectangle `(64, 280, 1152, 330)`.
- Inspected Cloud Premium main commit `ee6cf68a7eb8e3dffb04435828875daa0990d2c8` through read-only GitHub API calls. The code path below reproduces the geometry conflict and explains the screenshot. The specific saved artifact/scene and deployed beta revision have not been retrieved; backend runtime reproduction and exported-PPTX verification remain pending.

### Backend code paths

1. [`render/template.rs:111`](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/blob/ee6cf68a7eb8e3dffb04435828875daa0990d2c8/libs/appflowy-presentation/src/render/template.rs#L111) accepts ordinary shapes and pictures, but omits native PowerPoint tables and other unsupported graphic frames with a warning. The source file's native table layout is therefore not fully preserved as reusable table geometry.
2. [`render/scene.rs:271`](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/blob/ee6cf68a7eb8e3dffb04435828875daa0990d2c8/libs/appflowy-presentation/src/render/scene.rs#L271) emits the selected template's text slots, filled from `template_content` or generated content fields, along with its shapes/artwork. These are newly filled template text boxes, not necessarily unchanged sample text from the original file.
3. [`render/scene.rs:344`](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/blob/ee6cf68a7eb8e3dffb04435828875daa0990d2c8/libs/appflowy-presentation/src/render/scene.rs#L344) then calls `append_exhibits` without clearing or reserving space among those template elements. [`append_exhibits:587`](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/blob/ee6cf68a7eb8e3dffb04435828875daa0990d2c8/libs/appflowy-presentation/src/render/scene.rs#L587) places a table/chart at the fixed body rectangle. The existing split-layout branch requires source images as well as a table/chart, so it does not protect the template-plus-table case without images.
4. [`render/scene.rs:382`](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/blob/ee6cf68a7eb8e3dffb04435828875daa0990d2c8/libs/appflowy-presentation/src/render/scene.rs#L382) always appends `slide-number`, even when a populated template text slot already supplies a page number.
5. Web's `src/components/presentation/ServerSlideCanvas.tsx` renders the server's `slide.elements` with their supplied absolute bounds. It does not independently generate the extra competitor cards or table.

### Required backend correction

- Choose a compatible content layout before composing the scene. Place tables/charts into supported template exhibit regions; if the imported layout cannot accommodate them, use a clean fallback layout rather than adding an exhibit over populated cards.
- Preserve editable table data, required rows/columns, source references and the selected theme. Do not fix the overlap by silently dropping evidence or hiding a table. Classify omitted native-table geometry explicitly so it cannot be treated as a fully supported reusable exhibit layout.
- Give page numbering one owner. Recognize and replace/suppress a template page-number slot when using the renderer's number, or use that slot and omit the extra number. Preserve legitimate source footnotes and branding.
- Validate collisions between competing content regions. Intentional backgrounds behind text are not errors. Long text, tables, charts and source images need fit checks before the scene is accepted.
- Apply the correction to the common scene/export path. A Web-only z-index, clipping or element-hiding workaround would mask the defective scene and could leave PPTX export inconsistent.

### Backend regression cases

| Case | Expected result |
| --- | --- |
| Supplied three-card template + generated competitor table, no source images | Compatible table region or clean fallback; no competing card text underneath |
| Same template + chart | No chart/text overlap |
| Native-table template imported from the supplied file | Table geometry preserved when supported, otherwise explicit incompatibility and safe fallback |
| Template text only, no exhibit | Card layout and generated text remain intact |
| Table/chart + source images | Existing split-layout behavior stays usable without overlapping regions |
| Template already has a page-number slot | Exactly one current slide number |
| Template has no page-number slot | Renderer supplies exactly one slide number |
| Long labels and the complete four-row competitor table | Text fits; all required data remains present and editable |
| Preview and exported PPTX | Matching layout and content, with no duplicate body text or page numbers |

Use deterministic generated plans and the supplied template geometry to reproduce the issue without a live model call. Assert scene element roles/bounds and retained data, then render and inspect both preview and exported PPTX. Record the saved artifact's selected `template_slide_id`, `template_content`, table/chart and emitted element bounds when validating the user's original case.
