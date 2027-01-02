# AI meeting tests with local servers

The opt-in suites use the full Web app and authenticated Playwright requests. Each scenario signs up a disposable user and uses that user's workspace. Desktop is represented by its HTTP requests and a saved Desktop template. The tests use generated audio, synthetic calendar events and a local speech provider. They make real calls to Cloud, GoTrue, Redis-backed coordination, and the configured Gateway.

| Tag | Checks |
| --- | --- |
| [@meeting-cloud](features/editor/meeting-cloud.feature) | Recording and reminder races, microphone detection, competing Web sessions, renewal, expiry, release, cancellation and repeated publication |
| [@meeting-browser](features/editor/meeting-cloud-browser.feature) | Desktop priority, Web recording and renewal, opening an existing page and handling stale server information |
| [@meeting-filing](features/editor/meeting-cloud-filing.feature) | Saved preferences, stale edits, calendar notes, workspace defaults, required filing and database access |
| [@meeting-template](features/editor/meeting-cloud-template.feature) | Distinct meeting IDs and intact block references when two rows use the same blank Desktop preset |
| [@meeting-move](features/editor/meeting-cloud-move.feature) | Move a note from **Filed in**, preserve its row, document and meeting block across reloads, and clear a two-way project link |
| `@meeting-gateway` | Valid, foreign, released and omitted session IDs plus a one-second usage update |
| [@meeting-legacy](features/editor/meeting-cloud-legacy.feature) | Older Web server-info without coordination and an unavailable meeting settings endpoint |

## Workspace meeting filing

The filing scenarios use the local services below. The policy tests create a workspace owner and a
second member. They check the saved rows after a personal override, a return to the workspace
default, reassignment and enforcement. A private required database must block creation without
saving a note elsewhere.

For hosted Cloud and CI, set `APPFLOWY_TEST_POSTGRES_CONTAINER` to the disposable stack's
PostgreSQL container. Set `APPFLOWY_TEST_POSTGRES_DATABASE` if its test database differs
from the container default. The subscription fixture provisions a second seat in each new
test workspace. It needs Docker access to that container.

```sh
RUN_MEETING_CLOUD=1 pnpm test:e2e:bdd --project=chromium --workers=1 --grep @meeting-filing
```

## Meeting Grid sync

Run the move scenarios with the local Web and Cloud settings below. Each creates a fresh account.
The first moves a note to a new database and back, checks both databases, and verifies that choosing
the current database sends no move. The second links a note to a project using a two-way relation.
It checks both directions in Cloud before the move, then verifies the warning and the removal of both links.

```sh
RUN_MEETING_CLOUD=1 pnpm test:e2e:bdd --project=chromium --workers=1 --grep @meeting-move
```

[The two-browser Grid test](../e2e/app/meeting-grid-realtime.spec.ts) signs in to the same test workspace from two isolated browser contexts. It checks the private Grid identity, row creation and title edits, side peek, and removal after Move to trash. It fails if a receiving client reloads, reopens the database, or calls the old history endpoints.

This test only needs a local Web app connected to Cloud, GoTrue and realtime. With the four loopback URLs below set for the test process, run

```sh
RUN_MEETING_CLOUD=1 pnpm exec playwright test playwright/e2e/app/meeting-grid-realtime.spec.ts --project=chromium
```

With Search and keyword indexing also running, use the same local settings to run
[the Grid search test](../e2e/app/meeting-grid-search.spec.ts). A query found only in the
body of a linked row must reveal that row. A readable unlinked database with a matching
title must stay out of the response. Clearing the search restores the other visible rows.

```sh
RUN_MEETING_CLOUD=1 pnpm exec playwright test playwright/e2e/app/meeting-grid-search.spec.ts --project=chromium
```

## Paging the four linked databases

The [Meeting Notes paging scenario](features/editor/meeting-note-paging.feature) uses the existing
Nathan account from Cloud’s `af_server_20261231.zip` fixture. Start Web against that restored local
stack with the aggregate rows API available. Use a clean copy of the fixture because the check
compares the IDs, titles and creation times of all 128 notes. Run from the Web checkout with
`BASE_URL` set to the local Web origin.

