# Presentation quality benchmark

The ZIP is a test kit. Its three sets of exported slides are historical examples. The blank
`scorecard.csv` is for 40 new pairs spanning ten cases, two count modes and two design modes.
The paid run creates 80 new documents, generations and exports across two releases. Budget
separately for assessment, template analysis, possible correction calls, extra regressions and
any model experiment. No test changes a model role, starts a service or disables result reuse.

## Prepare offline

Run these commands from the Web checkout. Choose a fresh private directory outside Git and
keep the extracted original kit separately for the supplied checker.

```sh
export PRESENTATION_BENCHMARK_DIR="$HOME/Downloads/presentation-evaluation"
quality=playwright/live-presentation/quality
python3 -B "$quality/benchmark.py" prepare "$HOME/Downloads/PPT-Before-After.zip" "$PRESENTATION_BENCHMARK_DIR"
python3 -B -m unittest discover -s "$quality"
node_modules/.bin/tsc --noEmit --project "$quality"
node_modules/.bin/playwright test -c playwright.presentation-quality.config.ts --list
```

Preparation verifies each original HTML and instruction digest. It preserves the supplied
template and scorecard. Skip preparation if the private directory already has `matrix.json`.
Both modes send Auto with a null slide count. After verifying the original instruction digest,
preparation appends a request for exactly six slides to each fixed case and hashes the resulting
brief. Prepare a fresh matrix for this Web version. Keep previously captured matrices for
comparing their existing results.

## Check a saved scene locally

Run `node playwright/live-presentation/quality/inspect-scenes.mjs /absolute/path/to/scene.json`
to mount the production slide canvas in an offline Chromium page. Multiple files are allowed.
Each needs its own directory without an existing `browser/` folder. The command writes full
slides, thumbnails and `browser/fit.json` there. It reports overflowing text and exhibits,
and returns a failure code for findings. This check handles text and native exhibits only.
Review protected media in the authorized app. A clean fit report cannot establish reading
order, correct meaning, font availability in PowerPoint or parity across Office versions.

## Check the actual exported files

Use slides-only PDFs rendered directly from the saved PPTX files, with notes hidden. PowerPoint
or a separate local office application can produce them. Preserve the original files and record
the renderer version. Poppler's `pdftotext` must be on PATH. The inspector reads the local PDFs
and saved scenes. It never launches a model, opens an account or sends deck contents anywhere.

Place each PDF beside its PPTX with the same stem, or pass a flat directory containing
`fixed-ai-01.pdf`, `fixed-ai-02.pdf` and so on. For example, run this on a complete candidate stage.

```sh
quality=playwright/live-presentation/quality
python3 -B "$quality/inspect_exports.py" "$PRESENTATION_BENCHMARK_DIR/after" \
  --pdf-dir "$PRESENTATION_BENCHMARK_DIR/after-pdf" > "$PRESENTATION_BENCHMARK_DIR/after-check.csv"
```

For a single ten-deck group, append `--group fixed-ai` or the corresponding group name. A missing
file, unusable text layer, wrong slide count or unexpected aspect ratio fails the command. A nonzero
count of missing tokens, off-page words or substantially overlapping word boxes also fails it.
The CSV contains counts only. Compare each flagged page visually. Font substitutions, PDF text
extraction and repeated axis labels can affect the result. Check units, labels, color contrast,
image coverage and native editability separately. These checks cannot establish whether the model
chose the right evidence or verify that a different Office build will render the same way.

### Local export observations from 2026-12-17

Web `9c0ab7063` and Cloud `9fd52af33` were checked with the supplied kit. Codex supplied
the assessments and slide plans to an in-process Cloud service. The worker generated and
exported the decks. Chromium rendered the saved scenes and LibreOffice rendered the PPTX
files. These checks cover the output path. A separate unassisted run with local Qwen 3.5
4B exported none of the ten fixed AI-design cases. See the Cloud presentation guide for
the failure stages. Keep both local runs out of the live release scorecard.

