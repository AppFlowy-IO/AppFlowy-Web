/** Cloud presentation workflows: request identity, job polling and UI projections. */
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';

import { watchSlideProgress } from './job-progress';
import { DETACH_SLIDE_OBSERVER, forgetSlides, forgetSubmission, pendingSlides, slideLookup, trackSlideSubmission, type PendingSlides } from './pending-slides';
import { jobFailedMessage, presentationErrorMessage, presentationMessage } from './presentation-errors';
import { presentationQuotaReason } from './presentation-policy';
import {
  artifactToDeck, generationRequest, isMapArtifact, reviewedStyleToStyle, serverOptions, sourceSelections,
  sourceToSnapshot, styleReference, type GenerateInput,
} from './server-adapter';
import {
  cancelJob, downloadExport, getArtifactScene, getJob, getPresentationStatus,
  getSession, listDecks, listMaps, listStyleRecords, PresentationAPIError, readArtifact,
  resolveSources, assessSources, reviewStyle, submitExport, submitGeneration, uploadTemplate, findReusableResult, analyzeTemplate,
} from './server-client';

import type {
  Artifact, ArtifactSummary, AssessmentResponse, JobStatus, PresentationScope, PresentationStatus, ReviewedStyle,
  ServerSlidePlan, StoredSession, VersionedId,
} from './server-contract';
import type { GenerationOptions, MindMap, PageSnapshot, PresentationStyle, ReuseStage, SavedDeck, SavedDeckSummary } from './types';

export * from './server-client';
export * from './server-adapter';
export * from './server-contract';

/** The style matters: theme design mode is valid only with the selected theme's identity. */
export async function loadSourceSnapshot(workspaceId: string, pageId: string, options?: Partial<GenerationOptions>, signal?: AbortSignal, style?: PresentationStyle): Promise<PageSnapshot> {
  return sourceToSnapshot(await resolveSources(workspaceId, { sources: [{ pageId }], options: serverOptions(options, style) }, signal), pageId);
}

export function assessPresentation(input: { scope: PresentationScope; source: PageSnapshot; options: GenerationOptions; style?: PresentationStyle }, signal?: AbortSignal): Promise<AssessmentResponse> {
  return assessSources(input.scope, { sources: sourceSelections(input.source), options: serverOptions(input.options, input.style), style: styleReference(input.style) }, signal);
}

/** Starts a scene read beside its artifact read. Its error reaches callers only where they await it, after their artifact checks; an abandoned read never rejects unhandled. */
function sceneRead(scope: PresentationScope, id: string, version: number, signal?: AbortSignal) {
  const scene = getArtifactScene(scope, id, version, signal);

  scene.catch(() => undefined);
  return scene;
}

/** Only the server scene establishes the captured appearance of a saved deck. */
export async function loadSavedDeck(scope: PresentationScope, id: string, version?: number, signal?: AbortSignal): Promise<SavedDeck> {
  const scene = version === undefined ? undefined : sceneRead(scope, id, version, signal);
  const artifact = await readArtifact<ServerSlidePlan>(scope, id, version, signal);

  if (!Array.isArray(artifact.content.slides)) throw new PresentationAPIError(presentationMessage('fileInvalid'), 'ARTIFACT_KIND_MISMATCH', 400);
  const deck = artifactToDeck(artifact, await (scene ?? getArtifactScene(scope, artifact.id, artifact.version, signal)));

  return restoreDeckStyle(scope, deck, undefined, signal);
}

/** A scene captures appearance, while the immutable style owns layouts and editable template slots. */
async function restoreDeckStyle(scope: PresentationScope, deck: SavedDeck, knownStyle?: PresentationStyle, signal?: AbortSignal): Promise<SavedDeck> {
  const reference = deck.style.serverStyle?.reference;

  if (!reference) return deck;
  const known = knownStyle?.serverStyle;

  if (knownStyle && known?.reference.id === reference.id && known.reference.version === reference.version && known.templateSlides.length)
    return { ...deck, style: knownStyle };
  const style = reviewedStyleToStyle((await readArtifact<ReviewedStyle>(scope, reference.id, reference.version, signal)).content);

  return { ...deck, style };
}

/** The panel closed or the signed-in session ended, so the caller must stop. */
function aborted(error: unknown, signal?: AbortSignal): boolean {
  return !!signal?.aborted || (error instanceof DOMException && error.name === 'AbortError');
}

