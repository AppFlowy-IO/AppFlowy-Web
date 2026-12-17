/** Loaded by the isolated Vite test page only. Use the ordinary Web adapters and canvas. */
import '../../../src/components/presentation/presentation.css';
import { createRoot } from 'react-dom/client';

import {
  assessPresentation, exportDeck, loadSavedDeck, loadSourceSnapshot, runGeneration, tryOpenReusableGeneration,
} from '../../../src/components/presentation/presentation-client';
import {
  generationRequest, reviewedStyleToStyle, serverOptions, themeToStyle,
} from '../../../src/components/presentation/server-adapter';
import { getPresentationStatus, PresentationAPIError, readArtifact } from '../../../src/components/presentation/server-client';
import ServerSlideCanvas, { ServerSlideSceneProvider } from '../../../src/components/presentation/ServerSlideCanvas';
import { APPFLOWY_SLIDE_THEMES } from '../../../src/components/presentation/slide-themes';

import type { JobStatus, Json, PresentationScope, ReviewedStyle, ServerSourceBlock, VersionedId } from '../../../src/components/presentation/server-contract';
import type { GenerationOptions } from '../../../src/components/presentation/types';

export interface Case {
  group: string;
  key: string;
  title: string;
  html: string;
  sourceHash: string;
  instructionHash: string;
  options: GenerationOptions;
  anchors: string[];
}

/** Keep terminal job identities even when export, reopening or rendering fails. */
export async function run(scope: PresentationScope, task: Case, template: VersionedId | null) {
  const started = performance.now();
  const events: Array<Pick<JobStatus, 'id' | 'state' | 'kind' | 'errorReason'> & { elapsedMs: number }> = [];
  const record = ({ id, state, kind, errorReason }: JobStatus) => {
    const previous = events[events.length - 1];

    if (previous?.id === id && previous.state === state) return;
    events.push({ id, state, kind, errorReason, elapsedMs: Math.round(performance.now() - started) });
  };

  try {
    const result = await capture(scope, task, template, record);

    return { result, events };
  } catch (error) {
    // The service may already have accepted a paid job. Return its identity even when an
    // export or a client invariant fails. Do not copy private request bodies into the log.
    return { code: error instanceof PresentationAPIError ? error.code : 'CAPTURE_FAILED', events };
  }
}

