## 🎯 Overview

AppFlowy Web requires AppFlowy Cloud as its backend. You can set up this pair in two ways:

- **🛠️ Development Mode** (`dev.env`) - For local development and testing
- **🚀 Production Mode** (`deploy.env`) - For production deployments with Docker

## Browser configuration and public contributions

The browser receives only the settings listed in
[`public-build-settings.json`](../src/config/public-build-settings.json) plus the Web release
version. The file maps each existing runtime name to its preferred build-time name.
For example, use `APPFLOWY_PUBLIC_BASE_URL=https://cloud.example.com` when building Web.
The corresponding legacy `APPFLOWY_BASE_URL` still works. An explicitly empty public value
suppresses the legacy build value. Docker deployments continue to inject their existing URL
settings at startup, which take priority over the build. An empty runtime MCP override lets
Cloud advertise the MCP origin.

Treat every value in this list as public. Use only browser credentials intended for the
configured sites and APIs. Keep server credentials, internal service addresses, operational
runbooks and incident evidence out of this repository. Document client behavior, public
contracts and self-hosting requirements here. Use synthetic fixtures for tests and examples.
The backend checks access independently of the UI and its feature flags.

Use `pnpm build` for distribution. The build checks bundled and copied assets for source maps,
bundle reports, development code, local configuration files and private key files. Keep
`public/.well-known` in the build. Use `pnpm dev:coverage` for browser coverage and
`pnpm analyze` for a report in `coverage/bundle/stats.html`, outside the deployment directory.

When adding a public setting, update the reviewed key list in
[`vite-public-config.test.ts`](../src/config/vite-public-config.test.ts). CI supplies the same
synthetic value through several unlisted settings and fails if it appears in browser files.
`BROWSER_BUILD_CANARY` is a test value only. Never set it to a real credential.

The release image checks both nginx and Bun asset directories. To repeat the check on
extracted browser files, run `node scripts/check-browser-build.mjs <nginx-root> <bun-root>`.
Each root must contain a regular `index.html`. CI also checks the running containers' copies
against the four public URLs injected at startup and the HTML served at `/app`.

## 📋 Prerequisites

Before you begin, ensure you have:

- **Node.js** ≥18.0.0
- **pnpm** ≥10.9.0  
- **Docker & Docker Compose** (required for both modes)

## 🛠️ Development Mode Setup

**Best for:** Local development, testing, and debugging individual services.

### Step-by-Step Setup

#### 1. Set Up AppFlowy Cloud (Development)