/** Read catalog metadata without rendering scenes for decks the user has not opened. */
export async function listSavedDecks(scope: PresentationScope, signal?: AbortSignal): Promise<SavedDeckSummary[]> {
  const page = await listDecks(scope, undefined, 30, signal);
  const decks: SavedDeckSummary[] = new Array(page.items.length);
  let next = 0;
  const worker = async () => {
    while (!signal?.aborted && next < page.items.length) {
      const index = next++;
      const item = page.items[index];

      try {
        const artifact = await readArtifact<ServerSlidePlan>(scope, item.id, item.version, signal);

        if (!Array.isArray(artifact.content.slides))
          throw new PresentationAPIError(presentationMessage('fileInvalid'), 'ARTIFACT_KIND_MISMATCH', 400);
        decks[index] = {
          id: artifact.id, version: artifact.version, createdAt: artifact.createdAt,
          title: artifact.content.title, slideCount: artifact.content.slides.length,
        };
      } catch (error) {
        if (aborted(error, signal)) throw error;
        // One unavailable artifact must not hide the other authorized catalog entries.
        decks[index] = {
          id: item.id, version: item.version, createdAt: item.createdAt,
          error: error instanceof Error ? error.message : presentationMessage('fileInvalid'),
        };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(4, page.items.length) }, worker));
  if (signal?.aborted) throw abortError();

  return decks;
}

/** One unreadable template must not hide the others. */
export async function listStyles(
  scope: Pick<PresentationScope, 'workspaceId'>, signal?: AbortSignal
): Promise<{ styles: PresentationStyle[]; unreadable: boolean }> {
  const styles: PresentationStyle[] = [];
  let unreadable = false;
  let after: string | undefined;

  do {
    const page = await listStyleRecords(scope, after, 100, signal);

    for (let start = 0; start < page.items.length; start += 4) {
      const batch = await Promise.all(page.items.slice(start, start + 4).map(async (item) => {
        try {
          const record = await readArtifact<ReviewedStyle>(scope, item.id, item.version, signal);

          return reviewedStyleToStyle(record.content, record.origin !== 'reviewed_style', [], record.company ?? item.company);
        } catch (error) {
          if (aborted(error, signal)) throw error;
          unreadable = true;
          return [];
        }
      }));

      styles.push(...batch.flat());
    }

    after = page.nextCursor ?? undefined;
  } while (after);

  return { styles, unreadable };
}

/** The session selection is workspace-wide. Only restore a map in this page's authorized catalog. */
async function findPageMap(
  scope: PresentationScope, selected: VersionedId | null | undefined, signal?: AbortSignal,
): Promise<ArtifactSummary | undefined> {
  let after: string | undefined;
  let latest: ArtifactSummary | undefined;

  do {
    const page = await listMaps(scope, after, 100, signal, scope.pageId);

    for (const item of page.items) {
      if (item.origin === 'structural') continue;
      if (latest && item.id !== selected?.id && item.createdAt <= latest.createdAt) continue;
      // A style save changes a map's origin to "manual". Check the original before
      // restoring a legacy map, even when the session points to the styled version.
      if (item.origin === 'manual' && item.version > 1) {
        const original = await readArtifact<MindMap>(scope, item.id, 1, signal);

        if (original.origin === 'structural') continue;
      }

      if (item.id === selected?.id) return item;
      if (!latest || item.createdAt > latest.createdAt) latest = item;
    }

    after = page.nextCursor ?? undefined;
  } while (after);

  return latest;
}