// Only count visible document and table text. IDs, offsets and reference metadata
// regularly contain digits that coincide with one of the kit's short checks.
function sourceFigures(blocks: ServerSourceBlock[]) {
  const figures = new Set<string>();
  const read = (text: string) => {
    for (const value of text.normalize('NFKC').replace(/−/g, '-').match(/(?<![\d.+-])[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g) ?? [])
      figures.add(value.replace(/,/g, '').replace(/^\+/, ''));
  };
  const field = (value: Json | undefined, name: string) =>
    value && typeof value === 'object' && !Array.isArray(value) ? value[name] : undefined;
  const visit = (block: ServerSourceBlock) => {
    read(block.text);
    const rows = field(field(block.semantic, 'table'), 'rows');

    if (Array.isArray(rows)) for (const row of rows) {
      const cells = field(row, 'cells');

      if (Array.isArray(cells)) for (const cell of cells) {
        const text = field(cell, 'text');

        if (typeof text === 'string') read(text);
      }
    }
    block.children.forEach(visit);
  };

  blocks.forEach(visit);
  return figures;
}

// Several kit checks abbreviate thousands. Expand only amounts actually written
// in full in this case, so a percentage such as 95 cannot match 95,000.
function anchorValue(anchor: string, html: string) {
  const value = anchor.normalize('NFKC').replace(/−/g, '-').replace(/^\+/, '');

  if (/^\d+$/.test(value) && new RegExp('[$€£¥]\\s*' + value + ',000(?!\\d|\\.\\d)').test(html))
    return value + '000';

  return value.replace(/,/g, '');
}

function sameTemplate(actual: VersionedId | null | undefined, approved: VersionedId) {
  return actual?.id === approved.id && actual.version === approved.version;
}

async function capture(scope: PresentationScope, task: Case, template: VersionedId | null, record: (job: JobStatus) => void) {
  const started = performance.now();
  const before = await getPresentationStatus(scope);

  if (before.plan !== 'paid' || !before.remainingSlides || before.exportAvailable === false)
    throw new Error('Verify workspace generation and export allowance.');

  if (task.group.endsWith('template') !== !!template) throw new Error('Missing or unexpected template.');

  const options = task.options;
  const countMode = task.group.startsWith('fixed') ? 'preset' : 'auto';

  if (serverOptions(options).slideCountMode !== countMode) throw new Error('Incorrect slide count mode.');
  const style = template
    ? reviewedStyleToStyle((await readArtifact<ReviewedStyle>(scope, template.id, template.version)).content, false)
    : undefined;
  const source = await loadSourceSnapshot(scope.workspaceId, scope.pageId, options, undefined, style);
  const resolved = source.serverSource;

  if (!resolved || !resolved.sources.some((item) => item.pageId === scope.pageId))
    throw new Error('The imported source is unavailable.');
  const figures = sourceFigures(resolved.blocks);
  const present = (value: string) => figures.has(anchorValue(value, task.html));

  if (!task.anchors.every(present))
    throw new Error('Source import missed a selected figure. Inspect the editor before generating.');

  const assessment = await assessPresentation({ scope, source, options, style });
  const recommended = before.themes.find((theme) => theme.id === assessment.assessment.recommendedThemeId)
    ?? before.themes[0];
  const input = {
    task: 'slides' as const, scope, options, source,
    style: style ?? (recommended ? themeToStyle(recommended) : APPFLOWY_SLIDE_THEMES[0]), requestId: crypto.randomUUID(),
  };
  const request = generationRequest(input, input.requestId);

  if (template ? !sameTemplate(request.style, template) : request.style != null)
    throw new Error('The generation request does not match the approved template.');
  if (request.options.slideCountMode !== countMode || request.options.slideCount !== (countMode === 'preset' ? 6 : null)
    || request.options.allowWebSearch || request.options.reviewOutline || !request.options.instructions)
    throw new Error('The effective request differs from the case.');
  if (await tryOpenReusableGeneration(input)) throw new Error('A reusable result exists. Use a fresh test page.');

  let fresh = false;
  const submitted = performance.now();
  const generation = await runGeneration(input, undefined, (job) => {
    record(job);
    if (['queued', 'running', 'validating'].includes(job.state)) fresh = true;
  });
  const { job, artifact, deck } = generation;
  const scene = deck?.scene?.value;

  if (!fresh || !scene || !deck.version || job.id !== artifact.generationJobId || job.sourceRevision !== source.revision)
    throw new Error('Could not verify fresh generation against this revision.');
  if (template && !sameTemplate(scene.style, template))
    throw new Error('The rendered scene does not match the approved template.');
  const generatedMs = Math.round(performance.now() - submitted);
  const file = await exportDeck(scope, { id: deck.id, version: deck.version }, crypto.randomUUID(), undefined, record);
  if (job.artifactId !== deck.id || job.resultVersion !== deck.version
    || file.job.artifactId !== deck.id || file.job.sourceRevision !== job.sourceRevision)
    throw new Error('The export does not belong to the generated deck and source revision.');
  const reopened = await loadSavedDeck(scope, deck.id, deck.version);
  const afterReopen = await getPresentationStatus(scope);

  if (JSON.stringify(reopened.scene?.value) !== JSON.stringify(scene) ||
      JSON.stringify(file.status.usage) !== JSON.stringify(afterReopen.usage) ||
      file.status.aiResponses.committed !== afterReopen.aiResponses.committed)
    throw new Error('Saved scene or usage changed on reopen.');

  const host = document.createElement('div');

  host.id = 'quality-preview';
  Object.assign(host.style, { position: 'fixed', left: '0', top: '0', width: '1280px', height: '720px', zIndex: '2147483647' });
  document.body.appendChild(host);
  const root = createRoot(host);

  const show = (index: number, miniature = false) => {
    host.style.width = miniature ? '256px' : '1280px';
    host.style.height = miniature ? '144px' : '720px';
    root.render(
      <ServerSlideSceneProvider deck={reopened} scope={scope}>
        <ServerSlideCanvas index={index} miniature={miniature} />
      </ServerSlideSceneProvider>
    );
  };

  Object.assign(window, { qualitySlide: show });
  const pptx = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Export read failed.'));
    reader.readAsDataURL(file.blob);
  });

  return {
    pptx, scene, plan: artifact.content,
    source: {
      title: resolved.title, revision: resolved.revision, blocks: resolved.blocks, references: resolved.references,
      sources: resolved.sources.map(({ original: _original, ...captured }) => captured),
    },
    result: {
      request, assessment, job, exportJob: file.job, reopened: true, generatedMs,
      elapsedMs: Math.round(performance.now() - started),
      sourceHash: task.sourceHash, instructionHash: task.instructionHash,
      style: scene.style, palette: scene.theme.id, providerModel: artifact.providerModel,
      promptBundleVersion: artifact.promptBundleVersion, compiledPromptChecksum: artifact.compiledPromptChecksum,
      usage: [before, generation.status, file.status, afterReopen].map((s) => ({ slides: s.usage, ai: s.aiResponses })),
    },
  };
}