| Cases | Decks | Slides | Native tables | Native charts |
| --- | ---: | ---: | ---: | ---: |
| 01–10, six slides, AI design | 10 | 60 | 8 | 1 |
| 05, six slides, imported template | 1 | 6 | 1 | 1 |
| 05, Auto, AI design | 1 | 5 | 1 | 1 |
| 05, Auto, imported template | 1 | 4 | 1 | 1 |

The ten fixed AI-design decks retained all 30 selected figures. The 75 slides passed the
browser fit and PDF text and geometry checks. Keep these manual checks when repeating the run.

- In case 01, check that metric labels distinguish the actual, target and previous period.
  Two comparison slides inherited the source column heading “Meaning” despite fitting the canvas.
- In case 05, check the workbook for counts of 15 and 12. Verify that the slide explains
  the overlap among 24 accounts and the allocation table keeps 10, 6 and 2 engineer-weeks
  editable. The Auto template displayed 15 only as a chart
  label, so the kit's text checker missed it. Web placed values below the bars and LibreOffice
  placed them above. Compare the categories and values in both views.
- In cases 04 and 10, review the prominence of 28% customer concentration and 1.64 years
  estimated simple payback at thumbnail size. Both appeared in the exported text but were
  less prominent than in the supplied Astra examples.

## Capture live releases when authorized

1. Record the running Web, Cloud, AI and provider builds, selected presentation role, prompt
   version and test allowance. Use dedicated test data and confirm the actual proxy route,
   provider budget, shared response allowance, slide allowance and export allowance. A paid
   workspace label alone cannot establish the spending cap. Keep the deployment and role
   constant across the two runs except for the candidate code. Do not use a production role.
2. Follow the [local environment setup](../README.md) for `PRESENTATION_LIVE_WEB_ORIGIN`,
   `PRESENTATION_LIVE_GATEWAY_ORIGIN`, `APPFLOWY_DEV_API_PROXY_TARGET`, the verified
   `PRESENTATION_LIVE_WORKSPACE_ID`, `PRESENTATION_LIVE_WORKSPACE_NAME` and the private
   `PRESENTATION_LIVE_EMAIL` and `PRESENTATION_LIVE_PASSWORD`. Use a local Vite instance
   pointing to that verified hosted test ingress. Keep credentials out of files and arguments.
   The runner checks loopback configuration. The operator must confirm the actual route.
3. To measure the baseline, run the baseline production sources in separate worktrees. Copy
   only `playwright.presentation-quality.config.ts`, `playwright/live-presentation/login.ts`
   and this `quality/` directory into that Web checkout so Vite serves the harness. Use the
   baseline's existing adapters, components and server. Repeat with the candidate worktrees.
   Set `PRESENTATION_BENCHMARK_BUILDS` each time to the verified build identifiers and model
   configuration label. Keep credentials out of that label. Use the same benchmark directory.
4. Run the following from the Web checkout serving the chosen release. Each invocation with
   `PRESENTATION_BENCHMARK_LIVE=yes` can spend the full allowance for that stage. Run one
   stage at a time. Set the stage to `after` only after switching all services and build labels.

```sh
PRESENTATION_BENCHMARK_STAGE=before PRESENTATION_BENCHMARK_LIVE=yes \
  node_modules/.bin/playwright test -c playwright.presentation-quality.config.ts
```

A fresh page prevents result reuse. Page IDs and revisions consequently differ. Compare HTML
and instruction hashes, captured text and table structure before comparing models. The runner
uses the real editor and template review UI, then the Web adapters for assessment, generation,
export and reopen. It saves the authorized source projection, versioned slide plan, exact scene,
full-size canvas and thumbnail images, PPTX, job metadata, prompt checksum, palette and usage.
The reviewed template is reused across both template groups of the same stage.

A completed folder is skipped on restart. An incomplete folder stops the run because the last
request could have succeeded. Reconcile its page and job IDs with the service before authorizing
another attempt. Preserve the folder and any PPTX under a separate private retries directory.
Never replace a failure with a silent rerun. Do not publish source files or receipts in logs.

## Trace actual execution

`result.json` captures the public artifact's model selector, request settings and usage around
each operation. In an authorized test database this read-only query selects only private
execution metadata for the given workspace and generation job. Bind both parameters.

