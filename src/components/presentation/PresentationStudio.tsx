import Dialog from '@mui/material/Dialog';
import { ArrowLeft, FileText, Play, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as MindMapIcon } from '@/assets/icons/mind_map.svg';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { notify } from '@/components/_shared/notify';
import { Button } from '@/components/ui/button';

import { aiMapUnavailableReason } from './ai-map-availability';
import SlideProgressMessage from './SlideProgressMessage';
import { AUTOMATIC_STYLE } from './automatic-style';
import {
  comparableEvidence,
  evidenceSettings,
  type EvidenceSettings,
} from './deck-evidence';
import { templateWasDeleted } from './deletion';
import { documentOutline } from './document-outline';
import DocumentContentProvider from './DocumentContentProvider';
import { DocumentOutlineContext } from './DocumentOutline';
import DocumentPresenter, { BlockContent } from './DocumentPresenter';
import { mindMapNeedsRefresh } from './mindmap-freshness';
import { resolveMapReferences } from './mindmap-references';
import MindMapViewer from './MindMapViewer';
import { DETACH_GENERATION_OBSERVER, generationLookup, pendingMap, pendingSlides } from './pending-generation';
import {
  createGenerationRunner,
  deckBelongsToPage,
  openReusableGeneration,
  tryOpenReusableGeneration,
  editMap,
  exportDeck,
  getPresentationStatus,
  getSession,
  loadPageDeck,
  loadPresentation,
  PresentationAPIError,
  resumeMapGeneration,
  resumeSlideGeneration,
  loadSavedMap,
  loadSourceSnapshot,
  uiOptions,
  saveSession,
  serverOptions,
  slideSetupHash,
} from './presentation-client';
import { presentationMessage } from './presentation-errors';
import { aiMapUpgradeMessage, presentationCapabilities, presentationUpgradeRequired, slideAllowanceMessage, templateUploadLimit } from './presentation-policy';
import PresentationLoading, { MindMapLoading, PresentationState } from './PresentationLoading';
import PresentationPaywall from './PresentationPaywall';
import { isUnreadTemplate, withoutTemplate } from './server-adapter';
import { savedDeckScene } from './server-scene';
import { instructionLength, MAX_INSTRUCTION_CHARACTERS } from './slide-guidance';
import { isSameVersion, type Version } from './slide-history';
import { describeSlideSources, slideSourceIds } from './slide-sources';
import SlidesWorkflow, { type PreparedSlideGeneration } from './SlidesWorkflow';
import { flattenBlocks, splitDocument } from './source';
import { citedBy, readableMap, resolveCitations } from './source-citations';
import { sourceIdentities } from './source-numbering';
import StyleSettings from './StyleSettings';
import { Action, Notice } from './ui';
import { usePresentationStatusRefresh } from './usePresentationStatusRefresh';
import { useReusableGeneration } from './useReusableGeneration';
import { regenerationReference } from './workflow-state';

import type {
  Artifact,
  MindMapStyle,
  PresentationScope,
  PresentationSession,
  PresentationStatus,
  ServerGenerationOptions,
  SlideHistoryEntry,
  StoredSession,
  VersionedId,
} from './server-contract';
import type {
  DeckAction,
  GenerationOptions,
  GenerationStage,
  MindMap,
  Mode,
  PageSnapshot,
  PresentationStyle,
  ReuseStage,
  SavedDeck,
  SlideAssessment,
  SlidesStage,
} from './types';
import './presentation.css';

interface Props {
  workspaceId: string;
  userId: string;
  snapshot: PageSnapshot;
  initialMode?: Mode;
  presentMindMap?: boolean;
  onClose?: () => void;
  onSource?: (id: string, source?: PageSnapshot, saved?: import('./server-scene').SavedCitation) => void;
  canWrite?: boolean;
  onUpgrade?: () => void;
  canManageStyles?: boolean;
  initialDeck?: SavedDeck;
  initialAction?: DeckAction;
  onSetupChange?: (open: boolean) => void;
}

const DEFAULT_OPTIONS: GenerationOptions = {
  designMode: 'auto',
  preconfigure: false,
  tone: 'auto',
  contentDensity: 'auto',
  instructionsEnabled: false,
  layoutPreference: 'auto',
  templateReuse: 'auto',
  audience: '',
  instructions: '',
  includeProperties: true,
  allowWebSearch: false,
};

/** Key order is not part of the identity of a session payload or its fields. */
function sessionIdentity(payload: unknown): string {
  return JSON.stringify(payload, (_key, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]])
        )
      : value
  );
}

type Settings = ServerGenerationOptions & Pick<PresentationSession, 'style'>;

/** A template is saved with its design mode and palette. The server drops a brief or a preset whose switch is off. */
const SAVED_WITH: Partial<Record<keyof Settings, (keyof Settings)[]>> = {
  style: ['design', 'themeId'],
  design: ['style', 'themeId'],
  instructions: ['instructionsEnabled'],
  audience: ['preconfigure'],
  tone: ['preconfigure'],
  contentDensity: ['preconfigure'],
};

function settingsOf(options: GenerationOptions, style: PresentationStyle): Settings {
  return { ...serverOptions(options, style), style: style.serverStyle?.reference ?? null };
}

function changedSettings(before: Settings, after: Settings): Partial<Settings> {
  const keys = (Object.keys(after) as (keyof Settings)[])
    // No audience and "Auto" are the same choice.
    .filter((key) => sessionIdentity(after[key] ?? 'Auto') !== sessionIdentity(before[key] ?? 'Auto'))
    .flatMap((key) => [key, ...(SAVED_WITH[key] ?? [])]);

  return Object.fromEntries(keys.map((key) => [key, after[key]]));
}

/**
 * Tells whether another tab selected something after the deck or map of this tab was made at `madeAt`.
 * A result that is older than the session known here was opened by a click, so it is the latest choice.
 */
function selectedLater(madeAt: string, known: StoredSession | null | undefined, latest: StoredSession | null): boolean {
  const made = Date.parse(madeAt);

  return !!latest && sessionIdentity(latest.payload.artifact) !== sessionIdentity(known?.payload.artifact ?? null) &&
    made < Date.parse(latest.updatedAt) && !(known && made < Date.parse(known.updatedAt));
}

