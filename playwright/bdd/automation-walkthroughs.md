# Recording database automations

The [PR gallery](https://github.com/AppFlowy-IO/AppFlowy-Web/pull/733#issuecomment-7703164264)
contains one recording per passing Playwright BDD scenario. Use the number at the bottom of
a clip to find its entry in the offline player's `manifest.json`. That entry gives the
feature file, scenario, captions and SHA-256 checksum.

| Feature | Cases | What to look for |
| --- | ---: | --- |
| [Team workflows](features/database/automation-flows.feature) | 27 | Edit the source, check the matching and unaffected records, and inspect the recipient's inbox. |
| [Management](features/database/automation-management.feature) | 16 | Inspect persisted revisions, guest access, failure recovery and real calendar runs. |
| [Buttons](features/database/automation-buttons.feature) | 15 | Click an actual Button, check its effect and follow its destination. The retry case drops the first accepted response. |
| [Delivery](features/database/automation-deliveries.feature) | 12 | Check the messages received by local services, including the urgent and routine public form submissions. |

## Run on a disposable stack

Use Linux with Docker Compose, OpenSSL, Python 3, the Web dependencies and Playwright
Chromium installed. Check out Cloud `main`. Automations get there with the Cloud pull requests
#1960, #1963, #1967, #1970, #1972, #1973, #1977 and #1978. Until the last one,
[#1978](https://github.com/AppFlowy-IO/AppFlowy-Cloud-Premium/pull/1978), is merged, check it out
instead. It contains the others. Build the hosted `appflowy_cloud` and `appflowy_worker` binaries.
The launcher looks under `target/debug` by default. Use `--bin-dir` for another output directory.
The launcher builds the server test executable with `automation-receipt-tests` or accepts
an existing one through `--provider-test-bin`.

From the Web checkout run

```sh
PLAYWRIGHT_VIDEO=on PLAYWRIGHT_SLOW_MO=50 \
  python3 playwright/support/automation-deliveries.py \
  --server ../AppFlowy-Cloud-Premium --walkthroughs
```

Omit the two environment variables for an ordinary test run. Omit `--walkthroughs` for just
the delivery cases. The launcher starts Vite, Cloud, its Worker, the server test executable and
the required local services. The Worker finds the changes of rows, and the automation engine in
the test executable does every run. The launcher generates the BDD tests, runs them with one
worker and zero retries, and cleans up the stack. The suite opts in through
`RUN_AUTOMATION_WALKTHROUGHS=1`, which the launcher sets. Keep the temporary services isolated
from development and production data.

Tests use fresh accounts and workspaces. Some scenarios seed rows or a disabled draft by API
before opening the grid. Member and group fixtures grant Pro access only to the new test
workspace. The browser activates or edits the rule. Each test checks the resulting state,
including expected denials and failures. The schedule scenarios wait for the real clock.
Slack channel discovery and provider credentials use test data. A private TLS receiver
captures Gmail, Slack and webhook requests from the automation engine. Mailpit receives SMTP.
The delivery tests verify payloads and signatures where applicable. External provider
acceptance is outside this suite.

## Run the same cases with Desktop

Add the Desktop checkout to the launcher to exercise both clients on the same Cloud stack.
Prepare its Flutter dependencies and generated files first. From the Web checkout run

```sh
PLAYWRIGHT_VIDEO=on PLAYWRIGHT_SLOW_MO=50 \
  python3 playwright/support/automation-deliveries.py \
  --server ../AppFlowy-Cloud-Premium --desktop ../AppFlowy-Premium --walkthroughs
```

The launcher starts the Flutter widget test in a private directory and stops it when
Playwright finishes. Web selects the database and shares the disposable session with
Desktop. Each client reads the same rule through its own HTTP implementation. Tests
compare the revision, trigger, conditions, actions and time zone. For executed rules
they also compare run IDs, rows, outcomes and notification counts.

The Flutter test mounts the production automation controls. Some scenarios reopen a
rule on Web after editing it on Desktop. The button fixture supplies the selected row
and checks the destination passed to the navigation callback. Web verifies the resulting
row or page. Full desktop navigation and live grid synchronization are exercised
separately in the [side-by-side recordings](https://github.com/AppFlowy-IO/AppFlowy-Web/pull/733#issuecomment-7722731973).

## Export a clip

Playwright writes a WebM and a `walkthrough.jsonl` timing file to each recorded test's output
directory. Paired runs also write client switches to `desktop.jsonl` and Flutter frames to
`desktop/`. The same exporter automatically includes both clients. Select a passing scenario from the test report. Check the export before sharing,
especially when testing credentials or additional pages. Keep raw recordings private.

With FFmpeg, ffprobe, Python Pillow and DejaVu Sans installed, run

```sh
python3 playwright/support/export-automation-video.py \
  "$SCENARIO_OUTPUT_DIR" reviewer.mp4 "Assign a reviewer"
```

The exporter uses the first cue and page-close time to omit fixture setup and sign-in.
It labels each step, accelerates longer waits and holds the final frame. The cue pauses
are for readability. Assertions must also pass with video disabled.