/** Every deck made from this page that the member may read, newest first. */
async function listPageDecks(scope: PresentationScope, signal?: AbortSignal): Promise<ArtifactSummary[]> {
  const decks: ArtifactSummary[] = [];
  let after: string | undefined;

  do {
    const page = await listDecks(scope, after, 100, signal, scope.pageId);

    decks.push(...page.items);
    after = page.nextCursor ?? undefined;
  } while (after);

  return decks.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** Only the author of a job can read its progress. A deck that cannot be checked counts as
 * somebody else's. Repeated reads would hold up the panel for the deck of another member. */
async function isOwnDeck(scope: PresentationScope, deck: ArtifactSummary, signal?: AbortSignal): Promise<boolean> {
  try {
    const { generationJobId } = await readArtifact(scope, deck.id, deck.version, signal, true);

    return !!generationJobId && await watchSlideProgress(scope, { id: generationJobId }, signal, () => undefined);
  } catch (error) {
    if (aborted(error, signal)) throw error;
    return false;
  }
}

/** Limits the reads on a page where other members keep making decks. */
const AUTHOR_CHECKS = 3;

/** The list holds the decks of every member. An older server does not say whose they are, so
 * the newest ones are checked. */
async function newestOwnDeck(scope: PresentationScope, decks: ArtifactSummary[], signal?: AbortSignal): Promise<ArtifactSummary | undefined> {
  if (decks.some((deck) => deck.own !== undefined)) return decks.find((deck) => deck.own);
  const newest = decks.slice(0, AUTHOR_CHECKS);
  const own = await Promise.all(newest.map((deck) => isOwnDeck(scope, deck, signal)));

  return newest.find((_, index) => own[index]);
}

/**
 * Opening a deck selects it in the session and dates the session. A deck of this member that is
 * newer than that date therefore finished after its panel closed, perhaps on another device, and
 * was never opened. It comes before the selected deck. If the session selects nothing on this
 * page, the member's newest deck opens, and the newest one of another member only if there is none.
 */
async function restorePageDeck(scope: PresentationScope, sessionRead: Promise<StoredSession | null | undefined>, signal?: AbortSignal) {
  const [session, decks] = await Promise.all([sessionRead, listPageDecks(scope, signal)]);
  // The session is workspace-wide. Only restore a deck in this page's authorized catalog.
  const selected = session ? decks.find((deck) => deck.id === session.payload.artifact?.id) : undefined;
  const own = await newestOwnDeck(scope, session && selected
    ? decks.filter((deck) => Date.parse(deck.createdAt) > Date.parse(session.updatedAt)) : decks, signal);
  let unreadable = false;

  for (const item of new Set([own, selected ?? decks[0]])) {
    if (!item) continue;
    try {
      const deck = await loadSavedDeck(scope, item.id, item.version, signal);

      return { deck, own: item === own || item === selected, unopened: !!selected && item === own, unreadable };
    } catch (error) {
      if (aborted(error, signal)) throw error;
      unreadable = true;
    }
  }

  return { own: false, unopened: false, unreadable };
}

/** A member who may not read the session still sees the decks. Nobody knows then what it selects, if anything. */
function withoutSession(error: unknown): undefined {
  if (!(error instanceof PresentationAPIError) || ![403, 404].includes(error.status)) throw error;
  return undefined;
}

/** The deck that the page opens with now, by the same rule as `loadPresentation`. */
export function loadPageDeck(scope: PresentationScope) {
  return restorePageDeck(scope, getSession(scope).catch(withoutSession));
}

/** A tab reads the deck of its job within seconds, unless its computer slept. */
const LATE_READ_MS = 5 * 60 * 1000;

/**
 * Tells whether selecting this deck would hide a later one. While this computer slept, the member may
 * have made that one on another device and closed the panel before it was finished.
 */
async function hidesLaterDeck(
  scope: PresentationScope, { createdAt }: SavedDeck, signal?: AbortSignal, known?: ArtifactSummary[]
): Promise<boolean> {
  if (!known && Date.now() - Date.parse(createdAt) < LATE_READ_MS) return false;
  const decks = known ?? await listPageDecks(scope, signal).catch(() => []);

  return !!await newestOwnDeck(scope, decks.filter((deck) => Date.parse(deck.createdAt) > Date.parse(createdAt)), signal);
}

/** The deck's source page is identified by its membership in that page's deck list. */
export async function deckBelongsToPage(scope: PresentationScope, deckId: string, signal?: AbortSignal): Promise<boolean> {
  let after: string | undefined;

  do {
    const page = await listDecks(scope, after, 100, signal, scope.pageId);

    if (page.items.some((item) => item.id === deckId)) return true;
    after = page.nextCursor ?? undefined;
  } while (after);

  return false;
}

/** Preserve a selected map version only after establishing that its source includes this page. */
export async function loadSavedMap(scope: PresentationScope, saved: VersionedId | null | undefined, signal?: AbortSignal): Promise<Artifact<MindMap> | undefined> {
  const map = await findPageMap(scope, saved, signal);

  if (!map) return undefined;
  const version = saved?.id === map.id ? saved.version : map.version;
  const record = await readArtifact(scope, map.id, version, signal);

  if (!isMapArtifact(record))
    throw new PresentationAPIError(presentationMessage('general'), 'ARTIFACT_KIND_MISMATCH', 400);
  return record;
}

export interface LoadedPresentation {
  status: PresentationStatus; session: StoredSession | null | undefined; warnings: string[]; styles: PresentationStyle[];
  map?: MindMap; mapArtifact?: Artifact<MindMap>; deck?: SavedDeck;
  /** This member made or opened the deck. Otherwise it is the newest one of another member. */
  own: boolean;
  /** The deck finished after its panel closed, so the session still selects an older one. */
  unopened: boolean;
  /** Tells the reader what was left out because it could not be read. Loading again may bring it back. */
  unreadable: string;
}
export async function loadPresentation(scope: PresentationScope, signal?: AbortSignal, restoreDeck = false, restoreMap = true): Promise<LoadedPresentation> {
  const warnings: string[] = [];
  const sessionRead = getSession(scope, signal).catch((error: unknown) => {
    warnings.push(presentationMessage('settingsUnavailable'));
    // Do not invent revision zero: an inaccessible existing session cannot safely be overwritten.
    return withoutSession(error);
  });
  const [status, session, templates, mapArtifact, restored] = await Promise.all([
    getPresentationStatus(scope, signal, restoreDeck ? slideLookup(scope) : undefined), sessionRead, listStyles(scope, signal),
    // The saved map pointer restores the independent mind-map view, not PPT guidance.
    restoreMap ? sessionRead.then((stored) => loadSavedMap(scope, stored?.payload.narrative, signal)) : undefined,
    restoreDeck ? restorePageDeck(scope, sessionRead, signal) : undefined,
  ]);

  return {
    status, session, styles: templates.styles, warnings, map: mapArtifact?.content, mapArtifact,
    deck: restored?.deck, own: !!restored?.own, unopened: !!restored?.unopened,
    unreadable: [
      restored?.unreadable && presentationMessage('deckUnreadable'),
      templates.unreadable && presentationMessage('templatesUnreadable'),
    ].filter(Boolean).join(' '),
  };
}

export async function importPresentationTemplate(scope: Pick<PresentationScope, 'workspaceId'>, file: File, signal?: AbortSignal): Promise<PresentationStyle> {
  const candidate = await uploadTemplate(scope, file, signal);

  return reviewedStyleToStyle(candidate.style, candidate.requiresReview, candidate.warnings);
}

export async function reviewPresentationStyle(scope: Pick<PresentationScope, 'workspaceId'>, style: PresentationStyle, signal?: AbortSignal, company?: boolean): Promise<PresentationStyle> {
  if (!style.serverStyle || !style.serverVersion) throw new PresentationAPIError(presentationMessage('templateInvalid'), 'TEMPLATE_NOT_SAVED', 400);
  const record = await reviewStyle(scope, style.id, style.serverVersion, style.serverStyle, signal, company);

  return reviewedStyleToStyle(record.content, false, style.compatibilityWarnings, record.company ?? style.company);
}

export async function analyzePresentationTemplate(scope: Pick<PresentationScope, 'workspaceId'>, style: PresentationStyle, signal?: AbortSignal): Promise<PresentationStyle> {
  if (!style.serverStyle || !style.serverVersion) throw new PresentationAPIError(presentationMessage('templateInvalid'), 'TEMPLATE_NOT_SAVED', 400);
  const record = await analyzeTemplate(scope, style.id, style.serverVersion, signal);

  return reviewedStyleToStyle(record.content, record.origin !== 'reviewed_style', style.compatibilityWarnings, record.company ?? style.company);
}

export const reviewPresentationTemplate = reviewPresentationStyle;

function abortError(): DOMException { return new DOMException('The operation was aborted.', 'AbortError'); }

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }

    const onAbort = () => { clearTimeout(timer); reject(abortError()); };

    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const terminal = (job: JobStatus) => ['succeeded', 'failed', 'canceled'].includes(job.state);

