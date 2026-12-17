/** Loaded by the isolated Vite test page only. Use the ordinary Web adapters and canvas. */
import '../../../src/components/presentation/presentation.css';
import { createRoot } from 'react-dom/client';

import {
  assessPresentation, exportDeck, loadSavedDeck, loadSourceSnapshot, runGeneration, tryOpenReusableGeneration,
} from '../../../src/components/presentation/presentation-client';
import {
  generationRequest, reviewedStyleToStyle, themeToStyle,
} from '../../../src/components/presentation/server-adapter';
import { getPresentationStatus, PresentationAPIError, readArtifact } from '../../../src/components/presentation/server-client';
import ServerSlideCanvas, { ServerSlideSceneProvider } from '../../../src/components/presentation/ServerSlideCanvas';

import type { JobStatus, PresentationScope, ReviewedStyle, VersionedId } from '../../../src/components/presentation/server-contract';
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

async function capture(scope: PresentationScope, task: Case, template: VersionedId | null, record: (job: JobStatus) => void) {
  const started = performance.now();
  const before = await getPresentationStatus(scope);

  if (before.plan !== 'paid' || !before.remainingSlides || before.exportAvailable === false)
    throw new Error('Verify workspace generation and export allowance.');

  const options = task.options;
  const style = template
    ? reviewedStyleToStyle((await readArtifact<ReviewedStyle>(scope, template.id, template.version)).content, false)
    : undefined;
  const source = await loadSourceSnapshot(scope.workspaceId, scope.pageId, options, undefined, style);
  const resolved = source.serverSource;

  if (!resolved || !resolved.sources.some((item) => item.pageId === scope.pageId))
    throw new Error('The imported source is unavailable.');
  const content = JSON.stringify(resolved.blocks).replace(/,/g, '');

  if (task.anchors.some((value) => !content.includes(value.replace(/,/g, ''))))
    throw new Error('Source import missed a selected figure. Inspect the editor before generating.');

  const assessment = await assessPresentation({ scope, source, options, style });
  const recommended = before.themes.find((theme) => theme.id === assessment.assessment.recommendedThemeId);

  if (!style && !recommended) throw new Error('Missing recommended palette.');
  const input = {
    task: 'slides' as const, scope, options, source,
    style: style ?? themeToStyle(recommended!), requestId: crypto.randomUUID(),
  };
  const request = generationRequest(input, input.requestId);

  if (request.options.slideCount !== (task.group.startsWith('fixed') ? 6 : null)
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
  const generatedMs = Math.round(performance.now() - submitted);
  const file = await exportDeck(scope, { id: deck.id, version: deck.version }, crypto.randomUUID(), undefined, record);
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