> 💡 **Tip**: The `generate_env.sh` script creates a proper `.env` file with all necessary configurations. Check the [AppFlowy Cloud README](https://github.com/AppFlowy-IO/AppFlowy-Cloud/blob/main/README.md) for more details.
```bash
# Clone AppFlowy Cloud repository
git clone https://github.com/AppFlowy-IO/AppFlowy-Cloud.git
cd AppFlowy-Cloud

# Use development configuration
# The `generate_env.sh` script creates a proper `.env` file with all necessary configurations. 
./script/generate_env.sh 

# Start development server
# For new setup - RECOMMENDED FOR FIRST TIME
./script/run_local_server.sh --reset

# Or run (interactive prompts for container management)
./script/run_local_server.sh
```

#### 2. Set Up AppFlowy Web (Development)

```bash
# In a new terminal, navigate to your AppFlowy Web directory
cd /path/to/appflowy-web
cp dev.env .env

# Install dependencies and start
corepack enable
pnpm install
pnpm run dev
```

### Test a new chat under Page ABC

Run `just restart-server` in the Cloud checkout and `pnpm dev` in the Web checkout. With a chat model configured in the local installation, run this in another Web terminal.

```sh
pnpm test:e2e:bdd:page-abc
```

The scenario creates a disposable account, a document and a database under Page ABC. It opens a new chat in Chromium, selects a suggested question and checks the answer's database-row citation. The command uses Web at `http://localhost:3000`, whose development proxies forward to Cloud on port 8000 and GoTrue on port 9999. For another local Web port set `BASE_URL`. You can also override `APPFLOWY_BASE_URL`, `APPFLOWY_GOTRUE_BASE_URL` and `APPFLOWY_WS_BASE_URL` individually.

The `@zero-selected-employees` scenario creates an Employees database beside Page ABC, types “How many employees do we have?” with zero selected sources, and opens the answer’s citation to verify all three named rows. Its `employee-headcount.json` test artifact contains the disposable login email, chat URL, answer, and citations. The fixture password defaults to `AppFlowy!@123`. Set `APPFLOWY_E2E_CHAT_MODEL` to a configured model name to select it in the fixture chat. An empty value uses the installation’s default.

The separate `@page-starter-recording` scenario inspects the request that reaches the AI provider. For a suggested row question, it verifies that the model receives the child briefing and exactly the selected task row with its saved field values. The three blank sibling rows and the database-wide count stay out of the prompt. Set `APPFLOWY_E2E_MODEL_RECORDER_URL` to the recorder used by the test installation and run `pnpm test:e2e:bdd --grep @page-starter-recording` with its service URLs.

### Hosted plan restrictions

`src/application/workspace-plan-policy.ts` defines the shared abstract
`WorkspacePlanPolicy` and separate hosted, self-hosted, and unresolved implementations.
Select it from the current server-info snapshot; do not infer a deployment from a
workspace's subscription or duplicate hosting checks in feature code.

The subscription hook uses this policy for charts, Timeline, expanded colors,
PDF export, history, namespaces and other paid features. Self-hosted workspaces
receive access without a billing request, even when subscription data is missing
or says Free. Form/Chart creation and conversion only require an online quota
check on hosted deployments. Ordinary creation APIs still await the server's
response on self-hosted deployments; this bypass does not add an offline creation API.

HTTP, upload, and realtime storage error formatters use the same policy for Pro
upgrade guidance. Self-hosted server errors remain visible as sent by the server;
permissions, capabilities, licensing and administrator resource limits are separate
from cloud commercial plan restrictions. Loading or failed server-info never grants
the self-hosted bypass or displays cloud checkout prompts.

### Testing Timeline workspace access

Official production builds disable Timeline creation in non-Pro workspaces and show a Pro-workspace
tooltip in the new-page and database add-view menus. The check uses the current workspace's
subscription; Team and AI add-ons do not qualify. Self-hosted instances are exempt.

Web development/test mode bypasses this client check. To test creation without Pro, also run a
debug Cloud server (`debug_assertions` enabled); a release Cloud server still enforces Pro.
Production-policy tests explicitly disable the development bypass.

### Board viewport loading

A board keeps its Kanban skeleton while its group field initializes and through its first row
grouping. Grouped rows can also arrive before TanStack Virtual measures the column viewport. A
visible column with persisted cards keeps a loading card and `aria-busy` until the virtual range
is available; empty columns and intentionally unmounted offscreen columns do not. The focused
`CardList.test.tsx` regression covers this handoff, and `CardList.sizing.test.tsx` exercises the
real virtualizer's viewport and scroll behavior. The cloud BDD scenario “Board, calendar and
timeline widgets of a slow source” also checks that no empty widget appears before its data.

### Collaboration branch recovery

Collab versions identify history branches. A server Update or Manifest that omits its version
carries no branch-change information: keep the document's known version, cache, and pending edits.
A concrete differing version still enters the existing history-recovery flow. Server write fences
remain responsible for rejecting uploads from the wrong branch.

Sibling-tab updates can be broadcast before the server accepts them. They need a matching version
to enter a known branch; an unversioned peer frame is ignored without resetting local state.
Subsequent authoritative server state can still catch the document up normally.

The versionless-message cases in `src/components/ws/__tests__/useSync.test.ts` exercise the real
Yjs protocol with queued edits before and after both Update and Manifest delivery. They verify
that neither WebSocket nor sibling-tab traffic destroys the local branch, and that drained
uploads retain its version and carry both edits to a server replica.

### React subscriptions and request ownership

Yjs handles keep their identity when their contents change. Database field readers should use
`useDatabaseSelector` for primitive values or stable handles, and `useFieldSelector`'s `clock`
when memoizing a field's contents. Keep `useDatabase` for consumers that need the whole database's
deep revision. Test hydration, handle replacement, nested edits, and mutations between render
and subscription; memoizing a Y.Map handle alone can leave derived values stale.

Feed and Gallery search index hydrated row text separately from the query. Query changes should
filter the index without decoding every row again. Row/schema changes still invalidate the
relevant text, and Gallery applies its normal card budget to search matches (50 initially,
then 30 per page), resetting the budget for a new query.

Associate asynchronous document results with their source and loader before rendering or
inserting content. Clearing state in an effect alone does not prevent a previous document from
rendering with the next source's metadata. A chat answer stream belongs to both its provider's
workspace/chat and the mounted assistant request. Pass its AbortSignal through to fetch so
teardown also cancels requests still waiting for headers. Fence in-flight suggestions with the
same ownership check, including late failures. Teardown ignores late callbacks and cancels
handles that arrive after teardown. Manual Stop can persist the final partial answer. Exercise
the real consumer under Strict Mode so effect replay starts a replacement request instead of
leaving a canceled answer on screen.

Optimistic reaction intent must be computed outside React state updaters. Serialize changes to
the same reaction and rebase pending intent on the initial server read so rapid toggles retain
their order. Remote cursor geometry also needs local content and layout invalidation; peer
awareness events alone cannot track an image loading or a local edit moving a cursor.


## 🚀 Production Mode Setup

**Best for:** Production deployments, staging environments, and containerized setups.


#### 1. Set Up AppFlowy Cloud (Production)

```bash
# Clone AppFlowy Cloud repository
git clone https://github.com/AppFlowy-IO/AppFlowy-Cloud.git
cd AppFlowy-Cloud

# Use production configuration
# The `generate_env.sh` script creates a proper `.env` file with all necessary configurations. 
./script/generate_env.sh 

# Start with Docker Compose
docker compose up -d
```

#### 2. Set Up AppFlowy Web (Production)

```bash
# In a new terminal, navigate to your AppFlowy Web directory
cd /path/to/appflowy-web

# Use matching production configuration
cp deploy.env .env

# Install dependencies and start
corepack enable
pnpm install
pnpm run dev
```

#### Server-side rendering of published pages (optional)

The Docker image can server-render published pages for crawlers. It is **off by
default**: with no configuration, published pages are served exactly as before.
See [Published page SSR](./PUBLISH_SSR.md) for the environment variables
(`APPFLOWY_INDEXABLE_NAMESPACES`, `APPFLOWY_SSR_KILL_SWITCH`, …) and rollout steps.

## Confluence import formats

The Confluence import option accepts single-space HTML and CSV export ZIPs. Choose it from a
page's import dialog to add content below that page, or from **Settings → Manage data → Import**
to create a workspace. Upload the complete export ZIP, including its attachments. The separate
CSV option imports ordinary CSV files as databases.

The web client uploads both export formats through the existing Confluence task APIs. AppFlowy
Cloud detects the archive format and converts the content. CSV exports require the native CSV
importer in [Cloud PR #1188](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/pull/1188);
servers with only the HTML importer cannot process CSV exports. Site backup ZIPs are unsupported.

For a real export sample, download XWiki's unmodified
[csv-RJTest.zip](https://github.com/xwiki-contrib/confluence/blob/7e8f8fc4ebd7cb735c233c4c3fa124c45102f9e1/confluence-xml/src/test/resources/confluencexml/csv-RJTest.zip).
The backend fixture test verifies 19 imported documents, page relationships, internal links,
and the current spreadsheet attachment. Web regressions cover selection, drag-and-drop,
Confluence routing, and preserving the original file through single and multipart uploads;
archive decoding is tested by the backend.

## 🔗 Additional Resources

- **[AppFlowy Cloud Repository](https://github.com/AppFlowy-IO/AppFlowy-Cloud)** - Backend setup and configuration
- **[AppFlowy Web README](../README.md)** - Frontend development guide  
- **[AppFlowy Documentation](https://appflowy.com/docs)** - Official product documentation
- **[AppFlowy GitHub Discussions](https://github.com/AppFlowy-IO/AppFlowy/discussions)** - Community support