/** First poll delay; later polls back off so long generations do not poll every second. */
export const JOB_POLL_INITIAL_MS = 1000;
/** Longest delay between polls of a running job. */
export const JOB_POLL_MAX_MS = 5000;
/** The server may work on a job for hours. Once it has run this long, read it less often. */
const LONG_JOB_MS = 10 * 60 * 1000;
const LONG_JOB_POLL_MAX_MS = 30 * 1000;
/** The server ends a stream after five minutes. One that lasted this long is worth opening again. */
const WORKING_STREAM_MS = 60 * 1000;

/** Stream or poll durable status until the server reports the end of the job, however long it
 * takes. Detaching the slide panel never cancels a job. */
export async function waitForJob(
  scope: Pick<PresentationScope, 'workspaceId'>,
  initial: JobStatus,
  signal?: AbortSignal,
  onJob?: (job: JobStatus) => void,
  onAbort: 'cancel' | 'detach' = 'cancel'
): Promise<JobStatus> {
  const session = captureTokenSession();
  const started = Date.now();
  const longestDelay = () => Date.now() - started < LONG_JOB_MS ? JOB_POLL_MAX_MS : LONG_JOB_POLL_MAX_MS;
  let job = initial;
  let delay = JOB_POLL_INITIAL_MS;
  let subscribe = initial.kind === 'slides' && initial.progressStream === true;
  let retryStatus = false;

  try {
    for (;;) {
      if (signal?.aborted || !isTokenSessionCurrent(session)) throw abortError();
      onJob?.(job);
      if (terminal(job)) {
        if (job.state !== 'succeeded') {
          const reason = job.errorReason ?? (job.state === 'canceled' ? 'JOB_CANCELED' : 'GENERATION_FAILED');

          // A failed job reports why through its reason, such as an AI provider without credit.
          const upgradeRequired = presentationQuotaReason(reason);
          const message = presentationErrorMessage(reason, job.kind);

          throw new PresentationAPIError(message ?? jobFailedMessage(job.kind), reason, upgradeRequired ? 402 : 409, false, { jobId: job.id, state: job.state, ...(upgradeRequired && { upgradeRequired }) });
        }

        return job;
      }

      if (subscribe && !retryStatus) {
        const opened = Date.now();

        await watchSlideProgress(scope, job, signal, (stage) => {
          const state = stage === 'queued' || stage === 'validating' ? stage : 'running';

          job = { ...job, state, progressStage: stage };
          onJob?.(job);
        });
        subscribe = Date.now() - opened >= WORKING_STREAM_MS;
      } else {
        await pause(delay, signal);
      }

      if (signal?.aborted || !isTokenSessionCurrent(session)) throw abortError();
      try {
        const next = await getJob(scope, job.id, signal);

        retryStatus = false;
        // A status read has no stage. Keep the last one until the next stream names it again.
        job = subscribe && !terminal(next) ? { ...next, progressStage: job.progressStage } : next;
        delay = Math.min(Math.round(delay * 1.5), longestDelay());
      } catch (error) {
        // A failed status read does not end the durable job. Keep polling it, honoring any
        // server-requested delay; permanent errors and aborts still end the wait.
        if (!(error instanceof PresentationAPIError) || !error.retryable) throw error;
        // Back off and confirm the job is still running before reopening a long-lived stream.
        retryStatus = true;
        delay = Math.max(Math.min(delay * 2, longestDelay()), (error.retryAfterSecs ?? 0) * 1000);
      }
    }
  } catch (error) {
    const detached = onAbort === 'detach' || (job.kind === 'slides' && signal?.reason === DETACH_SLIDE_OBSERVER);

    // The same member may cancel after another tab renewed the sign-in, but nobody else may.
    if (signal?.aborted && !detached && !terminal(job) && captureTokenSession().userId === session.userId) {
      try { onJob?.(await cancelJob(scope, job.id)); } catch { /* Keep the durable key so a retry can recover an uncertain cancellation. */ }
    }

    throw error;
  }
}

