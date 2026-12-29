# Web/Desktop row-template compatibility

These tests run the real Desktop Rust SDK and the current Web client against the
same loopback Cloud/GoTrue instance and disposable account. They do not synthesize
the other client's saved format. Every handoff checks workspace, database and
view identity, independently observes the native save in Web, and checks rendered
content after reload and row creation.

The cases cover Web-authored inline/Grid and Board views, and Desktop-authored
archive-only owned and linked databases. The native producer uses the same draft,
archive duplication and row-creation services as Desktop. It checks that owned
copies receive new database IDs and linked copies retain their source database.
The separate Flutter BDD continues to cover the native UI integration.

## Run locally

Start isolated local Cloud/GoTrue dependencies and install Web dependencies. Build
the SDK driver in the Desktop checkout being tested:

```sh
cd /path/to/AppFlowy-Premium/frontend/rust-lib
cargo build --locked -p event-integration-test --example row_template_interop --features dart
```

From this Web checkout:

```sh
BASE_URL=http://127.0.0.1:3089 \
APPFLOWY_BASE_URL=http://localhost:8000 \
APPFLOWY_GOTRUE_BASE_URL=http://localhost:9999 \
APPFLOWY_WS_BASE_URL=ws://localhost:8000/ws/v2 \
APPFLOWY_DESKTOP_INTEROP_BIN=/path/to/AppFlowy-Premium/frontend/rust-lib/target/debug/examples/row_template_interop \
pnpm test:interop:desktop
```

The suite starts and stops its own Vite server and uses one worker with zero
retries. SDK requests travel over stdin; an acknowledgement keeps native sync
alive until Web observes its output. The SDK rejects non-loopback dependencies.
No installed Desktop preferences, `.env` files or user accounts are changed.

## CI

The `template-interop` job in `playwright-test.yml` builds the SDK from Desktop
`main` for ordinary Web changes. Ordinary runs skip it for now, until Desktop
`main` has the SDK driver (#1547) and a Cloud release includes #1504.
Workflow dispatch accepts an exact `desktop_ref`
and `interop_only=true` to validate paired changes before either PR merges.
Desktop's `Web/Desktop template compatibility` workflow dispatches that suite
with its exact PR head SHA and waits for the remote result. A failed remote run
fails the Desktop check; the summary links the paired run.

The reverse path also requires Cloud compound creation with `omit_row_membership`
support. Deploy that server change before Web uses the new materialization path.
The suite runs against the published Cloud image, like the other Web jobs:
`latest-amd64`, or the tag in `cloud_version`. The workflow resolves its immutable
digest and source revision before starting the stack.

To test a Desktop change that needs an unpublished server, pass `cloud_source_sha`
together with `cloud_image_run_id`. These images last a day. The CI runtime helper
compares the generated source and verifies archive, loaded-image, and actual-container
identities. It never builds or publishes a server. `ci_tools_ref` can pin an immutable
CI-tools commit already merged into AppFlowy-CI `main`. The workflow verifies its
ancestry through GitHub before checking out or executing tools with CI credentials.
Both caller and tools revisions appear in the uploaded
`exact-cloud-manifest-template-interop` artifact. Exact artifact inputs require
`interop_only=true`, and an incomplete pair or mixed selection fails immediately.

For database automation releases, set `require_row_automations=true` with
`interop_only=true`, the Server commit and its private image run ID. The job
enables automations on Cloud, which the Worker follows, opens a row in Chromium,
saves and runs a manual rule, and checks the resulting notification count and run
history. It also runs `database-automations.feature`, in which edits of rows start
rules. `require_workspace_webhook_policy=true` starts the same tests and also
requires the workspace setting that turns outgoing webhooks off.
The same Playwright case runs in the regular database shards, where the row
menu follows the published server's capabilities.

Most of the time goes into compiling the SDK. The job caches the compiled packages
from crates.io until Desktop changes one of them or its Rust version. All other
crates are compiled in every run. They must stay out of the cache, because the
caches of a public repository are public, too.

Initial delivery requires the companion Web (#679), Desktop (#1547), and Cloud
changes. Validate their exact revisions together; normal runs use peer `main` and
the published Cloud image after they land. This adds automatic checks without changing branch-protection settings.
