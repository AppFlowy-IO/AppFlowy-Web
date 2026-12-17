# AppFlowy Web agent instructions and document-embed memory

Last consolidated: 2026-11-02. Source: the user's callout, PDF Embed, File, Image, and Google Drive work, plus related review feedback in this conversation.

This is a regression checklist and record of user expectations, not a claim that every item is already implemented or verified. Newer explicit user instructions take precedence.

## Required workflow for every document-embed task

1. Read this entire file before planning or changing a document embed, media block, caption, upload picker, block menu, or shared editor control. Re-read the relevant sections before final verification.
2. Identify the applicable historical issues below and use them as acceptance criteria. Check shared-component impact beyond the block being edited.
3. Inspect the Flutter implementation and its relevant tests first when porting a feature. Port the behavior and test scenarios into the Web architecture; do not merely reproduce screenshots. Inventory related shared account/error tests as well as block-named tests, record the Flutter-to-Web test mapping, and identify native-only adaptations and untested provider boundaries before claiming parity.
   - Every revamped block must remain compatible and properly displayed in Flutter. Verify Web → Flutter → Web saved-data round trips with the real readers/writers and native widget, including affected creation/editing/API paths, defaults and layout. Follow the revamp skill’s Flutter compatibility checklist; distinguish native rendering, native playback and live Cloud sync, and report any unverified boundary.
4. Use Figma MCP for supplied design frames. Read the applicable Figma skill before using its tools. Match the supplied frame and latest desktop screenshots in spacing, dimensions, typography, icons, colors, hover, focus, selection, and error states.
5. Use a separate git worktree for a new task. Preserve unrelated changes. If a new worktree's base does not yet contain this file, copy this memory into its root before implementation. Do not overwrite newer or additional instructions.
6. Follow React best practices and relevant Flutter guidance. Review effects, subscriptions, cleanup, async races, controlled inputs, read-only behavior, and shared component consumers.
7. Add meaningful regression coverage for the reported failure. Exercise real interactions in the editor, not only isolated mocks or input `.fill()`. Run relevant tests, type checks, and lint; report what was actually verified.
8. Keep the local app available for user testing with the correct worktree and environment. Restart after environment changes. Verify the served source and URL instead of assuming the browser is using the new code.
9. When a new issue or correction is reported, update this ledger in the task worktree. Keep the local main-checkout copy current when it exists, preserving other instructions, so subsequent worktrees inherit the learning.
10. Do not treat historical requests to submit a PR as authorization to submit every future task. Follow the current task's authorization.

## Linked Grid tabs in older documents

- In a block with only `view_id`, reopen the primary view and its direct database tabs in Folder order. An explicit `view_ids` list controls its own block, even when another block references the same primary.
- Opening the document preserves the stored block. Adding a tab from a historical nested tab keeps that child in place, creates the new tab beside the primary, and saves the complete tab list with its legacy primary ID.

## Rapid caret movement in the editor (2026-12-15)

- Y01. After clicking inside a paragraph, press Home and immediately move right. Test End followed by Left as well. Slate can still hold the clicked position while the browser caret has moved. Check where the text lands and keep the adjacent paragraph unchanged.

## Slash menu keyboard input

On iPad Safari, the slash keydown can arrive before the editor receives the character. Open the menu after Slate inserts the trigger so the first search is empty. Cover this event order when changing editor panels.



## Row pages in Search and Recent pages (2026-12-14)

- Check the header immediately after clicking a recent row or a subpage inside it. Its path should match a reload. The virtual Shared with me space can contain the row in the sidebar. Use the row's `extra.row_document.source.database_view_id` for its breadcrumb in both the list and the header.
- The Folder name can be empty, stale, or the document ID. Use the primary-cell title for visible recent rows and keep the document ID as the navigation target.

## Opening cached row bodies offline

- F-03 (2026-12-06). After reading an authored row body online, returning to the grid and reopening the row while offline must show its persisted body. Exercise a fresh grid mount so the test reads the local cache. A missing body or an empty local placeholder can show an offline read message. First-body creation requires an online, authoritative missing-record response.

## Emoji in document text (2026-12-15)

- Y03. An SVG-only emoji subset can load and reserve space for ✅ while painting nothing in Chromium. Check rendered pixels with and without an installed Noto Color Emoji font when changing how the site loads fonts.

## Browser automation preference — mandatory

- Never inspect, attach to, or automate the user's everyday Chrome browser, its tabs, or its personal profiles. This applies to Chrome DevTools MCP, Chrome/browser plugins, computer-use tools, AppleScript, CDP, and any other automation route.
- Use a dedicated Chrome for Testing instance with an isolated temporary profile for browser debugging and testing. Verify the executable and profile isolation before using browser tools. Do not use `--autoConnect` or reuse a personal Chrome user-data directory.
- The configured Chrome DevTools MCP uses the Chrome for Testing executable under `~/Library/Caches/ms-playwright/chromium-1208/` with `--isolated`. If that executable is unavailable, locate or install a dedicated testing browser; never fall back to the user's everyday Chrome.
- Existing Codex sessions may still have the old `--autoConnect` MCP process loaded. Do not call its browser tools until it has been restarted with the isolated configuration. Do not enumerate personal browser tabs to verify isolation.
- These preferences apply across projects, including when a skill suggests reusing an existing Chrome session. If isolation cannot be established, report the blocker instead of accessing the user's browser.

## OAuth signup restriction messages (2026-11-17)

- GoTrue wraps signup-whitelist hook rejections in `access_denied` with an empty `error_code`. Resolve the exact reviewed whitelist diagnostic through the shared error catalog; do not display a generic `Error -1` or infer whitelist rejection from every OAuth denial.
- Preserve specific provider codes, HTTP status and support diagnostics, and keep arbitrary or extended diagnostics out of the UI. Retain the callback error identity so late localized catalog responses can update an open login dialog.
- Admin's email-domain blocking and signup whitelist are independent. The `Enable Signup Whitelist` control follows the blocked-domains card in Users → Settings; verify the actual local database flag when investigating.

## Database Text property paste (reported 2026-11-06)

- Pasting a standard AppFlowy page link into a row's Text property should create a page mention. The row title shares this paste handler and needs coverage too.
- Desktop widget tests and Web Slate/React paste-and-save tests reproduced the current gap: both save the full URL with `href`, without `mention`. Ordinary URL paste and copying existing rich mentions already have separate coverage.
- Fixes prepared in the Desktop and Web task worktrees recognize same-workspace page/block targets before generic URL insertion, using the existing cell insertion/save path. Preserve host/workspace boundaries, external links, selected-text linking, plain-text paste, and typing beside a mention; check persisted attributes as well as appearance.
- Database-row (`?r=`) and selected-tab (`?v=`) links need their separate target/title resolution. Keep those URLs intact in the page-only conversion path.
- Browser theme cases must mount the real `AppTheme` provider and assert `data-dark-mode`; setting a dark browser preference alone does not activate AppFlowy's semantic tokens. Browser regression data belongs to an isolated Yjs/Storage fixture, without a live account or Cloud round trip.
- These findings establish a missing conversion in the rich-text cell handlers, rather than a proven regression from previously working automatic conversion. Integration of the prepared fixes is pending.
- PR #719 follow-up (2026-11-15): seed pasted page mentions with the copied URL as their stored fallback title. Rejected, missing, empty, or unconfigured metadata must not persist the default new-page name; preserve page/block IDs and verify save/reopen in both Text properties and row titles. A resolved page name still takes precedence. Browser coverage must exercise metadata failure, fixture reload, further edits, and recovery with real Slate/Yjs and a mocked metadata boundary.

## Collaborator cursor labels (2026-12-06)

- A long collaborator name above a caret on the second paragraph covered the end of the first paragraph during simultaneous typing. Keep the name available on hover or keyboard focus of the cursor marker, and keep editable text available for pointer selection.
- On hover or keyboard focus, show the original compact name popup above the caret. Match its background to the collaborator’s cursor color and its text to the theme. Allow long names to wrap at the viewport edge.
- Check collapsed and expanded selections in the real editor with remote awareness. Typing on the adjacent line and inspecting the name must preserve the text geometry.

## Grid select options and the error page (AppFlowy #9083, checked 2026-12-06)

- On the reported Web 0.19.11 and Cloud 0.19.6 images, leaving Board open preserved both select option lists during the observed idle period. Removing only the SingleSelect and MultiSelect `content` keys through a separate synced client left the unfiltered Grid usable. The two cells were blank, the unaffected Status chip still appeared, and Cloud retained the row’s option IDs. Check both a warm tab and a fresh browser profile.
- A Grid filtered to an option whose definition was removed showed its headers and no matching rows. The row returned when the option was restored. With a filter on the unaffected Status instead, an offline tab could rename the affected field while a second client restored its options. After reconnecting, the server held both the new field name and the restored options. Both Web 0.19.11 and current main passed these checks.
- Web 0.19.11 could mask a Grid rendering exception. Its inline fallback called a React hook as a plain function, causing error #321 and replacing the page. Web PR #673 fixed that in 0.19.27. The issue branch replaces the outer fallback’s literal component name, shows a recognized React error number, and lets users copy the underlying diagnostic from either boundary.
- Reproduced on the reported Web 0.19.11 image and on main with ordinary select edits delivered before an earlier edit by the same collaborator. Yjs integrates the two old values’ deletions while their replacement strings are pending. A manifest reply or an HTTP full sync from that tab erased both values on a healthy replica. IndexedDB’s ordinary update event saved only the deletions, so reloading could lose the pending replacements as well. The original incident’s update and restoration method are unavailable.
- Preserve pending bytes across reopen. Request the missing updates before uploading a database snapshot, retain independent local edits, and let an intentional deletion sync once complete. The Board-to-Grid scenario in `board-always-renders.feature` checks blank chips and the unaffected Status, a reload during the gap, an ordinary field rename, both option lists on the receiving replica and Cloud, the stored row IDs, and recovery after a second reload.

## Collaboration branch identity

- Regression checked 2026-11-09: missing remote collab-version metadata is no evidence of a branch
  change. Preserve the known Y.Doc version, local cache, and pending outbox edits. Only a concrete
  differing version may trigger history recovery.
- Sibling-tab edits can be broadcast before server acceptance. An unversioned peer update must not
  enter a known restored branch; retain local state until authoritative catch-up arrives.
- Cover versionless Update and Manifest delivery over WebSocket and BroadcastChannel with queued
  edits before and after the message. Assert that uploads retain the version and both edits reach
  a server replica, without cache reopening, outbox discard, or document destruction.

## Narrow grid dates (2026-12-15)

- Y08. Check a range with times in a 149 px Date column. Keep the complete value available on hover and when copying, including for readers. A wrapping column should still show the full text inline.

## Formula date precision

- Regression checked 2026-11-09: explicit hour, minute, and second arithmetic in `dateAdd` and
  `dateSubtract` must produce time-enabled values, including when the input is date-only. Otherwise
  calendar-day comparisons and `unique()` erase intentional differences within the same day.
- Calendar-unit shifts preserve the input's time setting. Cover both arithmetic directions, range
  endpoints, ordering, equality, and deduplication without removing date-only comparison behavior.

## AI meeting notes-first flag (reported 2026-11-26)

- Desktop's MeetingPageCreator and `/AI Meeting Notes` set `show_notes_directly: true` and never clear it. On desktop it only replaces the welcome screen; Summary and Transcript tabs remain available.
- Web hid the tabs and pinned Notes for that flag, so desktop-recorded meetings opened as a title and an empty Notes placeholder. The report blamed "Move to" another space, but the server move is folder-only and leaves the document unchanged.
- Keep tabs visible for the flag. Cover recorded, read-only and notes-only desktop meetings with the real editor fixture, including the first painted tab.
- `selected_tab_index` is a position in Flutter's tabs: Summary once its section has any child block, Notes always, and Transcript once the transcript or summary has content. Every Web reader and writer (tab clicks, imports, summary references) uses `getFlutterTabKeys`; Web's tab for generating a first summary is never stored. Work running in the editor counts toward the tab it fills, as in Flutter.
- Create Summary and Transcript sections without child blocks, like Flutter's `aiMeetingNode()`; only Notes starts with an empty paragraph. A placeholder paragraph makes desktop show an empty Summary tab and shifts every stored index. Viewing a desktop meeting on Web must not add child blocks.
- Web-created Google Calendar meeting pages match Flutter's MeetingPageCreator: `show_notes_directly: true` and childless Summary/Transcript. With `false`, desktop hid their attendee notes behind its welcome screen.

## Web live meeting reminders and recording (2026-12-07)

- Keep Google Calendar meeting polling, reminder notifications and live microphone/tab capture disabled in the Web application. Server-enabled AI Transcript file and URL imports and previously saved meeting sections still work.
- Reproduced with a connected test calendar and local Cloud. With no private space, “Start transcribing” sent a request to `/v2/space` without `space_icon` or `space_icon_color`. Cloud returned HTTP 400 for the missing icon. Sending both fields as empty strings created the private notes page and the saved transcript reopened.
- Dismissing a reminder and reloading within 90 seconds of the start showed the same occurrence again. Remember dismissals across reload per signed-in user, workspace and occurrence. A rescheduled event can remind again.
- Exercise both the production app with meetings enabled on the server and the isolated component fixture. The production app must make zero calendar-event and live recording requests. The component fixture exercises the paused workflow with simulated providers; the Cloud-backed editor test checks the real private-space payload.
- A summary citation carries the saved transcript paragraph ID in `reference.blockIds`. Exercise the numbered badge and the highlighted source. For summary retries, return the error and success from `/api/ai/{workspace}/v2/complete/stream`, keep the previous summary on error and check the replacement after reload.
- Verify the audio in outgoing PCM frames. Microphone-only carries the microphone signal. Sharing a meeting tab adds its audio, and muting the tab leaves the microphone audible. In a native macOS test, Chrome for Testing 145.0.7632.6 crashed on stopping a tab share, also with two plain localhost pages. Chrome for Testing 153.0.8010.12 released the share cleanly.
- In a recording demo, show the recognized words in the actual meeting document’s Transcript tab. Verify Cloud stored the spoken text, reopen the document, and keep the saved paragraphs visible long enough to read.
- Settings → Connections shows “Can read calendar events” for a connected Calendar account. The reminder service clears expired dismissals on its existing poll, including when offline or when another workspace starts before expiry. A valid dismissal still applies only to its original user and workspace.