/** A link opens an existing job under the viewer's sign-in. Leaving the page only detaches
 * this observer, even for exports. Never select the deck in the viewer's editing session. */
export function observePresentationJob(
  workspaceId: string,
  jobId: string,
  exportOnly: boolean,
  signal: AbortSignal,
  onJob: (job: JobStatus) => void
): Promise<SavedDeck | 'download'> {
  const scope = { workspaceId };
  const invalid = () => new PresentationAPIError(presentationMessage('fileInvalid'), 'INVALID_PRESENTATION_JOB', 400);

  return acrossSignIns(async () => {
    const initial = await getJob(scope, jobId, signal);

    if (initial.kind !== 'export' && (exportOnly || initial.kind !== 'slides')) throw invalid();
    const job = await waitForJob(scope, initial, signal, (current) => {
      if (current.id !== jobId || current.kind !== initial.kind) throw invalid();
      if (!terminal(current) && !['queued', 'running', 'validating'].includes(current.state)) throw invalid();
      onJob(current);
    }, 'detach');

    if (job.kind === 'export') return 'download' as const;
    const { artifactId, resultVersion } = job;

    if (!artifactId || !resultVersion || !Number.isSafeInteger(resultVersion) || resultVersion < 1) throw invalid();
    const [artifact, scene] = await Promise.all([
      readArtifact<ServerSlidePlan>(scope, artifactId, resultVersion, signal),
      getArtifactScene(scope, artifactId, resultVersion, signal),
    ]);

    if (artifact.workspaceId !== workspaceId || artifact.id !== artifactId || artifact.version !== resultVersion ||
      !Array.isArray(artifact.content.slides) || !artifact.content.slides.length ||
      artifact.content.slides.length !== scene.slides.length) throw invalid();
    return artifactToDeck(artifact, scene);
  }, signal);
}

/** Another tab can renew the sign-in of the same member. The job goes on, so `follow` it again. */
async function acrossSignIns<T>(follow: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  const session = captureTokenSession();

  try {
    return await follow();
  } catch (error) {
    const renewed = !isTokenSessionCurrent(session) && captureTokenSession().userId === session.userId;

    if (!renewed || signal?.aborted || !aborted(error)) throw error;
    return acrossSignIns(follow, signal);
  }
}