```sql
SELECT id, state, context -> 'selection' AS selected,
       context -> 'review' AS review,
       context -> 'correctionAttempted' AS correction_attempted
FROM af_presentation_job
WHERE workspace_id = $1 AND id = $2
```

Keep the result in a private sidecar. Select the actual provider and model from each attempt
and record any difference from the selection. Reconcile actual charges against the authorized
ingress and provider receipts. Estimated prompt tokens and elapsed milliseconds do not establish
billed usage. On older builds use available execution receipts and mark missing data unknown.
Use the authorized test prompt inspector for exact model-visible input. The browser source file
is an evidence projection. If correction occurred, `plan.json` is the final accepted answer.

To isolate the model, select Astra in a separate test deployment using the existing presentation
role if available. Run the same command with stage `astra-appflowy` and a new build label.
This adds ten fixed-six automatic decks. Compare with a separately approved direct Astra run
using the same ten fixed sources, audience, exact instructions and search disabled. Record
direct model identity, timing and usage. Keep historical Astra files separate. Compare the
input, plan, scene and Office rendering to locate extraction, reasoning and layout failures.

## Score and decide

```sh
root="$PRESENTATION_BENCHMARK_DIR"
kit="$HOME/Downloads/PPT-Before-After"
for group in fixed-ai fixed-template auto-ai auto-template; do
  python3 -B "$kit/check.py" "$root/before/$group" "$root/after/$group" > "$root/$group.csv"
done
python3 -B playwright/live-presentation/quality/benchmark.py compare "$root"
```

To include the supplied direct Astra examples in the blind review, add
`--astra "$root/../reference/astra"` to the compare command before its first run. Supply
ten six-slide folders named `01/slide-001.png` through `10/slide-006.png` at the same resolution
as the Web screenshots. The fixed-six automatic group then has three shuffled presentations.
These are historical references. For the fresh provider comparison use
`--direct-astra /path/to/fresh/renders --astra-appflowy` instead. Verify the direct model and
inputs against the source hashes and receipts first. This places the two releases, direct Astra
and Astra through AppFlowy in four shuffled positions on the same ten cases. The ten extra jobs
must have already completed in the separate `astra-appflowy` stage. The reference switches are
mutually exclusive. The decoded `model-comparison.csv` identifies every side after scoring.

The private `timing-usage.csv` holds 80 rows (90 with Astra through AppFlowy) with generation time, total time through reopen,
job units, response counters and prompt identification. Generation time starts after assessment
and reuse lookup. Fill the actual model, fallback and billing columns from the execution records
and receipts. Leave unknown amounts blank.

Give reviewers only `review/` until their independent ratings are recorded. Keep
`private-key.csv` with the coordinator. In `review/ratings.csv`, record 0 to 3 verified
anchors, 1 to 5 for each of clarity and design, and `pass` or `fail` in all four check columns.
Use the findings column for affected slides, disagreements and explanations. Resolve differences
before decoding the sides. Run `python3 -B playwright/live-presentation/quality/benchmark.py score "$root"`
once to produce `scored-pairs.csv` and the totals. This preserves the blank source scorecard.
The summary counts a match only if both quality scores equal or exceed the reference. The
coordinator must still complete the Office and access review before approving any pair.

Inspect actual presentation mode, PowerPoint with notes hidden, then notes, links, template
identity, editability, chart labels, chart cache and the embedded workbook. The kit checker
misses some chart values. Record findings even when its numeric score is perfect.

The handoff asks for 30/30 correctly interpreted anchors per group, all supported requested
exhibits, no fabricated facts, no clipping or collisions, and matching or beating direct Astra
on clarity and design for at least 8/10 fixed automatic cases. Block on critical omissions,
incorrect claims, broken exports, inaccessible controls or citation regressions. Auto may
legitimately choose six. Compare content preservation as well as slide count.

Run the handoff's additional checks on disposable copies on both releases. Cover a prior
12-slide selection reset to Auto, shortening eight to six, conflicting units, translated
headings, switching manual palettes to Auto, source edits followed by access revocation,
cancellation, retries, reopening at quota, saved maps, old versions, queued jobs, failed
regeneration and worker recovery. Keep those runs separate from the 80 scored jobs.