## Dashboard chart drill-down (2026-12-14)

- Scrolling from Calendar or Up next to Platform share can dismiss the sticky calendar header after the pointer moves. Click the named donut slice at its arc midpoint relative to the SVG path, accounting for the plot margin Recharts adds to the sector center. A saved viewport coordinate can miss the ring even after a successful hit test.
- In the content calendar scenario, publish the calendar event, check Up next, then click Instagram once and verify all four posts in the drill-down and saved view. Preserve the training log phone scenario where the first tap shows a tooltip and the second opens the rows.

## Linked Dashboard of an existing dashboard (reported 2026-11-27)

- `/Linked Dashboard` listed only databases and always created an empty dashboard view. Picking the database of an existing dashboard inserted a blank "View of <database>" in Edit mode instead of its widgets. Desktop behaves the same (`resolve_linked_view_layout_deps` seeds an empty dashboard); its port is pending.
- The user chose a copy: the picker lists each database's dashboards beneath it (expanded; a matching database name keeps them in search). Picking one creates the block's own dashboard through the Duplicate-block path (`duplicate: true`): the same widgets, rows, widths and global filters, with its own copies of dashboard-owned widget views. Widgets show the same views and rows; arranging either dashboard afterwards leaves the other unchanged. The copy opens in View mode. Picking the database still starts an empty dashboard.
- Never point a block at the original dashboard instead: deleting a database block trashes its view or that view's database container (`resolveDatabaseBlockDeletionTarget`).
- Review follow-up (2026-11-28): picks are handled one at a time (`linkingRef`); a second pick had started a second copy that no block showed. The dashboard goes into the slash block captured before the copy (`captureBlockCreationTarget`), as other layouts do, not wherever the cursor is when it finishes; if that block is gone, the new dashboard was deleted (changed on 2026-12-09 for the loading block, below). For the other linked layouts the picker stays open while the view is created.
- Loading block (reported on Desktop and ported 2026-12-09): a copy is a request per owned widget view, and the document showed nothing while it ran. A pick in `/Linked Dashboard` now closes the picker at once and puts a loading block where `/` was typed (`insertDatabaseBlockWithLoading`); the dashboard fills that same block. A picker opened again during a copy stays open when the copy ends.
- The loading block is saved exactly as Desktop saves its own: `{ parent_id, is_loading: true }`, with no `database_id` and no view ids, so neither client looks for a view to recover and each shows the other's block as loading. The finished block is the usual database block data without `is_loading`; Desktop ends its own with `is_loading: false`. Not run: a block made on one client opened on the other while it loads.
- The loading block is one undo step. Filling it in is no step (`PLACEHOLDER_SETTLED`, shared with a duplicated block's placeholder): undo removes the block and redo brings back the finished dashboard. A failed creation removes the block, puts the paragraph back and leaves no step. Only Linked Dashboard does this: the other linked layouts keep the atomic creation path.
- Loading block gone when the copy ends (2026-12-09; the user chose to match Desktop once AppFlowy-Premium#1649 was merged): undone or deleted, the dashboard is still put where it was asked for, the loading block's parent and index (`putWhereLoadingBlockWas`), with no error toast and no deletion of the copy. That block is an undo step of its own, and redo steps that would bring the loading block back are dropped. After an undo of the loading block the dashboard sits above the paragraph the undo put back. An undo of the user's own deletion of the loading block brings that block back showing the dashboard: a `stack-item-popped` listener fills it. Do not go back to deleting the copy and reporting an error.
- The copy is deleted only when the document has no place for its block: without a toast when the block that held the loading block is gone too (Desktop inserts nothing and keeps the view), and with the "no longer editable" toast when the editor can no longer be written to (Desktop reports nothing). `captureBlockCreationTarget` tells the two apart with `assertEditable`.
- Known limits: closing the tab, leaving the page or losing edit access during the copy leaves the loading block in the document, as on Desktop and as a duplicated block's placeholder.
- Open (2026-12-09): undoing the dashboard block that was put in for a deleted loading block trashes its view after the 1.5 s grace of `handleDatabaseBlockLifecycle`, as for any removed database block. A second undo, more than 1.5 s later, brings the loading block back with that view and restores it from Trash; in 2 of 5 runs the block kept showing "This referenced database is in Trash" although the restore request had succeeded. Deleting a finished dashboard block, waiting and undoing showed the dashboard in 5 of 5 runs. The cause is not established: check `useDatabaseDeletionStatus` (a mount probe that reads the trash list before the restore is answered, and a confirmed `inTrash` that a failed view refresh never clears) before changing the insertion code.
- Flutter-to-Web tests: `database_block_loading_insertion_test.dart` → `loading-database-block.test.ts` (real Slate and Yjs editor with history); the last scenario of `dashboard_linked_existing_cloud.feature` → "Linking an existing dashboard copies the views its widgets own" in `dashboard-linked-existing.feature` (a new Gallery, a new Table and the database's own Grid; the loading block; the same block showing the copy; title, kind of view and rows of each widget). The scenario holds the create-view request until the loading block was seen, and fails at that step on `main`. Desktop's 'an undo while the database is made takes the loading block away' and 'the block is put where it was asked for when the loading block was deleted' → the tests under 'a loading block that is gone when its database is made', and the scenario "A linked dashboard still arrives when its loading block was undone", which fails on the earlier rule with the error toast and no dashboard.
- Browser tests of undo here: after a pick the keyboard focus is on the page body and the editor has no selection, so Cmd/Ctrl+Z reaches the editor only after a click in the document; click the loading block, never a finished dashboard (that opens it). Playwright's Desktop Chrome reports a Windows user agent: redo is `Control+Shift+z`, not `Meta+Shift+z`.
- A dashboard makes a widget's view when the widget scrolls into sight: scroll to a widget before asserting what it renders. The dashboard fixture's `fieldIds` has no primary field: read row titles from the primary cell.
- Coverage: `linked-database-options.test.ts`, `SlashPanel.creation.test.tsx`, and `dashboard-linked-existing.feature` (both `dashboard-bdd` shards): the copy with listing, View mode, server round trip, reload and a separate arrangement; a picked database still starting empty; a `/dashboard` dashboard from another document; own copies of owned widget views. With the copy turned off (`duplicate: false`) its three copy scenarios fail.
- An embedded dashboard uses the surrounding document background in both themes, as on Desktop. In dark mode this also matches a linked grid. `linked-dashboard-theme.spec.ts` checks the empty and populated dashboard against the document and checks the full-page dashboard against its own canvas token in each theme.
- Reopening a document with a saved, empty dashboard shows it in View mode. Choosing Edit still works. A newly created dashboard opens in Edit mode on its first visit, and an empty standalone dashboard also opens in Edit mode.
- Copying a dashboard that owns a chart (reported 2026-12-10). On the hosted service it showed only "This request isn't valid." and undid the copy. The service refuses a new chart that has no id of the client's; local and CI servers accept one, so no test saw it. `createDatabaseView` (`page-api.ts`) now sends an id for a chart. The server can also answer RetryLater while it saves the view copied just before, so the same request is sent again (`executeRetryLaterRequest`); the id makes that safe. Charts only: tabs and widgets are duplicated through the default-view endpoint, which already sends ids, and a Form with an id would get a second view.
- A dashboard that could not be copied names the widget that stopped it (`DashboardWidgetCopyError`) and shows the server's error code, with a button that copies the server's own words (`notifyViewCreationError`). `application/errors/README.md` keeps those words out of toasts. Cloud sends its general wording along with a refusal, so a public message does not mean that the refusal is explained: the reason `REQUEST_PROBLEM` is the general one.
- Coverage: `page-api.test.ts`, `dashboard-owned-view-ops.test.ts`, `notify-view-creation-error.test.ts`, and two chart scenarios in `dashboard-linked-existing.feature`, which answer as the hosted service does. On the hosted test environment a dashboard with a chart was linked, the retry ran once, and the copy was still there after a reload.

## Removing your own access from "Shared with me" (reported 2026-12-02)

- Report: a member chose "Remove your own access" on a private space listed under "Shared with me". Web showed "Access removed successfully" and the entry stayed, also after a reload. Web did what it should; the server answered OK and changed nothing when the access came from a workspace group or a space roster. Fixed by AppFlowy-Cloud-Premium#1743. Web's behaviour did not change.
- An OK answer from `revoke-access` proves nothing. Check the sidebar after the removal and again after a reload, and open the page by its link.
- Coverage: `shared-with-me-own-removal.feature`, in `space-permissions-bdd`: a page and a private space, each shared with the member's group. With the removal request answered OK and never sent to the server, both scenarios fail at "the sidebar no longer lists".
- The feature is tagged `@cloud-own-removal` and runs only with `RUN_CLOUD_OWN_REMOVAL=1`. CI's Cloud image (`latest-amd64`) is published on release and was still 0.22.18, without #1743, on 2026-12-05. Remove the tag and its entry in `playwright.bdd.config.ts` once the image includes it.
- `share-group-invite.feature` is in no CI group. Its steps file also holds the steps of the feature above. `ShareViewItem.test.tsx` mocks the server: it checks that the request is sent and the outline refreshed, not that the entry goes away.

## Pages missing after Move to (Web #692, checked 2026-12-05)

- On Web 0.22.0, both the page-header and sidebar three-dot menus moved a document to the selected parent. After reload, a fresh browser session read that parent from the server and opened the same page with its original text. The move changes the folder tree. Opening the destination document shows no inline subpage link.
- A moved child appeared under its expanded destination, then disappeared when another page was created in the same space. The new page's depth-zero navigation response listed the destination with `has_children: true` and an empty child list. `mergeNavigationView` discarded the known child when the destination had been populated by the full outline and was absent from `loadedViewIds`. The sidebar still showed the destination as expanded. Collapsing and expanding it restored the row. Cover the expanded branch through the sibling page creation as well as after reload.
- The fix preserves known children when navigation omits their list, honors an explicit empty list, and gives rows named elsewhere in the response their returned location. The sidebar scenario in `move-page.spec.ts` exercises the three-dot menu, a sibling creation while the optional subtree read is unavailable, and reopening the original text after reload.
- In the original picker, clicking a space name selected it. Searching for a page whose ancestors had different names hid every result, yet Move still sent the selected space's ID. Search now matches page titles throughout the loaded outline and shows the parent path for each match. The picker clears the selection when the search changes or its branch collapses. Move requires a visible, eligible destination.
- The page-header scenario in `move-page.spec.ts` searches with mixed case, hides a selected page with another query and by collapsing its space, checks the actual move request, and reopens the saved document. `move-page-destinations.test.ts` covers matching titles in different spaces, deep branches that need loading, and shared pages. A shared page appears under either browsed branch and once in search. The source and its descendants stay excluded under every alias.
- The before-and-after recording on PR #757 starts Meeting minutes in Inbox. After searching for Research archive, the original picker sends General as the parent. The fixed picker sends Research archive once selected. Both recordings reload the page and check its breadcrumb. The sidebar comparison uses the same unavailable child-list request on both builds.
- The report gives AppFlowy 0.14.11 and leaves the Web build unspecified. The relevant picker, move handler and navigation merge match in Web 0.20.1, tagged on the report date, and 0.22.0.

## Row duplication relation regressions

- Re-read the activated source cell and its membership after related database or row hydration. A newer edit or undo must prevent a delayed reciprocal insertion from restoring a removed link.
- Preserve canonical shared-array identity for unlimited relation edits so concurrent additions merge. Keep one-only replacement semantics and legacy on-write normalization separate.
- A duplicate's reciprocal graph belongs to its creation history group, even though ordinary relation edits skip history. Foreign row writes need an owner-specific history origin and lifecycle cleanup so unrelated target edits retain their own undo history.
- Late completion must join the original history group without consuming newer actions or discarding their redo. Cover deferred hydration, real Yjs replica merging, displacement, and undo/redo.

## Presentation setup (2026-12-04)

- Keep AI Slides out of the Share menu on documents and database rows, including when server AI is enabled (2026-12-08). Use Present → Generate AI ppt to create or reopen the current page’s deck.
- In Create presentation, “Customize your design” follows “Allow web search” directly, including when regenerating a deck or starting from a mind map. PPT uses the original document without mind-map guidance; preserve explicit user-edited story plans separately.

## Reopened decks and the saved mind map (PR #749 review, 2026-12-05)

Review findings, fixed at the user's request. Coverage: `workflow-server.test.tsx`, `story-block-notices.test.tsx`, `deck-evidence.test.ts`, `presentation-load-requests.test.ts` and `saved-story.spec.ts`. Its fixture opens a deck the way Share does with `?shared=<deck id>`.

- A deck opened from Share is shown before the studio's status has loaded. Its story stays read-only until the status arrives: saving returns without it, so “Save and regenerate” did nothing and reported nothing.
- Opening the story editor of a reopened deck reads the page's current source in the background, the same read that Save makes. A page edited since the deck was generated is then reported before the user's edits are lost (“Source changed since generation…”, Save disabled). Typing does not wait for the read, a failed read stays quiet, a newer answer from a save is never replaced by this one, and Save still reads again. Reading only at Save let the user edit a story that could not be saved.
- Second review (2026-12-05), two repairs to that read. It belongs to the open editor and is cancelled when the editor closes: answered later, it changed the source under the settings screen, which cancels a generation in progress there, so a click on “Regenerate presentation” did nothing and said nothing (`saved-story.spec.ts` holds the read and checks the generate request). It is skipped for a deck made with web search: a source read with that setting runs a web search on the server, which only Generate or Save may start. Those decks keep the check at Save.
- Third round (2026-12-05): three more findings of the second review, fixed at the user's request. They shared one cause. The studio compared a deck's source revision with whatever page read it held and called every difference “the page changed”.
  - Settings. A deck's revision covers the evidence its own settings selected: “Allow web search” and database properties, and no other option (Cloud's `preparation_identity`). The page is read for a deck under that deck's settings (`deckEvidenceOptions`), in the editor's check and at Save, and a story save sends them, so the new version keeps the settings of the evidence it is built on. Before, switching either setting and then saving a story was refused as “Document changed”. A read made under other settings, such as a generation that failed or was cancelled after the settings changed, is not compared with the deck (`comparableEvidence`).
  - Another page. Share lists the workspace's decks, and a deck names no page. For a deck opened from Share, the page's own deck list says whether it was made here (`deckBelongsToPage`, the `pageId` filter). It is asked for an editor when the story editor opens or the evidence differs, never to show the deck. A deck of another page says so in the editor and the preview and cannot be saved; the changed-page notice waits for that answer. A failed lookup counts as this page.
  - Web results. Cloud refuses to regenerate from web results older than an hour (`RESEARCH_FRESHNESS_SECONDS`; `WEB_RESULTS_LIFETIME_MS` mirrors it). Within that hour a read of the unchanged page returns the stored results and the deck's revision, so its story still saves. A deck made with web search and saved more than an hour ago opens its story editor with that explanation and Save disabled, and nothing reads the page: that read would search the web again for results that cannot match the deck's. The preview stays quiet, because the deck can still be presented, exported and regenerated. Save checks the age again. A younger version of an older deck can still be refused at Save; that message names both causes.
  - Still limited by the server. It does not say which page a deck was made from, so the notice cannot name or link that page, and it reports expired web results and a changed page under one reason (`SOURCE_REVISION_CONFLICT`). Ask for the server to expose both before making the client guess further.
- A studio opened for slides skips the saved-map read, so that a missing map cannot fail a slides open. “No map loaded” is then not “no saved map”: before the default map action may generate a paid AI map and repoint the session, the saved map is read (`loadSavedMap`), and a failed read is an error, not “none”. No production path shows the mind map in such a studio today.

## Chat answers and their sources (PR #773 review, 2026-12-10)

Review findings, fixed at the user's request. Coverage: `database-source-navigation.feature` (typing and Escape in the source panel) and the Jest tests beside the files.

- A page or row opened from an answer put the cursor in its title, so the reader's next words renamed it. No title in the side panel takes the cursor by itself (`TitleAutoFocusContext`). The panel takes the keyboard focus, and Escape closes it and returns to the source. An Escape that cancels an input method's text leaves the panel open.
- One panel on the right at a time. "Add to page" closes the source panel, and opening a source closes that drawer. A page in the source panel offers no comments, because they open in the same place; "Open as page" has them.
- The panel has its own tab and row (`usePanelSearch`), and the URL stays the chat's. "Open as page" opens what the panel shows. Choosing the same source again returns to what it cites.
- A database can appear as several linked views under a document (2026-12-13). When an answer cites Rust developers and React developers, show each linked title unless a cited view supplies a readable database container. In that case show the container title and name the tabs in its menu. Keep a route per (view, row) even for the same row in two views. Cover both the inline labels and the menu in `message-sources.test.tsx`.
- The check that offers more sources must not hold up a question. When it fails or takes 12 seconds, the question is sent with the current sources. A server without the check answers 404. Only a failed save of newly chosen sources stops the question.
- Applying Markdown to an answer replaces its text without redrawing it, so redraw in the same layout effect. Keying the editor by citation names rebuilt every cited answer and made the page jump.
- A saved answer can switch from Markdown pipes to box drawing halfway through a table. In the Delivery Work Items answer this printed three rows as text and lost the second initiative. Repair matching rows inside `AnswerMd` for saved and streaming replies. Preserve fenced examples and the original message. Exercise the real editor in `answer-table.test.tsx`, since a mocked parser misses the dropped heading. If a missing divider and short fragments make alignment ambiguous, preserve the lines in order as paragraphs so a value cannot appear under the wrong column.
- After a fenced code example with CRLF endings, resume table repair and citation labels. Preserve the example and the original line endings. Check both backtick and tilde fences.
- Some saved answers repeat a citation as `[M18][S:M18]`. Render one label for the known alias. Preserve unknown or unused aliases, links, escapes and code examples (`citation-markdown.test.ts`, 2026-12-13).
- Reading the sources again keeps the last scope on screen. Without it, opening the source picker hid the starter questions.
- A tick in the source picker is saved after half a second, and the saved sources change only once the server has answered. Keep the reader's latest choice on screen until its own save ends (`unsavedChoice`). The save of an earlier tick unticked a newer page, and the next tick then saved without it. Coverage: `unsaved-sources.test.tsx`.
- A server without source modes finds nothing in a database chosen as a source. There, the picker offers pages only, and a saved database no longer counts.
- A sent question leaves the message box as soon as the chat shows it, so the words typed next start a new question. It used to stay until the server had saved it, and those words joined it. If it is not saved, it returns to the box, above anything typed since. Enter that accepts an input method's text does not send. Coverage: `chat-composer-lifecycle.test.tsx` and `chat-input.spec.ts`.
- A checkbox in an answer is a choice that the reader can tick. Ticking sends nothing: “Send selected” sends the ticked items as the next question, and they stay ticked when it is not sent. An item that the answer has checked stays as it is. The editor that draws answers ignores clicks on its checkboxes, so `AnswerChecklist` lays its own over them once the answer is finished; Desktop has the same (`AnswerCheckbox`). A question of several lines is shown with its line breaks. Coverage: `answer-checklist.test.tsx` and `public-chat-context.feature`.
- The choice between text, text with images and images only is hidden for now, at the user's request (2026-12-10): in the message box, in “Change format” under an answer and in the AI writer. The four layouts stay. To bring it back, set `IMAGE_FORMATS_ENABLED` (`format-group.tsx`) to true, and `ImageFormat.isOffered` on Desktop, where it covers phones too. Coverage: `regenerations.test.tsx`.

## AI chat @-mentions (built 2026-12-12, not released)

- Use the document's mention labels in the composer, questions and carried pages on Web and Desktop. Pages show an icon and underlined title, people show @ and their name. Keep the original @ in the saved question and its UTF-16 ranges, even where an icon takes its place. Reuse presentation only. Chat still applies the reader's own permissions and never notifies a person.
- The message box with the @ menu (`ai-chat/mentions/ChatMentionComposer.tsx`) is used only when the chat's settings say `mentions.pages` or `mentions.people`. A server without mentions leaves the field out: the chat keeps its textarea and sends the request it always sent, without a `mentions` key. Keep that path working.
- `src/components/chat/` never imports the editor. The app hands the chat its box (`ChatProps.mentionComposer`) and its pills (`ChatProps.renderQuestionMention`). Whatever reads the editor, the outline or the roster lives in `src/components/ai-chat/mentions/`.
- A question stores ids and UTF-16 ranges only (`author.meta.mentions`), and every member and guest reads the chat. Each reader's pills come from that reader's own access: the outline first, batched lookups for a member, none for a guest (a page outside a guest's outline reads "No access"), and the roster for people. A guest's card of a person has no e-mail address or description. The label the sender saw is shown only for someone who left the workspace.
- A mention notifies no one: the menu has no notification switch, and nothing calls `onPersonPicked` or `updatePageMention`.
- A send the server refuses (HTTP 400 with `mention_errors`, by position in the list sent) stores nothing. The question comes back to the box with the refused pills marked and the reason under it. A refused page carried from the last question is dropped. A toast tells of it only when the box does not mention that page too, and asks to send again only when the box marks no refusal of its own.
- The next question carries the pages of the reader's last question as mentions without a range, rebuilt from history on reload. Show the count on the Sources button and let the reader remove pages in its popover. Keep the space above the composer and the question bubble clear. Never draw a separate Context row for pages without a text range (2026-12-13).
- When the chat picker returns a database title with a tab ID, resolve the container in the reader's current outline before sending. Older questions can have the same combination. Use the same container for the inline pill, Sources, hover card, Open action and follow-up, preserving an explicitly named tab. The saved text alone cannot establish a page's identity or access. The server keeps nothing between questions.
- Review fixes (2026-12-12), to keep: wiki discovery in a Selected chat is skipped only for a question that mentions a page itself, never for pages it only carries. A person's pill never takes an e-mail address as its label: Cloud names a person with a blank name by the address, and such a person is "Anonymous". The chat's @ menu lists people by name alone for a guest or a reader whose role is not known (`MentionPanel`'s `hidePersonAddresses`); the people search still returns the addresses, which Cloud should drop for guests. A Guest role is never overridden by the owner's uid, which arrives as a rounded JSON number. A hover card opened from the keyboard takes the focus in an effect, after its own focus scope is in place, so that it also works inside the modal sources popover. The sources chip is named by the text it shows and described in words; the box with the @ menu stays a named, read-only text box while a source choice is pending; mention text on bubbles, cards and the popover keeps 4.5:1 (no tertiary grey). The chat redraws every message as the pointer moves between rows, so a question is memoized.
- Keys while the box's @ menu is open, as the user decided (2026-12-12): a plain Space, without Ctrl, Cmd or Alt, closes the menu and is typed as any space is. The '@' and what follows it stay as text, and the next '@' opens a new menu. Enter picks a highlighted item. With nothing highlighted, the same Enter closes the menu and sends, whether the menu lists results or is still loading, as Enter closes the database Text cell's menu and saves. Shift+Enter closes the chat's menu and breaks the line. The Text cell differs there: its menu stays open on Shift+Enter. Keep both as they are. Earlier, that first Enter only closed a menu that offered something. A key that belongs to an input method (`isComposing`, key code 229) is never taken: many Chinese and Japanese input methods pick a candidate with Space. The space such a key types still closes the menu once the input method has finished its text (`onDOMBeforeInput`: an `insertText` of spaces alone). A Korean input method ends a syllable with Space, and that key, reported as key code 229, also types the space; review found the menu left open there. A full-width space closes the menu too; Option+Space types a no-break space and leaves it open. The tests send the keys as Chrome and Safari are known to, not checked with a real Korean input method. Only the chat closes the menu on Space; documents and the Text cell search on across spaces. Coverage: `ChatMentionComposer.test.tsx`, which types through slate-react's `beforeinput` with the `before-input-support` shim.
- Two behaviours wait for the user's decision; keep them until then: every question that is not a starter carries the chips, a suggested follow-up and “Send selected” included; a person whose roster cannot be read is shown as the text that was sent.
- Coverage: Jest beside the files (`AIChat.mentionsFlow.test.tsx` runs the whole flow with the real parts) and `chat-question-mentions.feature`. The feature is opt-in (`pnpm test:e2e:bdd:chat-mentions`, `RUN_CHAT_QUESTION_MENTIONS=1`) until CI's Cloud image takes mentions. Its recorder scenario also needs `APPFLOWY_E2E_MODEL_RECORDER_URL`. First run in Chromium on 2026-12-12, against a local stack built from the server's mention branch: all eight scenarios pass. That run found three faults of the steps, since fixed. CI's Cloud is a hosted build, where a Free workspace holds one member, so the background grants the Pro fixture before Annie Lee joins (`grantWorkspaceProSubscription`, which needs `APPFLOWY_TEST_POSTGRES_CONTAINER`). An answer from a chat's shared evidence, which a question with mentions gets, puts the question after the evidence ("Available workspace evidence:", then "Current question:"); other answers still send one JSON object, and `readRecordedPrompt` reads both (`recorded-prompt.ts`). A page opened beside the chat loads the editor's code first, some 600 modules from a dev server, so its text gets 60 s.

- Review fixes (2026-12-13). If the editor fails or chat settings stop offering mentions, the plain box still explains a refused question. Retrying sends text alone, clears it when shown and returns it only once on failure. Preserve anything typed during the send. Shift+Enter breaks the line even with a highlighted result. Typing with the menu closed leaves the picker alone.
- A chat reads the existing workspace trash list on open and follows later updates. An older outline or lookup cannot bring a trashed page back. Access restored through a parent or group can arrive without an event for the page. Once the 30-second retry interval has passed, the next outline refresh asks the server to confirm access for a member whose pill is visible. Guests and unknown readers make no requests. Index each outline once, keep the first matching path, and follow moves and inherited privacy while the card is open.

- Review follow-up (2026-12-13). Use Anonymous for address-like names in the guest menu, saved text, sent labels and cards, as on Desktop. Refresh affected mentions when the roster changes. A late roster response cannot undo a removal. Draft icons follow cached page changes without fetching metadata.
- When settings disable only one mention kind, retry sends its label as text and keeps the other ranges. While a source choice locks a newer draft, close its open @ menu too. Exercise both transitions in `AIChat.mentionsFlow.test.tsx`.
- Database mentions (2026-12-13). Search can finish before the outline. Keep the database ID in the draft until its matching parent can be checked. Loading the outline before Send must update the target without moving the caret or changing the range. For a saved database mention, the pill falls back to its tab while access to the parent is revoked. A visible question still needs the member's access check on restoration. Verify the outgoing ID for both cases, clean up on unmount, and keep guests and unknown readers free of metadata requests.

## Publishing controls and Sites (PR #792 review, 2026-12-13)

- Cloud 0.18.10 has the batch publish, settings and unpublish routes. When both `publish-access` and the private config read return plain HTTP 404 or 405, keep management available to the signed-in workspace owner in Share and Sites. Public author data, Cloud errors and network failures never establish permission.
- Cloud 0.22.24 ignores `use_default_publish_name`. When a database is unpublished and its saved name is unavailable, send the previous Web title slug and first eight view ID characters. Keep the server default flag unless the user chose a name.
- A focus or visibility refresh during a settings save must apply the latest permissions for the publication being edited while preserving the save. After unpublishing, a failed Sites outline read must keep the other pages and homepage and recheck permissions only for remaining pages.

## CI regression history

- PR #800. Audio’s three-dot menu can start moving after Playwright first reports a stable row. Wait for the menu paper to finish entering before clicking. For Copy link to block, check menu dismissal and the exact clipboard URL for the audio block before clicking the editor and pasting its filename mention.

- PR #808 (2026-12-16). The nested row template test timed out looking for a Material UI backdrop after the editor switched to Radix. Close the nested template with its own button and check that the original document is still open before closing it. Keep the checks for the copied template body, owned grid and saved row after reload.
- The Connections fixture rejected the emoji stylesheet imported by `global.css` after successful OAuth flows. Serve that exact stylesheet locally in the fixture. Keep rejecting unexpected requests, including other requests to Google.
- The Microsoft Ubuntu feed returned 403 during Playwright setup in `database-2` and then `dashboard-bdd-2` on the next run. Neither job reached its tests. Exclude that unused feed on hosted runners before installing browser dependencies, including on a browser cache hit.
- In the multi-field AI summary test, the new column can move the type menu while Playwright waits to scroll to the option. Use `addFieldWithType` to select the mounted option. Keep the checks for a nonempty summary request and the generated text in the row.
- When a dashboard opens on a phone, the first measurement can show four widgets in two columns before the layout stacks them. Record the visible widgets after the single-column check. Off-screen widgets wait for scrolling, and the two-source limit still applies.
- A dashboard document request started and finished in the same millisecond. Sorting its end before its start kept it in the recorder forever. Count it at its start and release it before the next request, including when a fast third source really does overlap two others.

- PR #794 (2026-12-14). In the three-heading outline test, Ctrl+End was still scrolling when the test recorded the article position. The CI trace showed 63 px at measurement and 65 px before the pointer reached the outline. Wait for the editor's bottom edge to come into view before pressing Enter. Keep the checks for unchanged width, left edge and scroll position after hover.

- PR #790 (2026-12-13). Pasting a video URL immediately after the first click could reach `getBlockEntry` before Slate handled `selectionchange`. CI reported a timeout waiting for “Embed” and the trace showed `Point not found`. Read the current DOM range on paste only when both ends belong to the editable document. Without an insertion point, skip clipboard processing before starting any upload. `video.spec.ts` holds back `selectionchange` through the click, pastes with the keyboard and checks the playable embed before and after reload in both themes.

- PR #773 follow-up (2026-12-13). Both Jest failures reproduced on the tested `main` commit `82dd87776`. The mention metrics test now checks that the panel stays closed on keydown, opens when Slate inserts `+`, and reports one dismissed session. #789 moved #785's unlisted `dashboard.widget.copyFailed` to `error.widgetCopyFailed`.
- Docker stopped before the Playwright tests in `rich-text-bdd` and then `editor` on successive runs of #773 because the host's port 443 was busy. The CI proxy publishes container port 443 on host port 8443. Keep the API and upload URLs and the regular and nightly health checks on the same HTTPS origin.

- PR #773 CI follow-up (2026-12-11). “Send a typed workspace question while the parent source picker is unavailable” failed in `database-bdd` on both tries: the send button stayed disabled. CI's Cloud has no source modes, so chat settings come without `source_mode`. Only `workspace` and `inherited_parent` let a question go out without the picker's page tree. A chat saved with `full_workspace: true` asks the whole workspace too: Cloud stores false unless someone chose the workspace (`usesAutomaticWorkspaceScope`). The local Cloud sends `source_mode`, so the scenario passed locally. Coverage: `chat-composer-lifecycle.test.tsx` and `messages-handler-provider.rag-scope.test.tsx`.
- The `test` job's one Jest failure on that run, `mentionSessionMetrics.test.tsx`, has failed on `main` since #781. That PR opens a panel only after Slate inserts its trigger, and the test still expected the key to open it.

- PR #776. The Video replacement test pressed Replace while the menu was growing and released over Turn into. Wait for the menu paper to finish its entrance before clicking a row through either trigger. The replacement regression exercises a delayed transition with a held pointer click in both themes.

- PR #770 CI follow-up (2026-12-07). “retries a failed regeneration and reopens the saved summary with its source” has failed in the `editor` job since #770 added it, on `main` too: the block held two alerts and the test's `getByRole('alert')` names one. The second was “Unable to check transcription time…”. The spec turns `enable_meeting` on, the block then reads `/api/workspace/{id}/usage-and-limit`, and CI's Cloud answers 404, as a local Cloud does. A Cloud-backed spec that turns meetings on answers that route itself, as the integrations specs do. Nothing after the Retry click had run in CI before; the local run covers the retry, the reload and the source reference.

- PR #769 CI follow-up (2026-12-07). Once #755 had merged, the Connections job reached its 20-minute limit on `main` (193 of 200 cases finished) and on this PR (all 197 passed, then cancelled). `playwright.integrations.config.ts` did not ignore `audio.spec.ts`, so that job ran the audio suite a third time, about a quarter of its test time, beside the Audio job's two themes. A media suite with its own light and dark job belongs in that `testIgnore` list. Use the exact file name: `playwright.audio.config.ts` selects `audio.spec.ts` by name, so a later `audio-*.spec.ts` still runs in the Connections job until it is added to both. Check with `playwright test -c playwright.integrations.config.ts --list`.

- PR #755 CI follow-up (2026-12-07). The audio job failed in both CI runs of the PR on “six-dot: turn into Page…”, first in the light theme and then in the dark one: the block's own toolbar was visible while the editor's hover controls stayed at opacity 0. `EditorOverlay` is lazy, so a seeded fixture is ready before the hover listeners exist. A hover made before that is never seen, and the pointer does not move again. In the second run's trace the pointer moved about 0.1 s before the overlay was in the page. It is the only case that hovers for the editor's handle straight after a seeded page load; the others reach the block through the slash menu first. Wait for `hover-controls` to be attached before the hover, as `code-block.spec.ts` does. Delaying the overlay module by three seconds reproduces the failure in both themes; with the wait the case passes.

- PR #758 CI follow-up (2026-12-06): the seeded video can become playable before the lazy editor toolbar mounts. Wait for the six-dot controls to attach before hovering; a delayed `EditorOverlay` response reproduces the missing-handle failure. Clipboard checks must explicitly grant browser permissions and assert the copied URL as well as the success toast. Keep `video*.spec.ts` in the dedicated light/dark job only: running the same 76 cases again in Connections exhausted that job's 20-minute budget.

- PR #760 (2026-12-06). The out-of-order select-option test dropped Cloud's acknowledgement of the property rename along with the delayed database data. On Cloud 0.22.20 the tab then waited to upload the recovered options. Delay only incoming database updates and manifests, keep acknowledgements flowing, and verify both option lists on Cloud before reopening the Grid.

- PR #752 Gallery CI follow-up (2026-12-05). Escape could leave the Feed comment emoji picker open while its trigger tooltip was closing. Apply the shared tooltip entrance animation only in Radix’s `instant-open` and `delayed-open` states so a closed tooltip releases keyboard input. Hover “Add reaction”, open the picker, and check that one Escape returns focus to the trigger with the discussion still open.

- PR #752 CI follow-up (2026-12-05). While the PDF six-dot menu was opening, a press on “Turn into” could release over “Copy link to original” and leave the “Page” submenu closed. Wait for the menu paper’s opacity to reach `1` and its transform to reach `none` before clicking a row through either menu trigger. Keep the delayed transition and pointer release in the child-page test.

- PR #753 CI follow-up (2026-12-05): `connected-features.spec.ts` sets launch options, so Playwright gives it a worker of its own with a cold Vite server, and a retry starts another cold one. Its first click used the 15s action timeout and failed twice on a slow runner while the page was still blank. Wait up to 60s for a fixture's first control before acting on it, as the other integrations specs do.

- PR #747 CI follow-up (2026-12-04): presentation title-slide cover tests mount the shared image renderer. Their account fixtures must expose the authenticated user ID used by the media cache. Exercise both initial cover rendering and cover refreshes with the real renderer.

- PR #737 CI follow-up (2026-11-26): since #736, Calendar meetings require server info with `enable_meeting`. The integrations fixture must load server info through `useServerInfo` under the configured base URL, and its mock must opt in; otherwise the Calendar integration renders nothing. Quarter timeline labels omit the year: resolve each to the year nearest today, because late-November views include next January.

- PR #731 CI follow-up (2026-11-17): dashboard Done flushes owned-view deletion separately from the collab outbox. Await the authoritative owned-view list before reloading, then retain the post-reload assertion; an early reload can cancel the move-to-trash request. Current main also retries transient trash `RetryLater` replies. SSR smoke-test failure logs must include nginx's error file, which is absent from `docker logs`.
- PR #719 CI follow-up (2026-11-15): wait for the row-text fixture editor to mount before asserting AppTheme's `data-dark-mode`; a cold Vite module graph can still be loading when the shorter theme assertion expires. Form preview BDD must assert the success toast, retained typed answer, and no submission request, matching the desktop preview contract rather than the public form's confirmation screen.
- Regression checked 2026-11-14: freeze the clock in relative-date editor interaction tests and pick a calendar date different from the resolved relative date. On November 14, Tomorrow is the 15th; clicking the selected 15th clears the value to `timestamp: null`.
- Docker build heap settings must reach the Node process inside both builder stages. The `web-build` job's `NODE_OPTIONS` does not configure a separate Docker build.
- Calendar drag helpers must reveal the target inside its scroll container before measuring pointer coordinates. Use nearest-edge scrolling so revealing a clipped Sunday row does not hide Saturday's source event. Keep the real FullCalendar and mouse-drag regression.

## Simple Table data integrity (2026-12-16)

- Empty cell editing must leave the caret and first character visible beside Cell actions. Test left, center and right alignment at normal and minimum column widths, including typing and deleting back to empty.
- Start with a caret in a different cell or a dragged range, then open Cell, Row or Column actions. Release the old Slate selection when the menu opens. Verify one outline, no stale highlight after Escape and a fresh selection on the next click.
- Keep floating toolbar Align visible and disabled in table cells. Cell actions outline only the target cell while open. Check dismissal, submenu navigation, and direct switches to row and column actions.
- Keep Reset alignment visible in Cell actions → Align. Disable it while the cell inherits alignment and enable it for an explicit cell override.
- Match Flutter’s 30px rounded hover fill for row and column actions and alignment. Distribute columns uses a filtered image and must stay transparent behind the icon on hover. The default background swatch is blank, with a blue border when selected. Verify reset and reload.
- Alignment options use the hover fill without a blue outline, including when moving from keyboard navigation to pointer hover. Preserve the checked direction and visible keyboard focus.
- Use a dedicated diagonal resize icon button at the table corner. Its tooltip explains dragging both axes and clicking to add one row and one column.
- Switching directly from Cell actions to Row or Column actions must leave only the requested menu open, including when a cell submenu was visible. Check the alignment tick and keyboard focus against the rendered text after inherited and explicit changes. Flutter saves lowercase alignment keys. Match them to the Web checkmark in all three directions. Mixed rows retain their explicit row selection when individual cells differ. Mixed rows without a saved direction and mixed columns have no tick.
- Row and column menu correction (2026-12-17). Preserve the 20px circular grips, 14px two-line glyphs, original compact action icons and inset menu rows with 6px corners. Verify both grips open and closed in both themes separately from cell and block actions.
- Phase 2. Move existing child IDs and project changes into Slate on all replicas, including Undo/Redo. Keep drag shrinking limited to empty trailing cells and preserve at least one row and column. Fit to the available width down to Flutter’s 36px column minimum.
- For conflicting row and column alignment, the latest Web action wins. Cell overrides take priority until reset. Keep the tie-breaker with the cell because Flutter remaps its known axis maps only. Check the Web → Flutter reorder → Web return path and distinguish native display from preservation.
- Copying a rectangle and pasting its HTML into another row must preserve leading and trailing spaces. Check both clipboard formats and the destination values. Switching tables must clear the old highlights and handle Tab exactly once.
- Dragging across cells outlines a rectangle. Use that same rectangle for deletion, typing, copying and marks. Browser text selection may include other cells. Test both drag directions, one row and one column, keyboard Undo/Redo, and the saved grid after reload.
- A tabular paste at the bottom right must grow both axes and retain empty rows and edge cells. Keep the first value at the editing caret. After deleting a column, clearing a row or changing table alignment, test keyboard Undo immediately, without refocusing the editor.

## Shared issues reported across embed PRs

### Menus, icons, hover, and placement

- Simple Table review (2026-12-16). Use shared rows and icons in the six-dot menu. Check Align by hover and keyboard, show a tick only for uniform alignment, and verify Copy link to block in both themes. Keep the row and column context menus separate.

- Document/page-link colors (2026-12-06): expose the shared background palette for `sub_page` and `linked_page` rows, preserving their page IDs and general mention style. Verify color/reset, selected blue fill versus saved tint, immediate keyboard Undo/Redo twice, reload and read-only behavior in both themes. Palette actions must return DOM focus to the editor and stay separate from adjacent edits. Flutter currently excludes these types from its color action and their renderers do not paint `bgColor`; record that native display gap instead of claiming visual parity from the shared field alone.

- Six-dot menu audit (2026-12-06): the shared desktop styling was gated to text blocks, leaving Bookmark, File, Audio, Video and structural blocks with the old bold rows. Apply the shared paper, regular-weight labels and 20px icon slots to every generic block menu; preserve dedicated media menus and Simple Table's row and column context menus. Use the Flutter block-type header where defined, and test actual six-dot copy actions across empty/filled blocks in both themes. Check dispatch paths for database, gallery and meeting blocks too. Full block revamps may live on separate branches; shared styling must not depend on their being merged.
- Icons became black on hover or were too dark to recognize in dark mode. Use the app's themed icon treatment; normal, hovered, selected, disabled, and destructive states must remain readable in both themes.
- Delete must use the shared destructive red hover treatment for both label and icon.
- Submenu arrows must match the supplied design, including size, stroke, alignment, and spacing.
- Alignment submenus must include Left, Center, and Right icons and clearly show the active alignment.
- Second-level menus appeared in the wrong position. Anchor them to their triggering row, handle horizontal collisions, and keep the submenu reachable.
- Audio follow-up (2026-12-04): submenus opened from either the six-dot or three-dot menu must close when the pointer leaves their trigger/descendant panels or moves to another row. Allow a short gap-crossing delay; keep left-flipped panels reachable, close nested translation menus independently, and retain ArrowRight/Escape focus behavior.
- Upload/replace popovers and action menus were cut off near the viewport bottom. Flip or shift them and bound their height; keep inputs and actions accessible in short viewports.
- Slash-menu labels and icons must follow the requested designs. Confirm the new block actually appears and can be inserted in the locally served app.
- Turn into Page must actually create the page and preserve the block's content. Do not leave a visible action that silently does nothing. For Image, the user's later clarification was that Turn into contains Page only.

### Distinct selection states

- Clicking the six-dot block menu must select the corresponding block.
- An empty embed selected through its block action menu uses the desktop blue fill treatment.
- A filled PDF selected through its block menu uses blue fill only: no bright blue outline. Preserve visibility of the preview beneath the fill.
- Opening the upload picker by clicking an empty block is a different state from selecting the block via its six-dot menu. Follow the desktop's neutral active background for the picker state instead of reusing the action-menu selection.
- Verify selection is attached to the correct block and clears appropriately when menus close. Compare empty and populated blocks separately.

### Upload, replace, links, and file identity

- Selecting a file in the native file picker should upload automatically; the user must not need a second Upload click. Keep any design-specified footer controls consistent with that behavior.
- File upload popovers must follow the PDF/desktop design, including tabs, drop zone, spacing, and Cancel/Upload controls where specified.
- Replacing a previously uploaded file must open an empty, focused Embed Link input. Do not prefill it with the upload's internal URL.
- Replacing an existing external embed: opening Embed Link focuses the input and selects the entire saved URL, so typing replaces it immediately. Select once per tab opening, not on every draft update or subsequent focus; preserve manual caret edits. Verify both menu triggers, reopening, persistence, and empty uploaded-file replacement.
- Scope picker drafts, replacement guards, and account sessions to the target block. Switching targets must reset local state and unmount the previous account picker so its late result cannot update another block.
- Open in browser must display previewable content in a new tab, not trigger the download flow. Download remains a separate action.
- Copy link to block followed by pasting a mention must display the file/photo name, not the containing page title or a generic label.
- Use the general mention styling, filename icon conventions, and existing maximum-width/ellipsis behavior. Long names must not expand the line without bound.
- Copy link to original must be present for externally sourced images, including Unsplash and embedded image URLs.
- Use the designated original-link icon. A regular copy action should use the normal copy icon, not a chain-link icon.
- Successful copy actions, including copy image, copy link to block, and copy link to original, must show the shared AppFlowy success toast. The latest screenshot says “Copied to clipboard” with the shared success icon and styling. Only show success after the clipboard operation succeeds.

### Captions and placeholders

- Add caption and Remove caption need distinct icons. Remove uses Flutter desktop’s `frontend/resources/flowy_icons/20x/remove_caption.svg`, with the circled ×, at its native 20px size and themed color. An empty but present caption still uses Remove. Verify Add → Remove → Add in both six-dot and three-dot menus and both themes (Bookmark correction, 2026-12-06).
- Under load, a passive caption prop-sync effect overwrote newer rapid keystrokes (a browser check lost the end of `abcdef`). Reconcile changed document values before committing the textarea rather than in a delayed effect; retain synchronous local drafts and external/Undo/Redo updates. Cover rapid typing and middle edits with real browser input under CPU throttling, as well as IME and reload (shared Bookmark/Drive caption, 2026-12-06).
- Triple-clicking/tapping a caption selects its entire text, including multiline captions; single-click caret placement and double-click word selection remain native. The document editor cancels third mouse-downs, so shared caption fields must isolate that gesture from Slate's block gestures. Preserve ordinary click propagation so clicking a caption still dismisses an empty Ask AI composer. Cover real multi-clicks, replacement typing, read-only selection, caret/IME behavior and reload in Bookmark and Google Drive, which share DriveCaption (2026-12-06).
- Captions are left aligned and follow the Code block caption's style and behavior.
- Caption input previously reset freshly typed text and moved the caret during editor updates. Keep the input responsive while persisting edits to the document.
- Preserve the caret when inserting into the middle, replacing a selection, deleting, and entering multiple lines. Test rapid typing and IME/composed text as well as simple typing.
- Caption drafts must still reflect external document changes, undo/redo, and read-only state. Verify persistence after reload; a correct-looking local draft alone is insufficient.
- Google Drive's reproduced cause: the controlled textarea used the Slate node value directly while Slate published the change after the input event, allowing React to restore old text/caret. The local caption draft now updates synchronously and synchronizes document changes. Preserve that behavior.
- Placeholder text must start after the caret; the first character must not appear underneath it.
- Use the exact latest requested placeholder copy. Image upload: “Drag & drop a file or click to Browse”, with Browse styled as the action. Remove the appended “or paste an image link/URL” wording.

### Ask AI

- Use the general AppFlowy AI composer design, with the Math Equation block as the reference, rather than an embed-specific substitute.
- Clicking an image's star/Ask AI button opens the standard composer below the block.
- Escape or an outside click must dismiss an empty AI composer. Do not accidentally discard a typed draft.
- PDF offers its PDF-specific summary action as well as the general Ask AI flow; preserve the intended menu hierarchy and correct submenu placement.
- Use the shared spacing, theme colors, input, model/action controls, and submit-button states. Check shared media-assistant consumers when changing this behavior.

### Preview stability and document interaction

- Taking a screenshot, switching window focus, changing visibility, hovering, or typing a caption must not reload a loaded preview.
- Refresh only for an intentional Reload or a real source/session change that requires it. Avoid unnecessary effects, changing keys, or unstable dependencies that remount media.
- Duplicating an image previously displayed “Image load failed” even though the image was visible. Preserve valid source data and independent load/error state; do not revoke or invalidate a source still used by another block.
- Support interaction inside an embed: scrolling, page navigation, text fields, controls, and fullscreen. Selection overlays, resize handles, and editor event handlers must not intercept normal viewer input.
- Resizing and fullscreen must preserve the appropriate preview state, including current page where the viewer supports it.
- Test actual pointer dragging across a cross-origin iframe, not just keyboard resizing. Suspend preview pointer input only during an active resize and restore it on completion/cancellation, keeping normal scrolling and pagination available.
- Cancel captured resize gestures when the source, account, alignment, or saved dimensions change; do not apply an old gesture to a replacement file or overwrite a collaborator's resize.
- Resize keyboard arrows must match the handle's axis and edge: Left/Right for horizontal handles, Up/Down for vertical handles, with the correct direction for top/left edges.
- Persisting a resize must not remount the handle and lose keyboard focus. Verify repeated arrow presses, while still cancelling an active pointer gesture when a collaborator changes the saved dimensions.
- Preserve plan-dependent upload limits. Verify free-plan rejection/upgrade behavior and permitted Pro-plan file sizes; do not bypass the limit while simplifying upload UX.

## Block-specific issue history and acceptance criteria

### Callout

- Suppress the inner six-dot menu beside the callout title line; retain it for body text blocks inside the callout.
- Align the callout's outer block handle with its icon. Center body-line handles against their own text line.
- Correct submenu chevrons and Ask AI styling against the supplied references.
- Fix the caret overlapping the first placeholder character inside nested/toggle content.
- Review shared editor-control effects on other block types, not just Callout.

### PDF Embed

- Slash-menu name is “PDF Embed”; verify slash insertion works in the served app.
- Hide the Comment option for the PDF block.
- Implement and validate empty, uploaded, and URL-embedded action menus with the appropriate actions for each state.
- Support upload/replace, pagination and go-to-page, resizing, fullscreen, captions, alignment, summary/AI, retry/error states, and password states where supported by the PDF implementation.
- Invalid non-PDF links should follow the specified bookmark fallback and feedback. Distinguish an actual invalid URL from a valid PDF rejected because of response headers, redirects, or loading restrictions.
- User-reported valid-PDF failure to retain as a regression example: `https://htmlhoster.com/p/MRTM0V0T/The_2022_Community_Careers_Guide.pdf`. Treat it as an external fixture whose availability may change; use deterministic equivalents in automated tests.
- Recheck auto-upload, open-in-new-tab behavior, filename mentions, left-aligned captions, destructive/icon hover, submenu placement, bottom-edge clipping, blue-fill selection without outline, and no refresh on screenshots.
- Preserve Pro-plan file-size logic.
- The user requested Playwright coverage for PR #672 and fixes for failing tests; do not rely only on type checks or unit tests for these interaction regressions.

### File

- Port Flutter features, tests, and UX, using PDF Embed's upload-popover design.
- Rename dialog must match the supplied desktop reference: title “Rename file”, close control, helper “Enter the new name for this file”, populated name field, and Save action with the specified spacing.
- Turn into Page must work and preserve file content.
- Clicking a file should open it in a new browser tab instead of invoking Download; keep explicit Download separate.
- Replacing an uploaded file: Embed Link is empty and immediately editable/focused.
- Recheck the PDF lessons for hover, selection, popover positioning, captions, mentions, and Ask AI rather than rebuilding their old failures.

### Image

- CI follow-up (2026-11-05): alignment options use “Align left/center/right”. When testing lazy-loaded duplicates after reload, scroll the stable block rather than the image node, which is replaced when validation supplies its source. Keep dedicated Playwright configs aligned with `.eslintignore.web` and type-check them through the integration-test tsconfig.
- Preserve the shared editor's 40px image placeholder and 24px trailing action slot. Apply `data-media-placeholder` to the empty surface so shared padding does not wrap or inset a populated image.
- Fullscreen copy action uses the normal copy icon and a success toast.
- Duplicate must load correctly without a spurious error banner.
- Pasted block-link mentions use the photo filename and shared truncation/style rules.
- The later explicit Turn into requirement is Page only; the Page action must work.
- Align menu includes alignment icons and the current-selection indicator.
- Copy link to original is available for Unsplash and URL-embedded images; use the requested original-link icon and shared success toast.
- The image's target-link picker must match Flutter: full-width focused “Paste link or search pages” input, Recent pages, proper page icons/titles, and correct row hover. Do not substitute space names with generic chain-link icons.
- Once an image has a target link, clicking any non-control area of the image should navigate to that target. Keep toolbar, resize, caption, and selection interactions working.
- Image upload copy uses “Drag & drop a file or click to Browse”; no paste-URL suffix.
- Empty Ask AI dismisses on Escape/outside click.
- Use the specified Figma slash-menu icons.
- Clipboard data can contain both image bytes and HTML. Insert one image from the file bytes; do not also parse the HTML into a duplicate. Chromium rich/file paste tests must exercise beforeinput or the native clipboard.
- Preserve typed captions, IME, multiline input, and removal. Unsplash needs keyboard navigation, cancellable search, and best-effort download tracking that cannot block insertion.
- PR #792 review (2026-12-13). Tab from the Unsplash search field through the grid, photographer and provider, then Shift+Tab back in both Change Cover and the Image block. Focusing a link directly missed the cover picker switching panels. Only the download notification skips login recovery. A tracking 401 must leave the session and sync outbox intact. Exercise the Axios interceptors and reopen the inserted image after reload.
- Persist safe upload-limit classifications across reload, including workspace storage limits, and suppress Retry for terminal quotas. Ignore stale upload completion after source-type transitions, even if the source type later becomes supported again.
- Fullscreen backdrop clicks must close the viewer; only an actual drag should suppress dismissal. Copy failures must show error feedback without a success toast.

### Audio (2026-12-04)

- Released without AI (the user's decision, 2026-12-07). The Audio block offers no Ask AI, Summarize audio, Transcript or Translate transcript: not in the toolbar, not in the six-dot or three-dot menu, for a populated or an empty block, whatever the server reports. Nothing in the block requests a transcription or the AI writer. Transcription in the AI meeting block is a separate feature and stays.
  - Audio AI returns only when the user asks for it. Its code and its rules are kept in PR #768: one transcription per block, account and source; the server's `enable_meeting`; `output_layout: Flex`; web search off for a summary, a translation and a transcript; transcript requests.
  - `MediaAssistant` is back to its form before the Audio block. PDF, Image, Google Drive and Bookmark are its consumers; recheck their Ask AI and summary cases when it changes.
  - Coverage: “the Audio block offers no AI actions and sends nothing to transcription” in `audio.spec.ts`, for a populated and an empty block through both menu triggers, on a fixture whose server reports AI and transcription as available. With the earlier block it fails on the Ask AI button (populated) and on the menu's rows (empty).
- React review follow-up: capture the audio picker’s original source for its mounted lifetime. If a collaborator replaces the audio before submission/file selection, reject the stale link, bookmark conversion or upload with feedback; do not overwrite the newer source or caption. Recheck current write access, and permit ordinary caption/metadata changes. After a playback failure unmounts native controls, Retry must clear speed/volume popup anchors before recreating them, preventing menus anchored to detached elements from reopening. Cover both themes with real editor/browser interactions.
- Invalid-link feedback (2026-12-04): Audio Embed remains enabled for nonempty input, even when malformed (for example a leading `(`) or an unsafe protocol. Clicking Embed or pressing Enter validates without changing the block, retains the draft, and shows the shared error toast plus a themed inline error associated with the input. Use audio-specific copy, clear the error on editing, keep blank/whitespace submission inert, and preserve valid non-audio bookmark fallback. Cover correction, replacement preservation, reload, and both themes.
- React review follow-up (2026-12-04): native audio `load()` resets playback speed to `defaultPlaybackRate`; preserve the selected speed on public/protected-source Retry. Own the audio source in an effect with cleanup that captures the element, pauses it, removes `src`, and releases loading; StrictMode setup must restore it. Upload staging/completion/retry must also capture the editor’s committed account identity, including switching away and back, while retaining a recovery file for a new explicit retry. Browser and real Yjs regressions cover these lifecycles.
- Turn into Page keeps the current document active, matching Flutter, and restores editor focus after replacing the audio with a page link. Do not open the new child automatically: immediate Undo must restore the audio and caption, and Redo must restore the page link. Exercise actual keyboard shortcuts through both menu triggers and persist/reload the restored audio.
- Upload-picker correction (2026-12-04): the latest Flutter screenshot supersedes the Figma footer. Audio has no bottom Cancel/Upload buttons; clicking the drop zone or dropping a file uploads immediately. Use the exact copy “Drag & drop a file or click to Upload” with Upload styled as the action, and keep Escape/outside dismissal.
- Follow Figma Audio showcase `14394:34422`: compact 112px player, 88px cover/play control, time/seek/volume and six speeds, with the 400px upload/link picker. Native file selection and drop upload immediately; non-audio web links fall back to bookmarks.
- Use one action-menu implementation for six-dot and three-dot triggers. Preserve blue-fill selection, neutral picker state, red destructive hover, viewport containment and a reachable Turn into submenu. The black hover toolbar needs explicitly white icons in both themes; the shared button utility can override a low-specificity selector.
- Preserve native playback through caption edits, metadata writes, focus, visibility and screenshots. Scope protected blobs to the source/account and abort stale work. Native seek fixtures must implement HTTP byte ranges; a full MP3 response alone does not establish seeking support.
- Reuse the shared caption draft. Verify actual IME composition, selection replacement/deletion, undo, external changes and reload. Keep upload-limit classifications intact.
- Flutter-to-Web test inventory and native-only/provider boundaries are recorded in `docs/audio-block-flutter-parity.md`. Browser coverage uses the real Slate/Yjs editor and AppTheme with isolated Chrome for Testing; mocked upload endpoints do not establish live Cloud parity. Figma's Comment item needs a future void-block comment anchor; current Flutter omits it and Web's inline-comment API requires a text range.
- PR #755 React review (2026-12-06), Web fixes:
  - Protected audio downloads on its first Play or Download, never when a document opens. One download per account and source serves the player and Download (`audio-file-cache.ts`); the last holder to release cancels an unfinished one. A download fails after 30 s without bytes, never on total time: a long recording takes minutes on a slow link. Retry fetches fresh bytes.
  - Self-hosted servers have no `usage-and-limit` route (the hosted gateway serves it), so `AudioFileTranscription`, which the AI meeting import uses, skips that check there. The import's own usage refresh (`useAIMeetingImport.reloadUsage`) still requests it.
  - Playback position lives in `AudioTimeline`, so playback does not re-render the player. A drag seeks once, on release. MUI also calls `onChangeCommitted` for a key that changed nothing, with an earlier drag's value: seek only to the current gesture's value.
  - Keep Popper `modifiers`, `popperOptions` and `sx` stable: MUI rebuilds the Popper and reruns `onFirstUpdate` when their identity changes. The player and its Slider load with the first audio block.
  - Coverage: `audio-file-cache.test.ts`, `useAudioSource.test.tsx`, `AudioPlayer.test.tsx`, `audio-file-transcription.test.ts` and `audio.spec.ts`. A raw `page.mouse` press right after `embed()` hit the closing picker's invisible backdrop, which outlives the picker's content; `embed()` waits for `.MuiPopover-root` to unmount.

### Video (2026-12-05)

- Released without AI (the user's decision, 2026-12-07). The Video block offers no Ask AI, Summarize video, Transcript or Translate transcript: not in the toolbar, not in the six-dot or three-dot menu, for a populated or an empty block, whatever the server reports. Nothing in the block requests a transcription or the AI writer. The toolbar keeps Full screen, Download for an uploaded file, Align and the options button. The menu keeps two submenus, Turn into and Align.
  - Video AI returns only when the user asks for it. Its code is in PR #758 at `eaa55a886` (`VideoAssistant.tsx`), with its rules: one transcription per block, account and source, discarded on a change without restarting; transcript segments when the top-level text is whitespace; no generated answer without evidence; provider pages are not transcribed.
  - `MediaAssistant` keeps its form from before the Audio and Video blocks. PDF, Image, Google Drive and Bookmark are its consumers; recheck their Ask AI and summary cases when it changes.
  - Coverage: “the Video block offers no AI actions and sends nothing to transcription” in `video.spec.ts`, for a populated and an empty block through both menu triggers, on a fixture whose server reports AI and transcription as available. The retired action names, dispatched as the block's own event, do nothing. With the block of PR #758 it fails on the Ask AI button (populated) and on the menu's rows (empty).
- React review follow-up: when an error/timeout removes a video element, release its decoder immediately, even while the block stays mounted; Retry must restore playback and speed. Download/Open transfers belong to the block, survive closing its action menu, and abort on source/account changes or removal so late results cannot download the previous account's file. Component and real-editor browser regressions cover these paths, with service boundaries mocked.

- Twitch follow-up (2026-12-05): Web accepts Twitch through ReactPlayer, but Flutter's video reader only resolves YouTube specially and sends other network URLs directly to native Media. A Twitch watch page is HTML, so it cannot be decoded as a video; the desktop log reported “Failed to recognize file format.” Native file/data-format tests do not establish hosted-provider parity. Unsupported providers need a client-local display fallback without rewriting a working Web video. The reported URL `https://www.twitch.tv/videos/2927782053` returned full metadata through Flutter's actual DefaultParser in a live probe; the user's separate bookmark-display failure remains unconfirmed. Test bookmark rendering/error fallback separately from provider playback, and never assume metadata failure from a video decoder error.

- The video toolbar's alignment icon follows the saved alignment (Left, Center, Right), including Flutter's Center fallback when alignment is absent. Newly embedded videos save Center. Derive the icon from block data so menu choices and reload stay synchronized; verify all three through the real menu in both themes.
- Local login follow-up: beta returns no `Access-Control-Allow-Origin` for `http://localhost:3010`, causing the generic network toast even though the configured beta URLs are correct. The available `http://localhost:3005` origin is allowed; the video worktree now runs there. Verify actual browser-readable auth/API responses and the exact port before calling a localhost app ready for login. One supplied-password check reached beta but returned `invalid_credentials`; do not retry rejected credentials or confuse that with CORS. Preserve other worktrees' servers.
- Follow Figma Video showcase `13562:26528` and Flutter playback behavior. Video retains its specified Cancel/Upload footer; audio's no-footer correction is audio-specific. File choice/drop uploads immediately. Keep the exact video upload copy and focused replacement field.
- Use one action menu for six-dot/three-dot triggers; carry forward blue-fill selection without an outline, neutral picker activation, themed icons, copy-success feedback, reachable hover-closing submenus, captions, and Page/Undo behavior.
- Fullscreen must retain the actual player/decoder, time, speed and volume. Verify advancing decoded frames and pause, not merely a successful play() call. Native no-audio-driver and OS decoder settings have no direct browser equivalent; document that boundary.
- Gate the first player mount on host visibility (including mounted hidden/offscreen hosts), then preserve it through caption edits, scrolling, focus and screenshots. Explicit Retry must acquire a fresh protected blob, release the old resource, preserve speed and close menus anchored to removed controls. StrictMode effect replay must restore the committed media source.
- Read both legacy numeric `video_type` and Flutter `url_type`; the shared `url_type` wins when they conflict because Flutter replacements do not update the old Web key. Match Flutter's centered fallback and natural portrait sizing. Keep intrinsic width/height, `size_factor`, and legacy pixel-width behavior compatible. Exercise actual pointer capture across a cross-origin provider iframe, cancel stale resizing, and restore normal iframe input after resizing.
- Flutter's video widget reads width/height directly as doubles. Web's ordinary JSON serialization emits integer literals for whole numbers and can crash that reader. Preserve decimal literals for video width/height/size_factor at the shared block-data write boundary, including caption edits and duplication. Page conversion and database-row first-body HTTP requests must preserve the same numeric representation; check the actual Axios body. Shared fixtures must pass through the real Web Slate/Yjs writer and Flutter BlockPB reader/widget; test old integer data as a negative control. Legacy Web width-only blocks gain intrinsic dimensions without changing their displayed width. Native widget checks do not establish live Cloud sync or native decoding.
- Flutter's shared `file_paste.feature` includes video files: paste browser file bytes as one video block, including mixed HTML clipboard data, and keep upload/account guards. Register upload ownership at the editor host before new block mounts; otherwise the first pasted upload can cancel itself. New database-row documents must publish video type/cloud metadata through their existing detached first-body owner.
- Provider title metadata is best-effort and bounded; late results must not rename a replacement file or overwrite an existing name. Provider SDK fixtures prove editor integration, not live provider access. Shared file drops accept uppercase extensions and MIME wildcards without admitting unsupported files.
- Flutter-to-Web mapping and native/provider boundaries are in `docs/video-block-flutter-parity.md`; what AI needs from the services before it returns is in `docs/video-block-ai-backend.md`. Tests must distinguish actual browser decoding from mocked Cloud upload boundaries.

### Google Drive Embed

- Port Flutter behavior and tests while rechecking all Image/PDF/File lessons.
- Match the empty “Paste a link or select files from google drive” state, Embed Link and Browse Google Drive tabs, account chooser, connected/disconnected states, and populated preview/footer.
- Account chooser user/add icons must be legible in dark mode, matching the supplied desktop example.
- Choosing an account must open Google's actual file picker with folder navigation and file selection, not a custom flat list of files.
- Bind the picker to the selected account and handle adding another account, cancellation, reconnect, and private-file access. Keep tokens out of document content and logs.
- Verify whether account connection problems come from frontend configuration, OAuth, or backend support instead of assuming the UI alone can fix them.
- A thumbnail of a PDF or document only shows one page. Use the full Google viewer for PDF/Docs/Sheets and other document previews even when metadata contains a thumbnail. Only image files should use the scrollable image preview.
- Scrolling inside the viewer must reach the next and previous pages of the same document. A tall first-page image is not a substitute for pagination.
- Check inline and fullscreen pagination and ensure focus/screenshots do not reset the current page.
- Caption editing must retain newly typed letters and caret position; cover persistence, undo/redo, multiline/IME input, and external updates.
- Implement invalid-link bookmark fallback and supported provider error/reconnect states. Do not invent an AppFlowy password-unlock flow for Google-hosted permissions.
- Match Flutter access recovery for 403/404 separately from retryable provider failures such as 500. After access is restored, explicitly selecting the same file/account again must retry its preview; a subscription keyed only by file ID can stay stuck on the reconnect state. Keep ordinary focus, caption and screenshot updates stable.
- The user switched the local environment to `beta.appflowy.cloud` and requested a restart. Read the current environment at task time; do not silently revert the backend or assume every worktree uses the same configuration.
- For local testing against beta, verify the exact origin. On 2026-11-02, beta allowed `http://localhost:3006` but omitted Access-Control-Allow-Origin for `http://127.0.0.1:3006`, blocking login. Prefer the verified localhost URL; restart the task frontend after `.env` changes and check the served runtime config. A credential rejection after CORS is fixed is a separate sign-in problem, not an image-block failure.
- When merging shared editor spacing changes, put `data-media-placeholder` on the empty Drive surface itself. Keep the populated preview outside placeholder padding, and verify both surfaces in the browser.
- Include new Playwright configs in the dedicated test TypeScript project and the existing main ESLint exclusions. Run the full `pnpm lint` command to catch root config files missed by focused source lint.
- In provider-error tests, wait for the initial authenticated metadata response before installing the failure mock; Picker metadata can render the footer before the preview request finishes. For scroll containment, record the outer scroll position after hovering the target, because Playwright may scroll it into view.


### Bookmark (2026-12-06)

- PR #761 React review. Confirming Replace with the same URL preserves the saved Flutter name and page-link flag. Explicit Reload belongs to that source. Replacing it with a previously seen URL reuses its cached metadata. An expired rich preview still supplies the card when its refresh fails.
- On Linux, Slate could take focus back from a bookmark or Google Drive caption after its first keystroke. Release Slate focus when the textarea receives native focus. Cover actual keyboard input after the menu hands off focus, including rapid edits and immediate conversion Undo/Redo.
- Close either bookmark menu and release its selection on a remote URL or permission change. Document conversion commands belong in the document editor; a database Text property uses its own link controls. Enter on a conversion button must activate just that command.
- Turn into Page belongs to the individual bookmark. While creation is pending, another bookmark can be converted and a newer caret or focused field keeps focus. Follow the same placement rules as other subpages. Ask AI uses the metadata visible at first submit and closes if AI becomes unavailable.

- PR #761 final review. An inline conversion keeps the reading order of text before the link, the inserted card, and text after it. Supported video URLs or mentions become playable video blocks on Convert to Embed. Removing an ordinary hyperlink keeps its displayed text, formatting and inline comment IDs through Undo, Redo and reload. Both kinds of inline link expose their actions from the keyboard.
- Narrow table cells wrap bookmark text and stack the thumbnail above it. Check the real table, row-document and Storybook spacing suites when the card markup changes. Keep the shared media placeholder inset and reserve space for the options button within it.
- Older paragraphs can store their inline text in `data.delta` without an external Y.Text. Check the visible Slate paragraph and the serialized document immediately after converting a legacy link, after Undo and Redo, and after reopening. Cover both a link alone and a link between formatted runs.
- Select the replacement URL before the first keystroke. A deferred select erased the initial “h” of a typed URL in a Linux browser run.

- Review follow-up (2026-12-06): preserve Flutter `link_name` and `is_page_link` through inline URL/mention → Bookmark/Embed/URL/mention conversions; named mentions retain the saved label. Exercise persisted data and immediate keyboard history, not only URL presence. Turn into Page keeps parent editor focus so Undo reaches the conversion; verify both menu routes and child content/caption. Native round-trip checks must include empty captions, named links, legacy preview types and actual Flutter edits serialized back to Web.
- Convert to Embed/Bookmark must restore the document editor's actual DOM focus after either menu closes, so immediate keyboard Undo and Redo work without another click. A portaled button can leave Slate's focused flag stale; clear that state before restoring focus. Keep each conversion separate from adjacent caption edits and other conversions. Test both directions and both menu triggers with two keyboard Undo/Redo cycles, exact type/URL/caption identity, visible representation, and persistence after reload; fixture-only history buttons and URL-only assertions missed this regression (2026-12-06).
- Menu icons share a 20px slot but must retain their Figma artwork padding. Reload previously stretched a cropped 14×15 glyph to fill the slot; use the full 20×20 menu asset and intrinsic mask sizing. Check both six-dot and three-dot menus in both themes.
- Following a pasted block mention must visibly highlight the bookmark card, including its thumbnail, with blue fill and no outline. The generic navigation highlight behind the opaque card is invisible; paint it over the card without intercepting clicks, and clear it with the existing navigation timeout.

- Match the latest Figma card: a 104px row with a 160px cover thumbnail. Image aspect ratio must not expand the row; compare a loaded thumbnail, not just metadata without an image.
- Bookmark and Embed convert to each other, Mention or URL. Remove link keeps the plain URL; Turn into Page is a separate action that preserves the caption and supports Undo. Port URL/mention hover conversions and heading-font cases from Flutter's related tests too.
- Replacing a link focuses and selects the existing URL. Release Slate's focus state when handing control to the picker; otherwise a mouse-submitted previous picker can cause Slate to clear the input selection after it opens. Cover click submission as well as Enter.
- Converting a void bookmark to text must create the paragraph and its Y.Text together. An in-place type change can display a mention without persisting its text, or leave the editor blank. Verify real Yjs save/reload and Undo/Redo.
- Explicit Reload retains useful cached metadata on provider failure; late requests cannot overwrite newer metadata. Document URL/type/caption persist separately from the browser's in-memory metadata cache.
- Release the menu's block selection when it closes because the source or edit access changed, including unmounts. Preserve any newer selection on other blocks.
- Use the actual Flutter BlockPB reader, bookmark/embed widgets and serializer for Web fixtures. Native file URLs, disk-cache behavior and live Cloud synchronization need explicit platform/verification boundaries; see `docs/bookmark-block-parity.md` in the Bookmark task branch.

### AI mind maps

- Mind maps use AI for all new generation (2026-12-14). Keep the map entry hidden when the server disables AI. When AI usage cannot be checked or the allowance is exhausted, show the reason once. If generation fails, offer an AI retry or a return to the page. Never offer page structure or call `/map/structure`.
- Skip legacy structural maps when restoring a session or reading the page catalog, including styled maps marked `manual` whose first version was structural. Leave saved data intact. A saved AI map stays visible when an update fails. Keep explicit imports, source navigation and style edits working. Coverage includes `PresentEntry.test.tsx`, `ai-map-availability.test.tsx`, `presentation-load-requests.test.ts` and the failed-generation retry in `mindmap-older-map.spec.ts`.

- Sources of a map or deck older than the page (reported 2026-12-05). The user's saved AI map of a page edited since showed a “Source reference” dialog with a raw `cell:…` ID when a source was clicked, and “Source unavailable” on hover. Three causes, all on `main` since #674:
  - The click handler refused every source once the map's source revision differed from the page read, including cells the page still has.
  - The server writes the page revision into every block citation (`page:<page>:block:<block>:rev:<revision>`, code lines add `:lines:<a>-<b>`), so one edit anywhere renames every block citation of the page.
  - Images and files were never described, also on a fresh map.
- A citation is matched by what it is: the same ID, or the same page and block read at another revision (`resolveCitations`, `citedBy` in `source-citations.ts`). Never by text or position. A removed block or row and a block of another page stay unavailable: the hover says “Not found in this page as it is now.” and the click opens a short message. A citation ID is never shown to a reader.
- An image or file is named by its section and by its extracted text, caption or kind, and opens at the block that holds it.
- The model sometimes writes citation IDs into a map's notes, a node summary or a slide warning (2 of 4 maps and 1 of 4 decks in the user's local data). They are shown as the name of what they cite (`nameWrittenCitations`). The saved map keeps its text: saving a map style saves the stored map, not the shown one. An ID inside a slide point is drawn by the server, in the preview and the PPTX, and needs a server fix: the prompt has no rule against it and `validation.rs` does not check for it.
- A deck opened in the slides window comes without a page read, by design, so its sources stay “Source unavailable” and the message blames nothing. Reading the page there is undecided.
- Coverage includes `source-citations.test.ts`, `PresentEntry.test.tsx`, `slides-older-sources.test.tsx`, `dialog-database-source.test.tsx`, `ai-map-availability.test.tsx` and `mindmap-older-map.spec.ts` (real editor, both themes). A fixture's saved map must cite blocks at another revision than the page read. Reusing the read's IDs proves nothing.

- React review follow-up (2026-12-04): `row_properties.sourceIds` refer to distinct fields, not aliases of the first field. Preserve each field’s source label/value (including zero and false) when resolving citation details. Recheck current editor access after asynchronous evidence loading and before starting generation; retain a saved-story draft if access is lost. Keep the source-identity index memoized by snapshot so story typing does not retraverse all evidence. Regression tests reproduce both the incorrect property tooltip and the deferred-save permission race.

- Imported PPT template regression (2026-12-04): generated template-slot text overlaps an appended native table, and the slide number appears twice. In Cloud Premium main `ee6cf68a7eb8e3dffb04435828875daa0990d2c8`, `render/scene.rs` emits all template slots then `append_exhibits` at a fixed body rectangle; it always appends `slide-number` too. `render/template.rs` omits native PPT tables. The supplied McKinsey example has separate card/table layouts; its three card text boxes intersect the renderer's fixed table rectangle. Use compatible template exhibit slots or a clean fallback layout, and a single page-number owner. Do not hide elements in Web to mask a bad server scene; keep preview/PPTX export consistent. This is code/template evidence, not verification of the saved server artifact.

- Imported PPT template review omits the redundant “Save this template to use its theme in future presentations.” hint; keep “Use this template” as the action.

- Imported PowerPoint templates (2026-12-07). Local Cloud intermittently returned `INVALID_MODEL_OUTPUT` after a successful upload. “Retry analysis” must retry the same template. Once analysis succeeds, “Use this template” approves it for Generate. The fixed Web build followed this path to a five-slide preview using the approved style version. Cover first-attempt success and recovery from the file picker through the preview in `template-generation.spec.ts`. Switching designs during a retry must discard its late response.
- The live `@template-generation` scenario in `imported-template.feature` checks the approved template ID and version in the generation request and rendered scene. Wait for Cloud to acknowledge the selected deck version before reloading. Reopening from the Present menu must return that version and its slide count after a single generation.

- PPT setup omits the “N slides available for this request. Generating and regenerating use this allowance.” informational hint. Keep actual slide limits, quota errors and upgrade behavior intact.

- Saved PPT story plans must remain editable when reopened before the source envelope has loaded. The pencil action edits a local draft; saving resolves authorized evidence and validates the saved artifact version/source revision before regeneration. Retain drafts on source-read or revision failures, preserve read-only/version guards, and cover discard, save/reopen, and both themes in browser tests. Do not treat a deferred source as a known revision mismatch.

- 2026-12-04: Cloud Premium main `1a3dca668e9838a34610ba727c9ebad5e29de88a` exposes the all-“1” cause: native documents have one top-level root; `libs/appflowy-presentation/src/source/model_input.rs` keeps root citations and filters ordinary descendant references, and `prompt.rs` injects `sources.plain_text.v1`, instructing whole-document citations. Fix the backend text-to-passage mapping and prompt together; frontend renumbering cannot recover missing passage associations. See the backend handoff for exact paths and regression cases. This code inspection does not verify the deployed beta revision or the user's saved artifact.

- Source numbers are cumulative across the complete mind map/deck, independent of the selected node, visible branches, drill-down and fullscreen. Repeated references to the same evidence location reuse one number, including different canonical IDs for that location. Deduplicate repeated badges within one node/slide; never merge distinct blocks merely because their excerpts match.
- The user confirmed all-“1” sources in both mind maps and generated PPTs. Inspect saved node/slide `sourceIds`, table `sourceIds`, chart-item `sourceId` and the authorized source envelope before claiming a display reset. If all cite one page-level reference, renumbering nodes or slides would invent distinct evidence; backend generation must provide the actual supporting passage IDs for both tasks. Cover deck-wide labels 1, 2, 1 for two passages plus a repeat, including slide changes, saved-deck reopening and presentation mode. Preserve source navigation and document-revision safeguards.

- 2026-12-04 correction: remove “Use mind map as outline” from AI PPT completely, superseding the earlier opt-in requirement. No switch, hint, selection state, or map reference belongs in PPT generation/reuse requests, even when launched from a map. The backend must stop injecting maps into PPT and exclude old map-guided reuse results. Preserve explicit user-edited story plans and source/version validation.
- Keep the saved session map pointer for independent mind-map discovery/viewing only. Removing the PPT option must not delete maps, block document-based PPT because a map is stale, or regenerate existing decks automatically.
- Backend handoff for this contract is in `docs/presentation-mindmap-opt-in-backend.md` in the AI mind-map task worktree/branch. Frontend mocked-service tests do not establish live backend prompt or reuse behavior.

- Node details show the summary and sources without an Edit node action or editable fields. Preserve map-style saving and its permissions/race guards.
- Disable Drill down when no node is selected, when the selection has no child nodes, or when it is already the current root. Hovering the disabled toolbar/popover button must explain the reason: “Select a node to drill down”, “This node has no child nodes”, or “You are already viewing this node”.
- Check children in the complete map, not just visible nodes: collapsed branches can still be drilled into. Apply the same guard to context menus and keyboard shortcuts; keep parent/breadcrumb navigation working.
- Source hover details must resolve all authorized canonical citation IDs, including alternate references for a block and page-root references. The UI block projection retains only the first source ID, so do not mistake an unprojected ID for unavailable evidence. An unknown reference still opens nothing. A map older than the page follows the 2026-12-05 entry above, which replaces the earlier refusal of every source of another revision.
- Cover no selection, leaves, current roots, collapsed branches, light/dark hover, keyboard navigation, and citation clicks into real Slate/Yjs editor blocks. Distinguish deterministic source-envelope tests from live backend verification.

## Other issues from previous reviews — apply when relevant

- Form UI parity review (2026-11-11, Premium #1575 first commit): Add question is a centered, content-width outlined button. Question-menu triggers follow card hover, independently of popup-open state; retain keyboard and touch access. Do not pin the trigger visible just because its menu is open. The trigger hit area is 32px.
- Form question-menu placement — explicit user correction supersedes the earlier Flutter-anchor interpretation: align the popup's top-right with the trigger's bottom-right. Use `side='bottom'`, `align='end'`, and zero offset. Match the card's 16px right inset, retain viewport collision handling, and verify the popup's right/top coordinates against the trigger's right/bottom coordinates. Do not place the menu beside the button or open it upward when there is sufficient space below.
- Add question picker placement: open centered directly above its button with the shared 4px gap (`side='top'`, `align='center'`). Never use a negative offset that covers the button. Browser regression checks must compare popup/button centers and assert the popup's bottom remains above the button's top.
- Form tab icon must use the native `16x/form_builder.svg` from Premium commit `90d4bf9b49851576bb513357486e886082afc293`, rather than the generic edit/pencil glyph. Keep PageIcon and ViewIcon consistent and bind the native stroke to the theme for dark mode.
- Form title/description textareas must occupy the full 600px authoring column (and shrink with it). A full-width wrapper alone leaves a native textarea at its default `cols` width. Do not force `height:auto !important`, which overrides the autosizer's measured height; verify single-line and multiline heights and actual input widths in the browser.
- Form author toolbar follows desktop: Settings, Preview, Share form; no Filter or Sort. Form Settings is a functional menu containing Layout only. Keep the separate Grid/Responses toolbar and read-only permissions intact, and do not leak a previous view's conditions bar into the Form.
- Form option editing must keep the same 24px row height before and after Add option is activated, including browser inline-element baseline spacing. Preserve actual options in read-only authoring. Use the native date/URL placeholder arrows, plain option rows, and native radio selection glyphs in desktop preview.
- Desktop form preview validates locally, retains answers after a successful submit, and reports success without uploading files or creating rows. Empty previews disable Submit. Copy-link feedback floats above a constant-width button. Keep the Report abuse link in the preview footer.
- For the current Form refactor, the user asked that changes be visible in the main checkout's `revamp/database/form` branch. Worktree isolation must not leave the reviewable result available only in a separate checkout; preserve unrelated changes when syncing it back.

- Floating document outlines must be enabled only for visible hosts. The AI chat drawer can close by shrinking to zero width while its Document stays mounted; an outline portaled to document.body must not remain visible or navigate that hidden document.
- In short viewports with a cover, reserve enough height for usable outline entries. Example failure: viewport height 600px, content start 412px, panel height 76px, header/padding 72px, leaving only 4px for headings. Clamp position against a usable minimum height.
- Recompute outline tracking when toggle visibility changes, even if editor dimensions remain unchanged because another column is taller. Do not leave a collapsed/hidden heading highlighted until the next scroll.
- Template URLs must consistently honor the saved primary category in both AsTemplate and the share panel (including copied/opened links). Share the resolver and fallback; do not use categories[0] in one entry point.
- Product-visualization HTML showed unequal apparent gaps between images, especially the fourth/fifth pair. Check intrinsic whitespace inside assets and displayed image dimensions as well as paragraph margins and explicit breaks. Do not assume identical HTML wrappers guarantee equal visible spacing.

## Design references

Use the relevant MCP frame and latest user screenshot; these links are references, not evidence that a current implementation matches them.

- Callout handles/alignment: https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=11142-6176
- Block-menu arrows: https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=17230-73573
- Callout Ask AI: https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=11615-9207
- PDF Embed: https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=13853-36342
- File: https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=10751-4429
- Image: https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=10747-38544
- Copy link to original icon: https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=11553-8151
- Slash-menu icons: https://www.figma.com/design/a3iCZh32MlkFqc178phnIM/Database?node-id=199-11920
- Audio: https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=14394-34422
- Google Drive Embed: https://www.figma.com/design/3K0ai4FhDOJ3Lts8G3KOVP/Page?node-id=14963-45081

## Verification checklist before handing back an embed change

- Test the relevant empty, uploaded, external-link, connected-account, error, and read-only states.
- Inspect light/dark themes, icon hover, destructive actions, selected fill, toolbar/handle alignment, and focus/caret placement.
- Open action menus, submenus, upload/replace pickers, and AI near viewport edges and in short windows.
- Exercise real file selection/drop, replacement, rename, copy/paste mentions, clipboard feedback, new-tab opening, duplication, and Page conversion where applicable.
- Type into captions character by character and in the middle of existing text; check selection replacement, deletion, multiline/IME, save/reload, and undo/redo.
- Verify that screenshots/focus/visibility, hover, caption edits, and resizing do not unnecessarily reload previews or repeat provider requests.
- For multipage content, navigate forward and backward inside the same embed and in fullscreen. Ensure the document underneath does not consume the viewer's scroll.
- Check applicable upload limits and account/auth boundaries without weakening them for the test.
- Run focused regression tests with real Slate/Yjs and browser interactions where relevant. Mock external service boundaries deterministically, and explicitly distinguish mocked-provider tests from live provider verification.
- Summarize effects on shared menus, captions, mentions, upload controls, media AI, selection, and other blocks. Report remaining limitations rather than claiming untested parity.

## Calendar popup regression (2026-11-06)

- With the navigation sidebar hidden, a selected multi-day range can span the full calendar width. Event editor popovers must stay within the viewport even when their anchor is wider than the available side space; prefer bottom/top placement with collision shifting for both draft and saved events; left/right placement can leave a wide anchor with no usable side space.
- Constrain editor width and height for narrow/short viewports, keep all properties reachable by scrolling, and cover wide anchors near viewport edges.

- Follow-up (2026-11-06): the user still saw `data-side="left"`, a fixed `w-[360px]` draft editor and negative popup X after the first fix. The running main-checkout server had not received the worktree change. Verify the actual user-facing origin serves the changed component; a passing isolated wrapper test does not prove the real application loaded the fix.

## Web media and credential boundaries (2026-12-03)

- Resolve a media URL against the configured API and use the resulting URL for both the route check and the authenticated request. Preserve anonymous published images and signed storage redirects.
- Scope protected thumbnail blobs and pending downloads to their account. Cover same-account token refresh, account changes during a download, and rendering the same file across logins.
- Document history can mount a meeting editor without an injected HTTP client. Cover that entry point with a self-hosted API URL when changing template requests.

## llms.txt (2026-12-04)

- Every deployment serves `/llms.txt`, and its links use that deployment's own domain, taken from the request host. The first version served it on appflowy.com only and answered 404 elsewhere; the user corrected that: a self-hosted site describes itself.
- `deploy/llms.txt` is the file of any deployment (`{{origin}}` becomes `https://<host>`). `deploy/llms.official.txt` is appflowy.com's: it adds the marketing pages (pricing, comparisons, blog), which no other domain has.
- Three hosts serve it, and all three must answer alike: the SSR image (`deploy/routes.ts`), the nginx-only image (`docker/nginx.conf` fills in the files itself) and Vercel (`api/llms-txt.ts`, rewritten from `/llms.txt` in `vercel.json`). The rules are in `api/llms-txt.ts`. The first version covered the SSR image only; review found the other two still answering with the app shell.
- `api/llms-txt.ts` imports no other project file. Vercel's builder (`@vercel/node`) emits an ES module and keeps a relative import as written, without an extension, and Node then fails with `ERR_MODULE_NOT_FOUND`. The existing functions (`api/link-preview.ts`, `api/pdf-proxy.ts`) import `./_lib/...` this way and fail to load in the same local build; that is unfixed. Jest runs the TypeScript source and cannot see this: build the function with `@vercel/node` and load the emitted file to check it.
- Keep both files in `deploy/`, never in `public/`: a static host would serve the template with its placeholder unfilled. Each host takes them from there (`Dockerfile.ssr`, `Dockerfile`, Vercel's `includeFiles`).
- Only a host name or IPv4 address with valid labels and octets, and an optional port from 1 to 65535, is written into the file. A last label that URL parsers read as a number (`123`, `0x1a`) is refused. Any other Host header gets a 404 (or nginx's own 400). `docker/nginx.conf` holds a copy of `SITE_ADDRESS_PATTERN`; `deploy/llms-txt.test.ts` compares the two.
- Links keep a non-default port. Ports 80 and 443 are left out, because the links always use https. `docker/nginx-ssr.conf` passes `$http_host` to Bun for this path; `Host $host` would drop the port. Cloud's bundled nginx still forwards `$host`, so behind it a site on another port gets links without the port until Cloud passes the port too.
- The official file is for `https://appflowy.com` only. Its links are fixed, so `appflowy.com` on another port gets the file of any deployment.
- The user's requirement (2026-12-04): once a page is unpublished, nothing of it may stay in llms.txt. The files name no published page, and the route never asks which pages are published. If a list of published pages is ever added, build it from the live publish state on each request, and shorten the one-hour `Cache-Control`: a cached copy would keep an unpublished page listed. Listing pages would also make link-only pages discoverable; ask first.
- `deploy/llms-txt-hosts.json` lists request hosts with the answer each must get. Jest runs it through the renderer, and `.github/scripts/check_llms_txt.mjs` sends it to both Docker images in `web_ci.yaml`. Add a host there when a rule changes. That table found the Bun server answering 500 on every path for a Host header the URL parser rejects (`999.999.999.999`); it now answers 400.
- Content checks: `deploy/llms-txt.test.ts` (offline, in `pnpm test`) and `pnpm test:llms-txt:links` (live sites; CI on file changes and weekly). A 200 proves nothing on appflowy.com or docs.appflowy.io: both answer 200 for missing pages. Check marketing links against appflowy.com's sitemap and every docs link, as written, against docs.appflowy.io/llms.txt. A Markdown link's target is checked exactly as written, trailing dot or slash included.


## Copy link to block revamp (2026-12-06)

- Main integration (2026-12-14): Bookmark, Audio and Video now use dedicated menus through both triggers. Copy link to block must use the host document even when the route behind a drawer names another page. Keep Copy link to original separate. Test empty and populated six-dot menus and three-dot copy → paste labels in both themes. Preserve the shared MentionLabel presentation and media filename helpers.

- Task separation (2026-12-06): hover-card implementation and its tests belong to `feat/block-mention-hover-card` in `AppFlowy-Web-worktrees/block-mention-hover-card`. Keep the remaining Copy link to block work on `feat/copy-link-to-block-revamp`; do not reintroduce the card into that branch. The branches start independently from `39894dd1`.
- Build copied URLs from the document host's workspace/view IDs, not the route behind a drawer. Keep published addresses public. Show the shared success toast only after clipboard success.
- Preserve Flutter's page/block mention attributes and both placeholder characters (`@` and `$`). Use filenames for media and the first populated cell for tables; an empty table keeps the paragraph icon and page-title fallback.
- Follow Figma 14610:51016 for the page preview card. The user’s follow-up keeps pasted block mentions on the existing general mention rules: always-underlined inline text, shared text opacity, icons, filename labels, spacing and truncation. Do not introduce a block-specific inline restyle. Use real metadata and a detached read-only preview document; do not normalize or mutate the referenced document. Preserve access-revocation cleanup and prevent stale metadata from reopening a preview.
- Hover-card correction (2026-12-06): show a snapshot of actual document content, including formatting and nearby blocks, instead of using the page cover as the preview. Capture it on opening in an isolated read-only document; preserve the source, access checks and the existing inline mention style. Verify pages with and without covers, same-page/cross-page references, updated content on reopening and both themes. Set the preview text to the document’s semantic foreground explicitly; popovers can otherwise inherit black text in dark mode.
- Hover previews must not take typing focus or block document scrolling. Dismiss on Escape, outside interaction and scrolling over the card. Keep read-only navigation available.
- Copy → paste mention → click must paint visible blue fill above opaque media with no bright outline or intercepted pointer input. Repeated navigation renews the transient highlight; verify cleanup.
- Compare actual Web Y.Text output with fixtures read/rendered/edited/saved by Flutter, then reopen native output in Web. Record mocked metadata and live Cloud boundaries separately. Use the testing browser's real platform/user agent so keyboard Undo/Redo exercises the correct shortcuts.
- Design/test mapping and native command: `docs/copy-link-to-block-parity.md` in the copy-link task branch.
- Browser fixtures must wait for the lazy `EditorOverlay` toolbar to mount before hovering a block, then wait for its handle to accept pointer events. `onEditorConnected` alone does not establish toolbar readiness. Keep real clipboard scenarios serial to avoid competing writes.

## Inline databases in row templates (2026-12-14)

- For any row template change, check [the Web and Premium implementation map](docs/database-row-template-parity.md). Link the companion PR or explain why the other client needs no change. Verify that each client can reopen what the other saves.
- Inserting an owned grid in a template should show its cells immediately, including on reopen. Initialize the editor from the Desktop archive and keep draft documents and rows out of live caches. Check for transient cell spinners and creation requests during authoring.
- Sync via the parent database. Preserve the template, document and embedded view identities on edit. Allocate fresh IDs for a real copy. Linked rows belong to their live source. Verify both a Desktop archive round trip and edits from an independent Web session.
- Check a text-only Flutter body as well as a grid. An external text entry, even when cleared, wins over the inline delta. A linked draft follows source field changes and row restores while keeping its own order. On duplicate, remap archived tabs and retain the live permission source.
- For Flutter paragraphs stored only in `data.delta`, verify that typing and clearing in Web survive a reload. Slate can display text without a matching `Y.Text` and silently lose edits. Create editable text only in the private draft before tracking changes. Keep untouched template bytes intact.
- Check both entry points from the database template guide. On a blank page, saved templates insert content directly and disappear as soon as the user types. Keep existing metadata intact. The template menu and editor should name the enclosing database, with the tab name as a fallback. Reopen custom repeat intervals and verify that a preset resets the interval to one.
- Keep the Repeat dialog, its fields and its actions stationary when switching between off, a preset and Custom, or when a validation message appears. Check the control bounds on both clients and ensure disabling a schedule still works with an invalid draft.
- Offer dynamic date and creator choices through `@` in the title, text properties and page. Keep the ordinary page mention results. Check the caret after a click followed by End, and ensure dismissing the picker leaves older literal text unchanged.
- Reopen after Escape or a backdrop click with a text property still focused. Confirm that unmounting one linked grid leaves its sibling usable. A populated row should open without decoding template archives.
- During Replace, change the selected template from a second session. The warning must never authorize an unseen revision. Append must preserve deliberate blank paragraphs, and Apply must report unavailable reciprocal relation targets.
- Check both orders of Daily scheduling and adding a nested template. Reopen a saved rule across clients with a zone such as `Asia/Kathmandu`. Browser aliases must not change the stored name.