export interface GenerationResult {
  job: JobStatus; artifact: Artifact<ServerSlidePlan | MindMap>; result: ServerSlidePlan | MindMap;
  status: PresentationStatus; deck?: SavedDeck; map?: MindMap;
  /** The member made a later deck, which selecting this one would hide. */
  hidesLaterDeck?: boolean;
}
async function submitWithRetry(input: GenerateInput, requestId: string, signal?: AbortSignal): Promise<JobStatus> {
  const body = generationRequest(input, requestId);
  const session = captureTokenSession();

  // An accepted POST may have reserved quota. Keep the original submission alive
  // long enough to obtain the job ID even if the panel closes during admission.
  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted || !isTokenSessionCurrent(session)) throw abortError();
    try {
      return await submitGeneration(input.scope, body, body.task === 'slides' ? undefined : signal);
    } catch (error) {
      if (body.task !== 'slides' || attempt >= 2 || !(error instanceof PresentationAPIError) || !error.retryable) throw error;
      if ((error.retryAfterSecs ?? 0) > 15 || [401, 402, 403].includes(error.status)) throw error;
      await pause(Math.max(500 * 3 ** attempt, (error.retryAfterSecs ?? 0) * 1000), signal);
    }
  }
}

function generationKey(input: GenerateInput) {
  return stableJson({ userId: captureTokenSession().userId, workspaceId: input.scope.workspaceId, request: generationRequest(input, '') });
}

/** A reload can compare saved settings before it has the source revisions in the full request. */
export function slideSetupHash(options: GenerationOptions, style?: PresentationStyle) {
  return digest(stableJson({
    ...serverOptions(options, style),
    style: style?.serverStyle?.reference,
    // Cloud serializes absent optional flags as null.
    preconfigure: options.preconfigure ?? null,
    instructionsEnabled: options.instructionsEnabled ?? null,
  }));
}

export async function runGeneration(input: GenerateInput, signal?: AbortSignal, onJob?: (job: JobStatus) => void, onRefused?: () => void): Promise<GenerationResult> {
  const session = captureTokenSession();
  const requestId = input.requestId ?? crypto.randomUUID();
  const admission = submitWithRetry(input, requestId, signal);
  const initial = await (input.task === 'slides'
    ? trackSlideSubmission(input.scope, admission, requestId, digest(generationKey(input)), slideSetupHash(input.options, input.style))
    : admission);

  if (!isTokenSessionCurrent(session)) throw abortError();
  const job = await waitForJob(input.scope, initial, signal, (next) => {
    if (next.kind === 'slides' && (next.state === 'failed' || next.state === 'canceled')) forgetSlides(input.scope, next.id);
    onJob?.(next);
  });
  const [result, status] = await Promise.all([
    endIfRefused(loadGenerationResult(input, job, signal), () => { forgetSlides(input.scope, job.id); onRefused?.(); }),
    getPresentationStatus(input.scope, signal),
  ]);

  if (job.kind === 'slides' && !signal?.aborted) forgetSlides(input.scope, job.id);
  return { ...result, status, hidesLaterDeck: !!result.deck && await hidesLaterDeck(input.scope, result.deck, signal) };
}

/** Reattach to the current page's accepted job. Never POST, re-assess, or spend another slide. */
export function resumeSlideGeneration(
  scope: PresentationScope, pending: PendingSlides,
  signal: AbortSignal, onJob: (job: JobStatus) => void
) {
  return acrossSignIns(() => followSlides(scope, pending, signal, onJob), signal);
}