```sh
pnpm test:e2e:bdd --project=chromium --workers=1 --grep @meeting-note-paging --trace=off
```

The test opens Meetings, checks the first 100 displayed notes, scrolls the grid and checks the
remaining 28. It verifies the cursor, checks each rendered row against the response and detects
full source database downloads. The checksum in the steps comes from the original four
source lists, ordered by creation time descending. It hashes a JSON array
of `[database_id, view_id, row_id, title, created_at]` tuples with creation time in Unix seconds.
If the fixture changes intentionally, recompute the checksum from the source records.
A local workspace can have extra rows from unrelated sources. The test checks those rows
against the UI as well, while CI requires exactly 128 rows in total.

Web CI runs this scenario in `mention-search-bdd` once the pinned Cloud contract includes the
rows route. A declared route with missing fixture data fails the test.

## Prepare disposable services

Use loopback HTTP endpoints with GoTrue password signup and automatic email confirmation. Use an isolated PostgreSQL database, Redis and object storage. The suite leaves its test accounts and documents on that stack. Discard the stack after testing.

Start the local AssemblyAI token endpoint with `node playwright/support/meeting-token-provider.mjs 19817`. Configure Cloud with the following development values. For containers, use the address of the stub reachable from Cloud. Keep real speech provider credentials out of this stack.

```sh
AI_ENABLED=true
ASSEMBLYAI_API_KEY=local-disposable-key
ASSEMBLYAI_API_BASE=http://127.0.0.1:19817/v2
ASSEMBLYAI_STREAMING_API_BASE=http://127.0.0.1:19817/v3
```

Start one current Cloud instance. Recording coordination is always enabled. Cloud continues to report `enable_meeting_coordination: true` for clients that check this capability. One browser scenario simulates a stale response on page load, then uses the current server for all recording requests.

Point a Gateway that forwards `recording_session_id` at Cloud. Enable its normal membership checks and a positive metered meeting allowance for new workspaces. The Gateway test exercises its usage store.

## Run the current suite

Replace the example ports with the local service ports. Start Vite in the Web checkout with the following environment. The Web app uses the same-origin Vite proxies for API, auth and realtime.

```sh
export BASE_URL=http://127.0.0.1:3000
export APPFLOWY_BASE_URL=$BASE_URL
export APPFLOWY_GOTRUE_BASE_URL=$BASE_URL/gotrue
export APPFLOWY_WS_BASE_URL=ws://127.0.0.1:3000/ws/v2
export MEETING_GATEWAY_URL=http://127.0.0.1:8100
export APPFLOWY_DEV_API_PROXY_TARGET=$MEETING_GATEWAY_URL
export APPFLOWY_DEV_WS_PROXY_TARGET=http://127.0.0.1:8000
export APPFLOWY_DEV_GOTRUE_PROXY_TARGET=http://127.0.0.1:9999

pnpm exec vite --host 127.0.0.1 --port 3000
```

In a second terminal with the same exports, run the suite. The expiry scenario waits for a real 90-second Redis timeout. To run one group, replace the grep tag with a narrower tag from the table.

```sh
RUN_MEETING_CLOUD=1 pnpm test:e2e:bdd --project=chromium --workers=2 --grep @meeting-cloud
```

## Run against an older Cloud

Use a separate disposable stack with meeting support predating both coordination and meeting settings, such as Cloud Premium `958d1fe65`. Configure the same local provider. Restart Vite with both API and WebSocket proxy targets pointing directly at the older Cloud and the GoTrue proxy pointing at its auth service. Keep the Web origin exports above.

```sh
RUN_MEETING_LEGACY=1 pnpm test:e2e:bdd --project=chromium --workers=1 --grep @meeting-legacy
```

For a build that already supports settings but still omits the coordination flag, select `--grep 'A server that omits the capability'`.