/** UI state references immutable server artifacts; generated content is never reimported to save it. */
export default function PresentationStudio({
  workspaceId,
  userId,
  snapshot: incoming,
  initialMode = 'slides',
  presentMindMap = false,
  onClose,
  onSource,
  canWrite = false,
  onUpgrade,
  canManageStyles = false,
  initialDeck,
  initialAction = 'preview',
  onSetupChange,
}: Props) {
  const { t } = useTranslation();
  const identity = `${workspaceId}:${userId}:${incoming.pageId}`;
  const [sourceState, setSourceState] = useState<{
    identity: string;
    input: PageSnapshot;
    snapshot: PageSnapshot;
    /** The settings this studio read the snapshot's evidence under. */
    evidence?: EvidenceSettings;
  }>({ identity, input: incoming, snapshot: incoming });
  // A new source prop must hide the previous source's map in this render, before effect cleanup.
  const currentSource = sourceState.input === incoming && sourceState.identity === identity;
  const snapshot = currentSource ? sourceState.snapshot : incoming;
  const snapshotEvidence = currentSource ? sourceState.evidence : undefined;
  const setSnapshot = useCallback(
    (next: PageSnapshot, read: EvidenceSettings) =>
      setSourceState({ identity, input: incoming, snapshot: next, evidence: evidenceSettings(read) }),
    [identity, incoming]
  );
  const scope = useMemo<PresentationScope>(
    () => ({ workspaceId, pageId: snapshot.pageId }),
    [workspaceId, snapshot.pageId]
  );
  const [runGeneration] = useState(createGenerationRunner);
  // Restoring a job must follow the latest selection callbacks without restarting
  // the status read every time a stage or preference changes.
  const resumed = useLatest({ openDeck, report, persistSelection, recoverMap, openMap });
  const assessmentCache = useRef(new Map<string, SlideAssessment>());
  const [status, setStatus] = useState<PresentationStatus>();
  const refreshStatus = usePresentationStatusRefresh(workspaceId, userId, setStatus);
  const capabilities = presentationCapabilities(status);
  const [mode, setMode] = useState<Mode>(initialMode === 'document' ? 'source' : initialMode);
  const [documentOpen, setDocumentOpen] = useState(initialMode === 'document');
  const [mapPresentationOpen, setMapPresentationOpen] = useState(presentMindMap);
  const [stage, setStage] = useState<SlidesStage>(initialDeck && initialAction !== 'regenerate' ? 'preview' : 'setup');
  const [storedOptions, setOptions] = useState<GenerationOptions>(DEFAULT_OPTIONS);
  // Keep setup, source assessment and reuse in sync without rewriting saved decks.
  const options = useMemo<GenerationOptions>(() => {
    if (mode !== 'slides' || stage !== 'setup') return storedOptions;

    // A saved opt-in must not trigger a search while the control is hidden.
    const setup = storedOptions.allowWebSearch ? { ...storedOptions, allowWebSearch: false } : storedOptions;

    if (setup.designMode === 'theme' ||
      (setup.designMode === 'auto' && setup.layoutPreference && setup.layoutPreference !== 'auto'))
      return { ...setup, designMode: 'auto', layoutPreference: 'auto' };

    return setup;
  }, [mode, stage, storedOptions]);
  // Templates that were deleted while the studio is open, here or by somebody else. What was read before still names them.
  const [deletedTemplates, setDeletedTemplates] = useState<ReadonlySet<string>>(new Set());
  const latestDeletedTemplates = useRef(deletedTemplates);
  const [storedStyle, setStyle] = useState<PresentationStyle>(AUTOMATIC_STYLE);
  const style = useMemo(
    () => (deletedTemplates.has(storedStyle.id) ? withoutTemplate(storedStyle) : storedStyle),
    [deletedTemplates, storedStyle]
  );
  const preferences = useRef({ options, style });

  preferences.current = { options, style };
  const [storedTemplates, setCompanyStyles] = useState<PresentationStyle[]>([]);
  const companyStyles = useMemo(
    () => storedTemplates.filter(({ id }) => !deletedTemplates.has(id)),
    [deletedTemplates, storedTemplates]
  );
  const [activeDeck, setActiveDeck] = useState<SavedDeck | undefined>(initialDeck);
  // What the page opens with and its settings here, while an earlier version is on the screen. The deck is missing
  // after somebody deleted it, if the one that the page opens with instead could not be read.
  const [latest, setLatest] = useState<{
    deck?: SavedDeck; options: GenerationOptions; style: PresentationStyle; keepSavedSettings: boolean;
  }>();
  const pageDeck = latest ? latest.deck : activeDeck;
  // The versions that were deleted here. Rows that were read before still have them.
  const [deletedSlides, setDeletedSlides] = useState<SlideHistoryEntry[]>([]);
  const [mapArtifact, setMapArtifact] = useState<Artifact<MindMap>>();
  const [loadedIdentity, setLoadedIdentity] = useState<string>();
  // The page whose saved map has been read. A studio opened for slides reads it only once the
  // mind map is shown; until then a missing map artifact does not mean that none is saved.
  const [savedMapIdentity, setSavedMapIdentity] = useState<string>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Saved work that could not be read. The rest of the studio works without it.
  const [unreadable, setUnreadable] = useState('');
  const session = useRef<StoredSession | null>();
  // Identity of the payload last loaded or saved, so an unchanged selection is not written again.
  const savedSession = useRef<string>();
  const scopeEpoch = useRef(0);
  const sessionQueue = useRef<Promise<void>>(Promise.resolve());
  const preferenceTimer = useRef<number>();
  // What the member changed here and is not saved yet.
  const unsavedSettings = useRef<Partial<Settings>>({});
  // Another tab saved settings, or this tab could not show the saved ones. A save must keep them then.
  const keepSavedSettings = useRef(false);
  const defaultMapAttempt = useRef<string>();
  // Whether the supplied deck belongs to another page, once looked up.
  const [deckPage, setDeckPage] = useState<{ key: string; other: boolean }>();
  const [notice, setNotice] = useState('');
  const [mapGenerationError, setMapGenerationError] = useState<string>();
  const [upgradeRequired, setUpgradeRequired] = useState(false);
  // Keep only the active stage so repeated polls of the same job state don't render again.
  const [generationStage, setGenerationStage] = useState<GenerationStage>();
  const busy = generationStage !== undefined;
  // A click on Generate is being prepared. The job does not run yet.
  const [preparing, setPreparing] = useState(false);
  const generation = useRef<AbortController>();
  const [sourceNode, setSourceNode] = useState<string>();
  // A cited source that cannot be opened: the page, as it is now, does not have it, or the page
  // has not been read. The reason stays while the dialog closes.
  const [missingSource, setMissingSource] = useState({ open: false, pageRead: true });
  const mapView = JSON.stringify([identity, mode, mapPresentationOpen]);
  const currentArtifact = loadedIdentity === identity && mapArtifact?.origin !== 'structural' ? mapArtifact : undefined;
  const mapNeedsRefresh = useMemo(() => mindMapNeedsRefresh(currentArtifact, snapshot), [currentArtifact, snapshot]);
  const mapOptions = useMemo(
    () => (mapNeedsRefresh && currentArtifact?.options ? uiOptions(currentArtifact.options) : options),
    [mapNeedsRefresh, currentArtifact, options]
  );
  // A late style save must not replace a newer generated map or steal another view's selection.
  const context = {
    view: mapView,
    artifact: currentArtifact,
    canWrite,
    revision: snapshot.revision,
    includeProperties: options.includeProperties,
  };
  const mapContext = useRef(context);

  mapContext.current = context;
  const currentMap = currentArtifact?.content;
  const sourceHeadings = useMemo(
    () => mode === 'source' ? documentOutline(splitDocument(snapshot)).headings : [],
    [mode, snapshot]
  );
  const sourceMatches =
    !!activeDeck?.version && !!snapshot.serverSource && activeDeck.sourceRevision === snapshot.revision;
  // Another revision means a changed page only when the page was read under the deck's own
  // evidence settings. Read under other settings, it says nothing about this deck.
  const sourceChanged =
    !!activeDeck && !!snapshot.serverSource && !sourceMatches && comparableEvidence(snapshotEvidence, activeDeck);
  // Share lists every deck of the workspace, so the deck it opened may come from another page.
  const sharedDeck = !!activeDeck && activeDeck.id === initialDeck?.id;
  const deckId = activeDeck?.id;
  const deckKey = `${identity}:${deckId}:${activeDeck?.version}`;
  const otherPage = sharedDeck && deckPage?.key === deckKey && deckPage.other;
  const [failedSourceKey, setFailedSourceKey] = useState<string>();
  const savedCitations = savedDeckScene(activeDeck, scope.workspaceId)?.citations;
  // Saved URLs can open directly. Only page locations need current evidence.
  const hasPageCitations = useMemo(
    () => activeDeck?.plan.slides.some((slide) => slideSourceIds(slide).some((id) => !savedCitations?.[id]?.url)),
    [activeDeck?.plan, savedCitations]
  );
  // A failed regeneration may have read the row without the properties the saved deck cites.
  const includeSavedProperties = activeDeck?.options?.includeProperties ?? (incoming.kind === 'row');
  const missingEvidence = !snapshot.serverSource || (includeSavedProperties && snapshotEvidence?.includeProperties === false);
  const needsSources = mode === 'slides' && stage === 'preview' && loadedIdentity === identity &&
    !!activeDeck?.version && hasPageCitations && missingEvidence && !otherPage && !busy;
  const sourceFailed = needsSources && failedSourceKey === deckKey;
  const pageCheckDue = sharedDeck && deckPage?.key !== deckKey &&
    ((canWrite && sourceChanged) || (needsSources && !sourceFailed));
  const readSources = needsSources && !pageCheckDue && !sourceFailed;
  const canGenerate = !!status && canWrite && !busy && status.remainingSlides > 0;
  const canUseAI = !!status && canWrite && !busy;
  const mapUnavailable = status ? aiMapUnavailableReason(status, canWrite) : undefined;
  const canGenerateMap = canUseAI && !mapUnavailable;
  const compactSetup = mode === 'slides' && stage === 'setup' && loadedIdentity === identity;
  // Regenerate requests a new version even when the brief and source are unchanged.
  const checkSlideReuse = compactSetup && !activeDeck && !busy;
  const savedMapKnown = loadedIdentity === identity && savedMapIdentity === identity;
  const checkMapReuse = mode === 'mindmap' && savedMapKnown && !busy && !mapGenerationError && (!mapPresentationOpen || !currentArtifact || mapNeedsRefresh);
  const reuseInput = {
    scope,
    task: mode === 'mindmap' ? ('mindmap' as const) : ('slides' as const),
    source: snapshot,
    options: mode === 'mindmap' ? mapOptions : options,
    style,
  };
  // The submitted request already checked the prepared source for a saved deck.
  const reuse = useReusableGeneration(
    reuseInput,
    loadedIdentity === identity &&
      canWrite &&
      (checkSlideReuse || checkMapReuse) &&
      instructionLength(reuseInput.options) <= MAX_INSTRUCTION_CHARACTERS &&
      !style.requiresReview &&
      style.reviewed !== false &&
      (mode !== 'slides' || options.designMode !== 'template' || !!style.serverStyle),
    userId,
    templateDeleted
  );
  const plan = activeDeck?.plan;
  const upgrade = onUpgrade ?? (() => setNotice(t('presentation.deck.comparePlans')));

  // Before paint, so the dialog never shows a frame of the full-size preview inside the setup popover.
  useLayoutEffect(() => {
    onSetupChange?.(compactSetup);
  }, [compactSetup, onSetupChange]);
  useEffect(() => {
    const controller = new AbortController();

    const epoch = ++scopeEpoch.current;

    assessmentCache.current.clear();
    setLoadFailed(false);
    setUnreadable('');
    setStatus(undefined);
    setActiveDeck(initialDeck);
    setLatest(undefined);
    setMapArtifact(undefined);
    setMapGenerationError(undefined);
    setGenerationStage(undefined);
    generation.current = undefined;
    defaultMapAttempt.current = undefined;
    setLoadedIdentity(undefined);
    setSavedMapIdentity(undefined);
    setCompanyStyles([]);
    setStyle(initialDeck?.style ?? AUTOMATIC_STYLE);
    setOptions(initialDeck?.options ?? DEFAULT_OPTIONS);
    setStage(initialDeck && initialAction !== 'regenerate' ? 'preview' : 'setup');
    session.current = undefined;
    savedSession.current = undefined;
    sessionQueue.current = Promise.resolve();
    window.clearTimeout(preferenceTimer.current);
    unsavedSettings.current = {};
    keepSavedSettings.current = !initialDeck;
    // The saved map belongs to the mind-map view. Slides open without reading it.
    const restoreMap = initialMode !== 'slides';

    // Share already read this deck and its scene. Only normal page entry restores a saved deck.
    void loadPresentation(scope, controller.signal, initialMode === 'slides' && !initialDeck, restoreMap)
      .then((loaded) => {
        const selected = initialDeck ?? loaded.deck;

        if (controller.signal.aborted || scopeEpoch.current !== epoch) return;
        session.current = loaded.session;
        savedSession.current = loaded.session ? sessionIdentity(loaded.session.payload) : undefined;
        // Saved preferences span the workspace. During recovery only show settings that
        // match this page's submission, even if the old deck has its own instructions.
        const pending = initialMode === 'slides' && !initialDeck && pendingSlides(scope, loaded.status.slideJobId);
        const matches = (options?: GenerationOptions, style?: PresentationStyle) =>
          !pending || (pending.setupHash && options && slideSetupHash(options, style) === pending.setupHash);

        if (selected && !initialDeck) {
          setActiveDeck(selected);
          if (matches(selected.options, selected.style)) {
            setStyle(selected.style);
            if (selected.options) setOptions(selected.options);
            keepSavedSettings.current = false;
          }

          setStage(initialAction === 'regenerate' ? 'setup' : 'preview');
          // The session still selects an older deck. Its next change would bring that one back.
          if (loaded.unopened && !pending && selected.version && mapContext.current.canWrite)
            resumed.current.persistSelection({ id: selected.id, version: selected.version }, undefined, undefined, selected);
        }

        if (!selected || pending) {
          const saved = loaded.session?.payload;
          const restored = saved && uiOptions(saved.options);
          const template = saved?.options.design === 'template'
            ? loaded.styles.find((item) => item.id === saved.style?.id)
            : undefined;

          if (matches(restored, template)) {
            if (restored) setOptions(restored);
            setStyle(template ?? AUTOMATIC_STYLE);
            keepSavedSettings.current = loaded.session === undefined || (restored?.designMode === 'template' && !template);
          }
        }

        setStatus(loaded.status);
        setCompanyStyles(loaded.styles);
        setMapArtifact(loaded.mapArtifact);
        if (restoreMap) setSavedMapIdentity(identity);

        setLoadedIdentity(identity);
        setNotice(loaded.warnings?.join(' ') ?? '');
        setUnreadable(loaded.unreadable);

        if (initialMode === 'mindmap') resumed.current.recoverMap(loaded.status.mindmapJobId);
        if (pending) {
          const observer = new AbortController();

          generation.current = observer;
          setStage('setup');
          setGenerationStage(pending.stage);
          void resumeSlideGeneration(scope, pending, observer.signal, (job) => {
            if (!observer.signal.aborted) setGenerationStage(job.progressStage ?? job.state);
          }).then(({ deck, status, hidesLaterDeck }) => {
            if (observer.signal.aborted) return;
            setStatus(status);
            // The member may have made a later deck in another tab. Opening this one would hide it.
            const later = loaded.own && selected && Date.parse(selected.createdAt) > Date.parse(deck.createdAt);

            if (later) resumed.current.openDeck(selected);
            else resumed.current.openDeck(deck, !hidesLaterDeck);
          }).catch((error: unknown) => {
            if (!observer.signal.aborted) resumed.current.report(error);
          }).finally(() => {
            if (generation.current === observer) setGenerationStage(undefined);
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadFailed(true);
          if (initialDeck) setNotice(presentationMessage('controlsUnavailable'));
        }
      });
    return () => {
      controller.abort();
      window.clearTimeout(preferenceTimer.current);
      generation.current?.abort(DETACH_GENERATION_OBSERVER);
      generation.current = undefined;
    };
  }, [scope, userId, initialDeck, initialAction, initialMode, identity, presentMindMap, loadAttempt, resumed]);

  const savedMapDue =
    (mapPresentationOpen || mode === 'mindmap') && loadedIdentity === identity && !savedMapKnown && !loadFailed;

  // A studio opened for slides shows the mind map without having read the saved one.
  useEffect(() => {
    if (!savedMapDue) return;
    const controller = new AbortController();

    void Promise.all([
      loadSavedMap(scope, session.current?.payload.narrative, controller.signal),
      getPresentationStatus(scope, controller.signal, generationLookup(scope, 'mindmap')),
    ])
      .then(([artifact, status]) => {
        if (controller.signal.aborted) return;
        // A map opened or generated while this read ran is newer than the saved pointer.
        setMapArtifact((current) => current ?? artifact);
        setStatus(status);
        setSavedMapIdentity(identity);
        resumed.current.recoverMap(status.mindmapJobId);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      });
    return () => controller.abort();
  }, [savedMapDue, scope, identity, resumed]);

  useEffect(() => {
    if (!pageCheckDue || !deckId) return;
    const controller = new AbortController();

    void deckBelongsToPage(scope, deckId, controller.signal)
      .then((belongs) => {
        if (controller.signal.aborted) return;
        setDeckPage({ key: deckKey, other: !belongs });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        if (needsSources) setFailedSourceKey(deckKey);
        else setDeckPage({ key: deckKey, other: false });
      });
    return () => controller.abort();
  }, [pageCheckDue, scope, deckId, deckKey, needsSources]);

  // Saved excerpts describe the original version. Resolve navigation against the current
  // page, never repeat a web search or start a slide job to populate the preview.
  useEffect(() => {
    if (!readSources || !activeDeck) return;
    const controller = new AbortController();
    const read = {
      allowWebSearch: false,
      includeProperties: includeSavedProperties,
    };

    void loadSourceSnapshot(scope.workspaceId, scope.pageId, read, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        if (!page.serverSource) setFailedSourceKey(deckKey);
        else setSnapshot({ ...page, kind: incoming.kind }, read);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedSourceKey(deckKey);
      });
    return () => controller.abort();
  }, [readSources, activeDeck, scope, deckKey, incoming.kind, includeSavedProperties, setSnapshot]);

  // Merge when dequeued: a preference edit must preserve pointers saved by an earlier operation.
  function persistSession(
    pointers: Partial<Omit<PresentationSession, 'style' | 'options'>> = {},
    madeAt = '',
    deckSettings?: Settings
  ) {
    const epoch = scopeEpoch.current;
    const save = async (again = true): Promise<void> => {
      const known = session.current;

      if (known === undefined || scopeEpoch.current !== epoch) return;
      const shown = preferences.current;
      const changes = deckSettings ?? unsavedSettings.current;
      const { style, ...options } = {
        // A restored deck shows settings that the session does not have yet. The first change saves them too.
        ...(known && keepSavedSettings.current
          ? { ...known.payload.options, style: known.payload.style }
          : settingsOf(shown.options, shown.style)),
        ...changes,
      };
      // The server refuses to save a template that is gone.
      const deleted = !!style && latestDeletedTemplates.current.has(style.id);
      const payload: PresentationSession = {
        artifact: null,
        narrative: null,
        mapStyle: { structure: 'right-facing', branchLine: 'rounded' },
        ...known?.payload,
        ...pointers,
        style: deleted ? null : style,
        options: deleted ? { ...options, themeId: null } : options,
      };

      // A restored draft can exceed the current limit. Keep it editable until it fits.
      if (instructionLength(payload.options) > MAX_INSTRUCTION_CHARACTERS) return;
      const serialized = sessionIdentity(payload);

      try {
        if (serialized !== savedSession.current) {
          const saved = await saveSession(scope, known?.revision ?? 0, payload);

          if (scopeEpoch.current !== epoch) return;
          session.current = saved;
          savedSession.current = serialized;
        }

        // A change made during the request has a save of its own.
        if (unsavedSettings.current === changes) unsavedSettings.current = {};
      } catch (error) {
        if (await lostTemplate(error, payload.style)) return save(again);
        if (!(error instanceof PresentationAPIError) || error.code !== 'OPERATION_CONFLICT') throw error;
        if (!again) throw new Error(presentationMessage('settingsUnavailable'));
        // Another tab of this member saved the shared session first. Put this change on top of it.
        const latest = await getSession(scope);

        if (scopeEpoch.current !== epoch) return;
        session.current = latest;
        savedSession.current = latest ? sessionIdentity(latest.payload) : undefined;
        keepSavedSettings.current = true;
        // This computer may have slept. Selecting its older result would hide the later one everywhere.
        if (selectedLater(madeAt, known, latest)) return;
        await save(false);
      }
    };

    sessionQueue.current = sessionQueue.current.then(() => save()).catch((error) => {
      if (scopeEpoch.current === epoch) report(error);
    });
  }

  function persistSelection(
    artifact: VersionedId | null,
    savedMap?: VersionedId | null,
    mapStyle?: MindMapStyle,
    made: { createdAt?: string; style?: PresentationStyle; options?: GenerationOptions } = {}
  ) {
    // A deck brings all of its settings. A map has none.
    const deckSettings = made.style && settingsOf(made.options ?? options, made.style);

    if (deckSettings) {
      window.clearTimeout(preferenceTimer.current);
      unsavedSettings.current = {};
      keepSavedSettings.current = false;
    }

    persistSession({
      artifact,
      ...(savedMap !== undefined && { narrative: savedMap }),
      ...(mapStyle && { mapStyle }),
    }, made.createdAt, deckSettings);
  }

  function changePreferences(next: { options: GenerationOptions; style: PresentationStyle }) {
    const { options, style } = preferences.current;

    unsavedSettings.current = {
      ...unsavedSettings.current,
      ...changedSettings(settingsOf(options, style), settingsOf(next.options, next.style)),
    };
    // Another tab may have changed the known settings again, so a change that equals them is new as well.
    if (keepSavedSettings.current) savedSession.current = undefined;
    preferences.current = next;
    window.clearTimeout(preferenceTimer.current);
    preferenceTimer.current = window.setTimeout(() => persistSession(), 600);
  }

  function changeOptions(next: GenerationOptions) {
    setOptions(next);
    changePreferences({ ...preferences.current, options: next });
  }

  function changeStyle(next: PresentationStyle) {
    setStyle(next);
    // A reviewed upload is already durable. Make it selectable again without reopening the studio.
    if (next.serverStyle && !next.requiresReview && next.reviewed !== false) {
      setCompanyStyles((current) => {
        const saved = current.find((item) => item.id === next.id);

        if (saved && (saved.serverVersion ?? 0) >= (next.serverVersion ?? 0)) return current;
        return [...current.filter((item) => item.id !== next.id), next];
      });
    }

    // Selecting a design mode can change options and style in one event, before React renders.
    changePreferences({ ...preferences.current, style: next });
  }

  function templateDeleted(id: string) {
    // The next save can run before the next render.
    latestDeletedTemplates.current = new Set(latestDeletedTemplates.current).add(id);
    setDeletedTemplates(latestDeletedTemplates.current);
  }

  /** Tells whether a request failed because its template is deleted. The settings say so then, and offer another one. */
  async function lostTemplate(error: unknown, template?: VersionedId | null): Promise<boolean> {
    const lost = await templateWasDeleted(scope, error, template);

    if (template && lost) templateDeleted(template.id);
    return lost;
  }

  function report(error: unknown) {
    setNotice(error instanceof Error ? error.message : presentationMessage('general'));
    setUpgradeRequired(presentationUpgradeRequired(error));
    if (presentationUpgradeRequired(error)) void refreshStatus();
  }

  function source(id: string) {
    if (onSource) onSource(id, snapshot);
    else {
      setMapPresentationOpen(false);
      setSourceNode(id);
    }
  }

  function openDeck(deck: SavedDeck, select = true) {
    const source = snapshot.serverSource && snapshot.revision === deck.sourceRevision ? snapshot : undefined;

    setActiveDeck({ ...deck, source });
    if (latest) keepSavedSettings.current = latest.keepSavedSettings;
    setLatest(undefined);
    // This render still holds the previous style and options, so save the deck's own.
    if (select && deck.version) persistSelection({ id: deck.id, version: deck.version }, undefined, undefined, deck);
    setStyle(deck.style);
    if (deck.options) setOptions(deck.options);
    setUnreadable('');
    setStage('preview');
    setMode('slides');
  }

  /**
   * Shows a version from the history. The session is not told, so the page still opens with its own deck the next time.
   * That is `opensWith`, if another tab changed it meanwhile.
   */
  function openVersion(deck: SavedDeck, opensWith = pageDeck) {
    openDeck(deck, false);
    if (!opensWith || opensWith === deck) return;
    // Nothing was read again, so what could not be read is still missing.
    setUnreadable(unreadable);
    const settings = opensWith === pageDeck ? latest ?? { options: storedOptions, style } : opensWith;

    setLatest({
      deck: opensWith,
      options: settings.options ?? storedOptions,
      style: settings.style,
      keepSavedSettings: keepSavedSettings.current,
    });
    // The settings of an earlier version are only shown. A save must not take them over.
    keepSavedSettings.current = true;
  }

  function openLatest() {
    if (!latest?.deck) return;
    openDeck(latest.deck, false);
    setUnreadable(unreadable);
    setOptions(latest.options);
    setStyle(latest.style);
  }

  /** A version was deleted in the history. The page goes on with what is left. */
  async function slidesDeleted(deleted: SlideHistoryEntry) {
    const exists = (version?: Version | null) => !!version && !isSameVersion(version, deleted);
    const known = session.current;

    // The server refuses to save settings together with a deck that is gone.
    if (known && !exists(known.payload.artifact)) session.current = { ...known, payload: { ...known.payload, artifact: null } };
    if (!exists(activeDeck) || !exists(pageDeck)) await openWhatIsLeft(exists(activeDeck), exists(pageDeck));
    setDeletedSlides((versions) => [...versions, deleted]);
  }

  /**
   * Reads what the page opens with now, by the rule of its first load, and shows it. A version on the screen that still
   * exists stays there. The deletion is done, so without an answer the page says that it could not open the latest.
   */
  async function openWhatIsLeft(shownExists: boolean, pageDeckExists: boolean) {
    const epoch = scopeEpoch.current;
    const loaded = await loadPageDeck(scope).catch(() => undefined);
    const deck = loaded?.deck;

    if (scopeEpoch.current !== epoch) return;
    // Nobody knows better than before.
    if (!loaded && pageDeckExists) return openLatest();
    if (latest && activeDeck && shownExists) {
      if (deck && isSameVersion(activeDeck, deck)) {
        keepSavedSettings.current = latest.keepSavedSettings;
        setLatest(undefined);
      } else setLatest({ ...latest, deck, ...(deck && { options: deck.options ?? latest.options, style: deck.style }) });
    } else if (!deck) {
      // Nothing is left, or nothing can be read. Opening the page anew shows which.
      setLoadAttempt((value) => value + 1);
      return;
    } else if (latest?.deck && isSameVersion(latest.deck, deck)) openLatest();
    else openDeck(deck, !!loaded?.unopened && mapContext.current.canWrite);

    setUnreadable(deck && !loaded?.unreadable ? '' : presentationMessage('deckUnreadable'));
  }

  /** Reads again what could not be read. The settings and a template under review stay as they are. */
  async function readAgain() {
    const controller = new AbortController();

    generation.current = controller;
    setGenerationStage('checking');
    setNotice('');
    try {
      const loaded = await loadPresentation(scope, controller.signal, initialMode === 'slides' && !initialDeck, false);

      if (controller.signal.aborted) return;
      // Nothing is saved without a session. This read can bring the one that the first read missed.
      if (!session.current) {
        session.current = loaded.session;
        keepSavedSettings.current = true;
      }

      setNotice(loaded.warnings.join(' '));
      setCompanyStyles(loaded.styles);
      if (loaded.deck && loaded.deck.id !== pageDeck?.id) openDeck(loaded.deck, loaded.unopened && mapContext.current.canWrite);
      const template = loaded.deck?.style;

      // The slides may have opened without their template.
      if (template) setStyle((shown) => isUnreadTemplate(shown) && shown.id === template.id
        && shown.serverVersion === template.serverVersion ? template : shown);
      setUnreadable(loaded.unreadable);
    } catch (error) {
      if (!controller.signal.aborted) report(error);
    } finally {
      if (generation.current === controller) setGenerationStage(undefined);
    }
  }

  async function openExisting(present = true) {
    if (busy || !reuse.job) return;
    const controller = new AbortController();
    const requestedView = mapContext.current.view;

    generation.current = controller;
    setGenerationStage('opening');
    setNotice('');
    setMapGenerationError(undefined);
    try {
      const result = await openReusableGeneration(reuseInput, controller.signal);

      if (controller.signal.aborted) return;
      setStatus(result.status);
      if (result.deck) openDeck(result.deck);
      else if (result.map) {
        setMapArtifact(result.artifact as Artifact<MindMap>);
        // Keep the result available without undoing a view choice made while it loaded.
        if (mapContext.current.view !== requestedView || !mapContext.current.canWrite) return;
        setMapPresentationOpen(present);
        persistSelection(
          { id: result.artifact.id, version: result.artifact.version },
          { id: result.artifact.id, version: result.artifact.version }
        );
      }
    } catch (error) {
      if (reuseInput.task === 'slides' && await lostTemplate(error, style.serverStyle?.reference)) return;
      if (!controller.signal.aborted) {
        report(error);
        if (reuseInput.task === 'mindmap')
          setMapGenerationError(error instanceof Error ? error.message : presentationMessage('general'));
        reuse.refresh();
      }
    } finally {
      if (generation.current === controller) setGenerationStage(undefined);
    }
  }

  // Both actions read fresh sources. Only initial generation can open a matching saved result.
  async function prepareSlides(signal: AbortSignal, onProgress: (stage: ReuseStage) => void): Promise<PageSnapshot | null> {
    // A failure from the previous job must not look like a failed retry during assessment.
    setNotice('');
    const source = {
      ...(await loadSourceSnapshot(workspaceId, snapshot.pageId, options, signal, style)),
      kind: snapshot.kind,
    };

    if (signal.aborted) return null;
    if (!checkSlideReuse) return source;
    const result = await tryOpenReusableGeneration({
      scope, task: 'slides', source, options, style,
    }, signal, onProgress);

    if (signal.aborted) return null;
    if (result?.deck) {
      setSnapshot(source, options);
      setStatus(result.status);
      openDeck(result.deck);
      return null;
    }

    return source;
  }

  function openMap(artifact: Artifact<MindMap>, requestedView: string) {
    const current = mapContext.current.artifact;

    if (current && (current.id === artifact.id
      ? current.version > artifact.version
      : Date.parse(current.createdAt) > Date.parse(artifact.createdAt))) return;
    setMapArtifact(artifact);
    if (mapContext.current.view !== requestedView || !mapContext.current.canWrite) return;
    setMode('mindmap');
    const selected = { id: artifact.id, version: artifact.version };

    persistSelection(selected, selected, artifact.mapStyle, { createdAt: artifact.createdAt });
  }

  function finishMapGeneration(observer: AbortController) {
    if (generation.current !== observer) return;
    setGenerationStage(undefined);
    if (observer.signal.aborted && observer.signal.reason !== DETACH_GENERATION_OBSERVER) {
      // Cancellation may have lost a race with admission or completion. Retry will
      // reconnect to any remaining receipt before it can create another job.
      setMapGenerationError(presentationMessage(pendingMap(scope) ? 'mapFailed' : 'canceled'));
      void refreshStatus();
    }
  }

  // A receipt takes precedence over both an older saved map and automatic refresh.
  // Retrying an interrupted read must first follow the same job.
  function recoverMap(serverId?: string | null) {
    const pending = pendingMap(scope, serverId);

    if (!pending) return false;
    const observer = new AbortController();
    const requestedView = mapContext.current.view;

    defaultMapAttempt.current = identity;
    generation.current = observer;
    setGenerationStage(pending.stage);
    setMapGenerationError(undefined);
    setNotice('');
    setUpgradeRequired(false);
    void resumeMapGeneration(scope, pending, observer.signal, (job) => {
      if (!observer.signal.aborted) setGenerationStage(job.progressStage ?? job.state);
    }).then(({ artifact, status }) => {
      if (observer.signal.aborted) return;
      setStatus(status);
      resumed.current.openMap(artifact, requestedView);
    }).catch((error: unknown) => {
      if (observer.signal.aborted) return;
      resumed.current.report(error);
      setMapGenerationError(error instanceof Error ? error.message : presentationMessage('mapFailed'));
    }).finally(() => finishMapGeneration(observer));
    return true;
  }

  async function generate(task: 'slides' | 'mindmap', prepared?: PreparedSlideGeneration) {
    const options = task === 'mindmap' ? mapOptions : prepared?.options ?? preferences.current.options;
    const style = prepared?.style ?? preferences.current.style;

    if (!canWrite || busy || !status) return;
    const denial = task === 'mindmap' ? aiMapUpgradeMessage(status)
      : capabilities?.isPro === false ? slideAllowanceMessage(status.remainingSlides) : undefined;

    if (denial) {
      setNotice(denial);
      setUpgradeRequired(true);

      void refreshStatus();
      return;
    }

    const controller = new AbortController();
    const requestedView = mapContext.current.view;

    generation.current = controller;
    setGenerationStage('submitting');
    setNotice('');
    if (task === 'mindmap') setMapGenerationError(undefined);
    setUpgradeRequired(false);
    try {
      const sourceSnapshot = {
        ...(prepared?.source ?? await loadSourceSnapshot(workspaceId, snapshot.pageId, options, controller.signal, style)),
        kind: snapshot.kind,
      };

      if (controller.signal.aborted) return;
      // Source loading may outlive editor access. Read current permissions before
      // starting a paid job instead of the render that initiated the save.
      if (!mapContext.current.canWrite) throw new Error(presentationMessage('editorNeeded'));
      setSnapshot(sourceSnapshot, options);
      // A snapshot read using different database-property settings can have a different hash for
      // the same page. The read above used the saved map's options. Submit only a confirmed change.
      if (task === 'mindmap' && mapNeedsRefresh && !mindMapNeedsRefresh(currentArtifact, sourceSnapshot)) return;
      const result = await runGeneration(
        {
          scope,
          task,
          source: sourceSnapshot,
          options,
          style,
          // The new deck replaces the one that the page opens with, also while an earlier version is on the screen.
          ...(task === 'slides' &&
            pageDeck &&
            pageDeck.sourceRevision === sourceSnapshot.revision && {
              artifact: regenerationReference(pageDeck, sourceSnapshot),
            }),
        },
        controller.signal,
        (next) => {
          // Cancellation can return a final status after another selection has started.
          if (generation.current === controller && !controller.signal.aborted) setGenerationStage(next.progressStage ?? next.state);
        }
      );

      if (controller.signal.aborted) return;
      setStatus(result.status);
      reuse.refresh();
      if (result.deck) {
        openDeck(result.deck, !result.hidesLaterDeck);
      } else if (result.map) {
        openMap(result.artifact as Artifact<MindMap>, requestedView);
      }
    } catch (error) {
      if (task === 'slides' && await lostTemplate(error, style.serverStyle?.reference)) return;
      if (!controller.signal.aborted) {
        // A lost response may have reserved the last AI response. Ask for this
        // request's job before offering a new submission.
        if (task === 'mindmap' && error instanceof PresentationAPIError && error.code === 'TRANSPORT_ERROR' && recoverMap()) return;
        report(error);
        if (task === 'mindmap')
          setMapGenerationError(error instanceof Error ? error.message : presentationMessage('mapFailed'));
      }
    } finally {
      if (task === 'mindmap') finishMapGeneration(controller);
      else if (generation.current === controller) setGenerationStage(undefined);
    }
  }

  // Opening the map is the generation intent. Keep one attempt per opening, so a failed
  // provider call or a status refresh cannot silently start another paid operation.
  const defaultMapAction = useRef<() => void>();

  defaultMapAction.current = () => {
    if (recoverMap()) return;
    if (reuse.job) void openExisting(mapPresentationOpen);
    else void generate('mindmap');
  };

  useEffect(() => {
    if (
      (!mapPresentationOpen && mode !== 'mindmap') || !savedMapKnown ||
      !status || !canWrite || (currentArtifact && !mapNeedsRefresh) || busy || (mapUnavailable && !reuse.job) || reuse.checking || reuse.error ||
      defaultMapAttempt.current === identity
    ) return;
    defaultMapAttempt.current = identity;
    defaultMapAction.current?.();
  }, [mapPresentationOpen, mode, savedMapKnown, identity, status, currentArtifact, busy,
    canWrite, mapNeedsRefresh, mapUnavailable, reuse.checking, reuse.error, reuse.job]);

  async function saveMap(map: MindMap, mapStyle = currentArtifact?.mapStyle) {
    if (!currentArtifact) throw new Error('Save a source-linked mind map before editing.');
    const updated = await editMap(scope, {
      id: currentArtifact.id,
      expectedVersion: currentArtifact.version,
      map,
      style: mapStyle,
    }).finally(refreshStatus);

    const latest = mapContext.current;

    if (
      latest.view !== mapView || latest.artifact !== currentArtifact || !latest.canWrite ||
      latest.revision !== snapshot.revision || latest.includeProperties !== options.includeProperties
    ) {
      throw new Error('The source or your access changed. Reopen the map before editing.');
    }

    reuse.refresh();
    setMapArtifact(updated);
    persistSelection(
      { id: updated.id, version: updated.version },
      { id: updated.id, version: updated.version },
      updated.mapStyle
    );
  }

  const structures = {
    'right-facing': 'right',
    'left-facing': 'left',
    'two-sided': 'balanced',
    'top-down': 'down',
  } as const;
  const wireStructures = {
    right: 'right-facing',
    left: 'left-facing',
    balanced: 'two-sided',
    down: 'top-down',
  } as const;

  // Only the local source dialog shows this; the app navigates through onSource and never opens it.
  const selectedSource = useMemo(
    () =>
      !sourceNode
        ? undefined
        : sourceNode === snapshot.pageId
        ? snapshot.title
        : flattenBlocks(snapshot.blocks).find((block) => block.id === sourceNode)?.text ??
          snapshot.properties.find((property) => property.id === sourceNode)?.value,
    [sourceNode, snapshot]
  );
  const closeMapPresentation = useCallback(() => {
    setMapPresentationOpen(false);
    if (presentMindMap) onClose?.();
  }, [presentMindMap, onClose]);

  // Saved reads, reuse checks and first generation share the presentation's loading surface.
  const defaultMapPending = !currentArtifact && (busy || (!!status && (!mapUnavailable || !!reuse.job) &&
    !mapGenerationError && !reuse.error && (reuse.checking || defaultMapAttempt.current !== identity)));
  const mapLoading = !loadFailed && (!savedMapKnown || defaultMapPending);
  const mapPresentationError = mapPresentationOpen && !currentMap?.nodes.length && loadFailed;

  // A failed saved-map read returns to the page. A generation failure stays open for Retry.
  useEffect(() => {
    if (!mapPresentationError) return;
    notify.error('Couldn’t load your saved mind map. Please try again.');
    closeMapPresentation();
  }, [mapPresentationError, closeMapPresentation]);

  const mapUpgrade = canWrite && !reuse.job ? aiMapUpgradeMessage(status) : undefined;
  const mapStatus: {
    message: string;
    title?: string;
    loading?: boolean;
    upgrade?: boolean;
    retry?: { label: string; run: () => void };
  } = loadFailed
    ? {
        title: 'Couldn’t load your saved mind map',
        message: 'Something went wrong while loading it. Please try again.',
        retry: { label: 'Retry', run: () => setLoadAttempt((value) => value + 1) },
      }
    : !savedMapKnown
    ? { message: 'Loading saved mind map…', loading: true }
    : defaultMapPending
    ? { message: busy ? t('presentation.map.generating') : t('presentation.map.checking'), loading: true }
    : !currentArtifact && mapUnavailable
    ? { message: mapUpgrade ?? mapUnavailable, upgrade: !!mapUpgrade }
    : !currentArtifact && mapGenerationError
    ? {
        title: t('presentation.map.generateFailed'),
        message: mapGenerationError,
        retry: { label: t('presentation.map.retry'), run: () => defaultMapAction.current?.() },
      }
    : { message: currentMap ? 'The saved mind map has no nodes to display.' : 'No saved mind map is selected.' };
  // The map's retry screen already explains the failure. Keep other studio notices visible.
  const noticeInMap = (mapPresentationOpen || mode === 'mindmap') && !currentArtifact && !upgradeRequired && notice === mapStatus.message;
  // A saved map can be older than the page. Its sources are described and numbered by what
  // the page has for them now; one that the page no longer has says so, never a guess.
  const showMap = mode === 'mindmap' || mapPresentationOpen;
  const mapPreview = useMemo(() => {
    if (!showMap || !currentMap?.nodes.length) return;
    const references = resolveMapReferences(currentMap, snapshot);
    const pageSources = describeSlideSources(snapshot, t);
    const details = citedBy(pageSources, references);

    if (snapshot.serverSource) {
      for (const node of currentMap.nodes) {
        for (const id of node.sourceIds) {
          if (!details.has(id))
            details.set(id, { documentTitle: t('presentation.source.missing'), excerpt: t('presentation.source.notFoundNow') });
        }
      }
    }

    return {
      references,
      details,
      identities: citedBy(sourceIdentities(snapshot), references),
      // Saving a style still uses the original map.
      map: readableMap(currentMap, snapshot, pageSources),
    };
  }, [showMap, currentMap, snapshot, t]);
  const cancelMap = () => generation.current?.abort();
  const canCancelMap = busy && !['checking', 'opening', 'succeeded', 'failed', 'canceled'].includes(generationStage);
  const refreshFailed = !!(mapGenerationError || reuse.error);
  const refreshMessage = !mapNeedsRefresh && !busy && !mapGenerationError ? undefined
    : refreshFailed ? t('presentation.map.failed')
    : busy || reuse.checking ? t('presentation.map.updating')
    : mapUnavailable ? t('presentation.map.stale')
    : undefined;
  const retryMapRefresh = () => {
    if (reuse.error) {
      defaultMapAttempt.current = undefined;
      reuse.refresh();
    } else defaultMapAction.current?.();
  };

  const mapViewer = currentMap && mapPreview ? (
    <MindMapViewer
      // Another map starts with its own view state; edits keep the artifact ID, so they keep it.
      key={currentArtifact?.id}
      map={mapPreview.map}
      sourceDetails={mapPreview.details}
      sourceIdentities={mapPreview.identities}
      origin={currentArtifact?.origin === 'ai' || currentArtifact?.mapContentRevisions ? 'ai' : 'imported'}
      onUpgrade={upgrade}
      canUsePaidStyles={capabilities?.mindmapStyles}
      generationPaywall={canWrite && !reuse.job ? (upgradeRequired && notice ? notice : aiMapUpgradeMessage(status)) : undefined}
      canGenerate={!busy && !reuse.checking && !reuse.error && (!!reuse.job || canGenerateMap)}
      refreshMessage={refreshMessage}
      onCancelRefresh={mapPresentationOpen && canCancelMap ? cancelMap : undefined}
      onRetryRefresh={!busy && !reuse.checking && (canGenerateMap || !!reuse.job) && refreshFailed ? retryMapRefresh : undefined}
      generateLabel={reuse.job ? t('presentation.map.open') : t('presentation.map.generate')}
      onGenerate={() => {
        if (recoverMap()) return;
        if (reuse.job) void openExisting();
        else void generate('mindmap');
      }}
      mapStyle={
        currentArtifact
          ? {
              structure: structures[currentArtifact.mapStyle.structure],
              branchLine: currentArtifact.mapStyle.branchLine,
            }
          : undefined
      }
      onStyleChange={
        currentArtifact && canWrite && !busy && !(mapNeedsRefresh && reuse.checking)
          ? async (next) => {
              const wire: MindMapStyle = { structure: wireStructures[next.structure], branchLine: next.branchLine };

              await saveMap(currentMap, wire);
            }
          : undefined
      }
      onSlides={() => {
        if (currentArtifact) persistSelection(null, { id: currentArtifact.id, version: currentArtifact.version });
        setActiveDeck(undefined);
        setLatest(undefined);
        setStage('setup');
        setMode('slides');
      }}
      onSource={(id) => {
        // Where the page has the cited source now, also for a map made before the page changed.
        const current = mapPreview.references.get(id);

        if (current) source(current);
        else setMissingSource({ open: true, pageRead: !!snapshot.serverSource });
      }}
      onClosePresentation={mapPresentationOpen ? closeMapPresentation : undefined}
    />
  ) : mapPresentationOpen && (mapLoading || mapPresentationError) ? (
    // A map that failed to load keeps this surface until the effect above closes it.
    <MindMapLoading
      onClose={closeMapPresentation}
      onCancel={canCancelMap ? cancelMap : undefined}
      message={generationStage === 'checking' ? t('presentation.map.checking')
        : canCancelMap && generationStage !== 'submitting' ? t('presentation.map.generating') : undefined}
    />
  ) : (
    <section
      className={mapPresentationOpen ? 'ps-map-presentation-status' : 'ps-page'}
      aria-label='Mind map availability'
    >
      {mapPresentationOpen && (
        <Action className='ps-map-close' aria-label='Back to page' title='Close (Esc)' onClick={closeMapPresentation}>
          <X size={20} />
        </Action>
      )}
      <PresentationState
        variant={mapStatus.retry ? 'error' : 'empty'}
        icon={mapStatus.retry || mapStatus.loading ? undefined : <MindMapIcon />}
        title={mapStatus.title}
        message={mapStatus.message}
        actions={
          <>
            {mapPresentationOpen && (
              <Button variant='outline' onClick={closeMapPresentation}>
                Back to page
              </Button>
            )}
            {mapStatus.retry && (
              <Button variant={reuse.job || canGenerateMap ? 'outline' : 'default'} onClick={mapStatus.retry.run}>
                {mapStatus.retry.label}
              </Button>
            )}
            {mapStatus.upgrade && <Button onClick={upgrade}>Upgrade to Pro</Button>}
            {!mapStatus.retry && !mapStatus.loading && (reuse.job || canGenerateMap) && (
              <Button
                disabled={busy || reuse.checking || !!reuse.error}
                onClick={() => defaultMapAction.current?.()}
              >
                {reuse.job ? t('presentation.map.open') : t('presentation.map.create')}
              </Button>
            )}
          </>
        }
      >
        {reuse.error && (
          <Notice>
            {reuse.error} <Action onClick={reuse.refresh}>Try again</Action>
          </Notice>
        )}
      </PresentationState>
    </section>
  );

  return (
    <div
      className={`ps-root ps-studio ${compactSetup ? 'ps-compact-setup' : ''} ${
        mode === 'slides' && !compactSetup ? 'ps-slides-window' : ''
      } ${mode === 'slides' && stage === 'preview' ? 'ps-slide-preview-window' : ''} ${
        mapPresentationOpen ? 'ps-map-presenting' : ''
      }`}
    >
      <div className='ps-main'>
        {mode !== 'slides' && !mapPresentationOpen && (
          <header className='ps-topbar ps-app-toolbar'>
            <Action onClick={onClose} aria-label='Back to page'>
              <ArrowLeft size={16} />
              <span>{snapshot.title}</span>
            </Action>
            <nav className='ps-segmented' aria-label='Page presentation tools'>
              {(
                [
                  ['slides', 'AI Slides'],
                  ['mindmap', 'Mind map'],
                  ['source', 'Source'],
                ] as const
              ).map(([id, label]) => (
                <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>
                  {label}
                </button>
              ))}
            </nav>
            <Action onClick={() => setDocumentOpen(true)}>
              <Play size={15} />
              Present document
            </Action>
          </header>
        )}
        <main className='ps-content'>
          {notice && !noticeInMap &&
            (upgradeRequired ? <PresentationPaywall message={notice} onUpgrade={upgrade} /> : <Notice>{notice}</Notice>)}
          {unreadable && (
            <Notice>
              {unreadable}{' '}
              <Action disabled={busy || preparing} onClick={() => void readAgain()}>{t('presentation.retry')}</Action>
            </Notice>
          )}
          {/* A presented mind map has its own cancel button. Closing only detaches. */}
          {busy && !compactSetup && !mapPresentationOpen && (
            <Notice>
              {mode === 'slides' ? <SlideProgressMessage stage={generationStage} /> :
                generationStage === 'submitting' ? 'Preparing your presentation…' : `Presentation ${generationStage}…`}{' '}
              <Action
                disabled={mode === 'mindmap' && !canCancelMap}
                onClick={mode === 'mindmap' ? cancelMap : () => generation.current?.abort()}
              >
                {t('button.cancel')}
              </Action>
            </Notice>
          )}
          {mode === 'slides' && loadedIdentity !== identity && !initialDeck ? (
            loadFailed ? (
              <PresentationState
                variant='error'
                title={t('presentation.deck.loadFailed')}
                message={t('presentation.deck.loadFailedHint')}
                actions={
                  <>
                    {onClose && (
                      <Button variant='outline' onClick={onClose}>
                        {t('presentation.deck.backToPage')}
                      </Button>
                    )}
                    <Button onClick={() => setLoadAttempt((value) => value + 1)}>{t('button.retry')}</Button>
                  </>
                }
              />
            ) : (
              <PresentationLoading message={t('presentation.deck.loading')} />
            )
          ) : (
            mode === 'slides' && (
              <>
                <SlidesWorkflow
                  key={identity}
                  scope={scope}
                  snapshot={snapshot}
                  sourceSnapshot={sourceMatches ? snapshot : activeDeck?.source ?? snapshot}
                  activeDeck={activeDeck}
                  generationStage={generationStage}
                  reuse={{
                    available: !!reuse.job,
                    checking: reuse.checking,
                    error: reuse.error,
                    onOpen: () => void openExisting(),
                    onRetry: reuse.refresh,
                  }}
                  options={options}
                  onOptions={changeOptions}
                  onCancel={busy ? () => generation.current?.abort() : onClose}
                  styles={companyStyles}
                  style={style}
                  onStyle={changeStyle}
                  onTemplateDeleted={templateDeleted}
                  plan={plan}
                  stage={stage}
                  onStage={setStage}
                  onPrepareGeneration={canUseAI ? prepareSlides : undefined}
                  onPreparing={setPreparing}
                  onGenerate={(prepared) => {
                    void generate('slides', prepared);
                  }}
                  onSource={(id) => {
                    const saved = savedCitations?.[id];

                    if (saved?.url && onSource) {
                      onSource(id, undefined, saved);
                      return;
                    }

                    // Resolve older citations against the current page before navigating.
                    const current = resolveCitations([id], snapshot).get(id);

                    if (current) source(current);
                    else setMissingSource({ open: true, pageRead: !!snapshot.serverSource });
                  }}
                  exportReady={!!activeDeck?.version && !!status && canWrite}
                  initialAction={initialAction}
                  onDownload={async (requestId, signal, onJob, deck = activeDeck) => {
                    if (!canWrite || !deck?.version)
                      throw new Error(presentationMessage('editorNeeded'));
                    const result = await exportDeck(
                      scope,
                      { id: deck.id, version: deck.version },
                      requestId,
                      signal,
                      onJob
                    );

                    setStatus(result.status);
                    return result;
                  }}
                  onStyles={() => setMode('styles')}
                  canGenerate={canGenerate}
                  canImportTemplates={canWrite}
                  canRegenerate={canWrite && !busy}
                  canAssess={
                    !!status && canWrite && status.remainingSlides > 0
                  }
                  promptBundleVersion={status?.promptBundleVersion}
                  assessmentCache={assessmentCache.current}
                  maxTemplateBytes={templateUploadLimit(status)}
                  remainingSlides={status?.remainingSlides}
                  isPro={capabilities?.isPro}
                  companyStyles={capabilities?.companyStyles}
                  exportAvailable={capabilities?.exportAvailable}
                  maxExportSlides={capabilities?.maxExportSlides}
                  onStatusRefresh={refreshStatus}
                  onUpgrade={upgrade}
                  sourceChanged={sourceChanged && !latest}
                  loadingSources={!!needsSources && !sourceFailed}
                  onRetrySources={sourceFailed ? () => setFailedSourceKey(undefined) : undefined}
                  sourceStatus={otherPage ? 'other-page' : pageCheckDue ? 'pending' : undefined}
                  origin={t(activeDeck ? 'presentation.deck.saved' : 'presentation.currentPage')}
                  // Share can open a deck of another page, which has a history of its own.
                  history={
                    pageDeck?.version && pageDeck.id !== initialDeck?.id
                      ? { pageDeck, deleted: deletedSlides, onOpen: openVersion, onLatest: openLatest, onDeleted: slidesDeleted }
                      : undefined
                  }
                />
              </>
            )
          )}
          {mode === 'mindmap' && !mapPresentationOpen && (
            <>
              {currentArtifact && (currentArtifact.mapContentRevisions ? mapNeedsRefresh : currentArtifact.sourceRevision !== snapshot.revision) && (
                <Notice>
                  This map is not based on the page as it is now. Its sources open as long as they are still on
                  this page.
                </Notice>
              )}
              {!canGenerateMap && currentMap && (
                <Notice>
                  {!status
                    ? 'Loading AI access…'
                    : `${
                        mapUnavailable ?? 'AI generation is unavailable.'
                      } You can still view saved maps that you have access to.`}
                </Notice>
              )}
              {mapViewer}
            </>
          )}
          {mode === 'styles' && (
            <StyleSettings
              styles={companyStyles}
              onChange={async (styles) => setCompanyStyles(styles)}
              scope={scope}
              editable={canManageStyles}
              maxTemplateBytes={templateUploadLimit(status)}
              companyStyles={capabilities?.companyStyles}
              isPro={capabilities?.isPro}
              onUpgrade={upgrade}
              onStatusRefresh={refreshStatus}
            />
          )}
          {mode === 'source' && (
            <div className='ps-page'>
              <div className='ps-page-heading'>
                <div>
                  <FileText size={18} />
                  <h1>{snapshot.title}</h1>
                  <p>A read-only source. Your original page is unchanged.</p>
                </div>
                <Action onClick={() => setDocumentOpen(true)}>
                  <Play size={15} />
                  Present document
                </Action>
              </div>
              <DocumentContentProvider>
                <DocumentOutlineContext.Provider value={{ headings: sourceHeadings, onNavigate: source }}>
                  <div className='ps-source-document'>
                    {snapshot.properties.length > 0 && (
                      <dl className='ps-properties'>
                        {snapshot.properties.map((property) => (
                          <div key={property.id}>
                            <dt>{property.name}</dt>
                            <dd>{String(property.value ?? 'Not provided')}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {snapshot.blocks.map((block) => (
                      <section key={block.id}>
                        <BlockContent block={block} onSource={source} />
                      </section>
                    ))}
                  </div>
                </DocumentOutlineContext.Provider>
              </DocumentContentProvider>
            </div>
          )}
          {mapPresentationOpen && mapViewer}
        </main>
      </div>
      {documentOpen && (
        <DocumentPresenter
          snapshot={snapshot}
          onClose={() => setDocumentOpen(false)}
          onSource={(id) => {
            setDocumentOpen(false);
            source(id);
          }}
        />
      )}
      <Dialog open={!!sourceNode} onClose={() => setSourceNode(undefined)} maxWidth='sm' fullWidth>
        <div className='ps-root ps-source-dialog'>
          <h2>{snapshot.title}</h2>
          <code>{sourceNode}</code>
          <p>{String(selectedSource ?? t('presentation.source.contentUnavailable'))}</p>
          <Action onClick={() => setSourceNode(undefined)}>{t('presentation.deck.backToPreview')}</Action>
        </div>
      </Dialog>
      <Dialog
        open={missingSource.open}
        onClose={() => setMissingSource((current) => ({ ...current, open: false }))}
        maxWidth='sm'
        fullWidth
      >
        <div className='ps-root ps-source-dialog'>
          <h2>{t('presentation.source.missing')}</h2>
          <p>{t(missingSource.pageRead ? 'presentation.source.notOnPage' : 'presentation.source.cannotOpen')}</p>
          <Action onClick={() => setMissingSource((current) => ({ ...current, open: false }))}>
            <X size={14} />
            {t('button.close')}
          </Action>
        </div>
      </Dialog>
    </div>
  );
}