async function followSlides(
  scope: PresentationScope, pending: PendingSlides,
  signal: AbortSignal, onJob: (job: JobStatus) => void
) {
  const session = captureTokenSession();
  const receipt = await pending.receipt;

  if (!receipt || signal.reason === DETACH_SLIDE_OBSERVER || !isTokenSessionCurrent(session)) throw abortError();
  const { requestId, requestHash } = receipt;
  let jobId = receipt.jobId;

  // A reload may arrive during assessment, before the server commits the job.
  // Allow admission to finish without replaying the billable POST. A definite
  // miss on an older server returns control to the original idempotent retry.
  if (!jobId && requestId) {
    // Allow up to 85s of backoff for the server's source assessment. A
    // transient lookup failure must not erase the original request identity.
    const attempts = 11;
    let retryAfterMs = 0;

    for (let attempt = 0; attempt < attempts; attempt++) {
      if (!isTokenSessionCurrent(session)) throw abortError();
      await pause(Math.max(retryAfterMs, Math.min(1000 * 2 ** attempt, 10000)), signal);
      if (!isTokenSessionCurrent(session)) throw abortError();
      let slideJobId: string | null | undefined;

      try {
        ({ slideJobId } = await getPresentationStatus(scope, signal, { sourcePageId: scope.pageId, slideRequestId: requestId }));
        retryAfterMs = 0;
      } catch (error) {
        if (!(error instanceof PresentationAPIError) || !error.retryable || attempt === attempts - 1 || (error.retryAfterSecs ?? 0) > 15) throw error;
        retryAfterMs = (error.retryAfterSecs ?? 0) * 1000;
        continue;
      }

      if (!isTokenSessionCurrent(session)) throw abortError();
      if (slideJobId === undefined) break;
      if (!slideJobId) continue;
      const recovered = await pendingSlides(scope, slideJobId)?.receipt;

      jobId = recovered?.jobId;
      break;
    }

    if (!jobId) forgetSubmission(scope, requestId);
  }

  if (!jobId) throw new PresentationAPIError(jobFailedMessage('slides'), 'JOB_NOT_FOUND', 404);
  const acceptedId = jobId;
  const done = () => {
    if (captureTokenSession().userId !== session.userId) return;
    forgetSlides(scope, acceptedId);
    if (requestHash && requestId && storedRequestId(requestHash) === requestId) storeRequestId(requestHash, undefined);
  };

  let initial: JobStatus;

  // Confirm the receipt before acting on Cancel, even when the click raced admission.
  // waitForJob handles the aborted signal once we know this is a live slide job.
  for (let attempt = 0; ; attempt++) {
    if (signal.reason === DETACH_SLIDE_OBSERVER || !isTokenSessionCurrent(session)) throw abortError();
    try {
      initial = await getJob(scope, jobId);
      if (initial.id !== jobId || initial.kind !== 'slides') throw new PresentationAPIError(jobFailedMessage('slides'), 'INVALID_JOB_RESULT', 404);
      break;
    } catch (error) {
      if (!(error instanceof PresentationAPIError)) throw error;
      if ([403, 404].includes(error.status)) { done(); throw error; }

      if (!error.retryable || attempt >= 2 || (error.retryAfterSecs ?? 0) > 15) throw error;
      await pause(Math.max(JOB_POLL_INITIAL_MS * 2 ** attempt, (error.retryAfterSecs ?? 0) * 1000), signal);
    }
  }

  const job = await waitForJob(scope, initial, signal, (next) => {
    if (next.state === 'failed' || next.state === 'canceled') done();
    onJob(next);
  });

  const decks = await listPageDecks(scope, signal);

  if (!job.artifactId || !job.resultVersion || !decks.some((deck) => deck.id === job.artifactId)) {
    done();
    throw new PresentationAPIError(presentationMessage('fileInvalid'), 'INVALID_JOB_RESULT', 404);
  }

  const [deck, status] = await Promise.all([
    endIfRefused(loadSavedDeck(scope, job.artifactId, job.resultVersion, signal), done), getPresentationStatus(scope, signal),
  ]);

  if (signal.aborted) throw abortError();
  done();
  return { deck, status, hidesLaterDeck: await hidesLaterDeck(scope, deck, signal, decks) };
}

/** Reads an authorized saved result without submitting a generation operation. */
export async function openReusableGeneration(input: GenerateInput, signal?: AbortSignal): Promise<GenerationResult> {
  const result = await tryOpenReusableGeneration(input, signal);

  if (!result) throw new PresentationAPIError(presentationMessage('resultOutdated'), 'SOURCE_REVISION_CONFLICT', 409);
  return result;
}

/** Revalidate and open a matching saved result before spending a new model call. */
export async function tryOpenReusableGeneration(
  input: GenerateInput,
  signal?: AbortSignal,
  onProgress?: (stage: ReuseStage) => void
): Promise<GenerationResult | null> {
  onProgress?.('checking');
  const job = await findReusableResult(input.scope, generationRequest(input, crypto.randomUUID()), signal);

  if (signal?.aborted) throw abortError();
  if (!job) return null;
  onProgress?.('opening');
  const [result, status] = await Promise.all([loadGenerationResult(input, job, signal), getPresentationStatus(input.scope, signal)]);

  return { ...result, status };
}

/** Calls `end` if Cloud refuses to show a finished deck or map. Asking for the same job again would not help. */
async function endIfRefused<T>(result: Promise<T>, end: () => void): Promise<T> {
  try {
    return await result;
  } catch (error) {
    if (error instanceof PresentationAPIError && !error.retryable && [400, 403, 404].includes(error.status)) end();
    throw error;
  }
}

async function loadGenerationResult(input: GenerateInput, job: JobStatus, signal?: AbortSignal): Promise<Omit<GenerationResult, 'status'>> {

  if (!job.artifactId || !job.resultVersion) throw new PresentationAPIError(jobFailedMessage(job.kind), 'INVALID_JOB_RESULT', 502);
  const deckScene = job.kind === 'slides' ? sceneRead(input.scope, job.artifactId, job.resultVersion, signal) : undefined;
  const artifact = await readArtifact<ServerSlidePlan | MindMap>(input.scope, job.artifactId, job.resultVersion, signal);

  if ('slides' in artifact.content) {
    const scene = await (deckScene ?? getArtifactScene(input.scope, artifact.id, artifact.version, signal));
    const deck = await restoreDeckStyle(input.scope,
      artifactToDeck(artifact as Artifact<ServerSlidePlan>, scene, input.source, input.options), input.style, signal);

    return { job, artifact, result: artifact.content, deck };
  }

  return { job, artifact, result: artifact.content, map: artifact.content };
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, entry) => entry && typeof entry === 'object' && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map((key) => [key, entry[key]])) : entry);
}

/** A reload within this window resubmits the same operation and replays its durable job. The
 * server may still finish an interrupted job for a day, so a new ID could pay for it twice. */
const PENDING_GENERATION_TTL_MS = 24 * 60 * 60 * 1000;
const PENDING_GENERATION_PREFIX = 'appflowy.presentation.pending-generation.';

/** Compact 53-bit string hash; storage keeps only this digest of the request, never its content. */
function digest(value: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;

  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);

    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }

  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function storedRequestId(key: string): string | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(PENDING_GENERATION_PREFIX + key) ?? 'null') as { requestId?: unknown; savedAt?: unknown } | null;

    if (typeof value?.requestId !== 'string' || typeof value.savedAt !== 'number' || Date.now() - value.savedAt > PENDING_GENERATION_TTL_MS) return undefined;
    return value.requestId;
  } catch {
    return undefined;
  }
}

function storeRequestId(key: string, requestId: string | undefined) {
  try {
    if (requestId) sessionStorage.setItem(PENDING_GENERATION_PREFIX + key, JSON.stringify({ requestId, savedAt: Date.now() }));
    else sessionStorage.removeItem(PENDING_GENERATION_PREFIX + key);
  } catch {
    // Storage is a convenience; the in-memory operation still deduplicates retries in this page.
  }
}

/**
 * Retain the same operation across uncertain transport failures, including post-success reads.
 * The pending identity also survives a reload in this tab, so resubmitting the same request
 * replays the running job instead of reserving and charging a second one.
 */
export function createGenerationRunner() {
  let pending: { key: string; requestId: string; session: ReturnType<typeof captureTokenSession> } | undefined;

  return async function run(input: GenerateInput, signal?: AbortSignal, onJob?: (job: JobStatus) => void): Promise<GenerationResult> {
    const key = digest(generationKey(input));
    const stored = storedRequestId(key);

    if (!pending || pending.key !== key || !isTokenSessionCurrent(pending.session)) {
      pending = { key, requestId: input.requestId ?? stored ?? crypto.randomUUID(), session: captureTokenSession() };
    }

    const operation = pending;
    // The job failed, or Cloud refuses its result. The next click needs a new ID.
    let ended = false;
    // The server has the job from its first report on. Until it ends, a new ID would pay for another one.
    let accepted = false;
    // The job of an earlier click had already failed. This click needs one of its own.
    let outdated = false;

    storeRequestId(key, operation.requestId);
    try {
      const result = await acrossSignIns(() => runGeneration({ ...input, requestId: operation.requestId }, signal, (job) => {
        ended ||= job.state === 'failed' || job.state === 'canceled';
        outdated ||= ended && !accepted && operation.requestId === stored && !signal?.aborted;
        accepted = true;
        if (!outdated) onJob?.(job);
      }, () => { ended = true; }), signal);

      if (pending === operation) pending = undefined;
      storeRequestId(key, undefined);
      return result;
    } catch (error) {
      if (pending === operation && (ended || (!accepted && error instanceof PresentationAPIError && !error.retryable && error.status >= 400))) {
        pending = undefined;
        storeRequestId(key, undefined);
      }

      if (outdated) return run(input, signal, onJob);
      throw error;
    }
  };
}

export function exportDeck(scope: PresentationScope, artifact: VersionedId, requestId: string, signal?: AbortSignal, onJob?: (job: JobStatus) => void) {
  return acrossSignIns(async () => {
    const job = await waitForJob(scope, await submitExport(scope, artifact, requestId, signal), signal, onJob);
    const [file, status] = await Promise.all([downloadExport(scope, job.id, signal), getPresentationStatus(scope, signal)]);

    return { ...file, job, status };
  }, signal);
}
