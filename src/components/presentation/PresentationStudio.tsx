import Dialog from '@mui/material/Dialog';
import { ArrowLeft, FileText, Play, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { ReactComponent as MindMapIcon } from '@/assets/icons/mind_map.svg';
import { notify } from '@/components/_shared/notify';
import { Button } from '@/components/ui/button';

import { aiMapUnavailableReason } from './ai-map-availability';
import {
  comparableEvidence,
  deckEvidenceOptions,
  evidenceSettings,
  WEB_RESULTS_EXPIRED_MESSAGE,
  webResultsExpired,
  type EvidenceSettings,
} from './deck-evidence';
import { documentOutline } from './document-outline';
import DocumentContentProvider from './DocumentContentProvider';
import { DocumentOutlineContext } from './DocumentOutline';
import DocumentPresenter, { BlockContent } from './DocumentPresenter';
import { mindMapNeedsRefresh } from './mindmap-freshness';
import { resolveMapReferences } from './mindmap-references';
import MindMapViewer from './MindMapViewer';
import {
  createGenerationRunner,
  deckBelongsToPage,
  openReusableGeneration,
  tryOpenReusableGeneration,
  editMap,
  exportDeck,
  loadPresentation,
  loadSavedMap,
  loadStructuralMap,
  loadSourceSnapshot,
  uiOptions,
  themeToStyle,
  saveSession,
  serverOptions,
  styleReference,
  PresentationAPIError,
} from './presentation-client';
import { aiMapUpgradeMessage, CUSTOM_SLIDE_MESSAGE, presentationCapabilities, presentationUpgradeRequired, slideCountLimitMessage, templateUploadLimit } from './presentation-policy';
import PresentationLoading, { MindMapLoading, PresentationState } from './PresentationLoading';
import PresentationPaywall from './PresentationPaywall';
import { describeSlideSources, type SourceDetails } from './slide-sources';
import { APPFLOWY_SLIDE_THEMES } from './slide-themes';
import SlidesWorkflow, { type PreparedSlideGeneration, type SlidesWorkflowProps } from './SlidesWorkflow';
import { flattenBlocks, splitDocument } from './source';
import { citedBy, readableMap, resolveCitations } from './source-citations';
import { sourceIdentities } from './source-numbering';
import { hasStoryPlanChanges, prepareStoryPlan } from './story-plan';
import StyleSettings from './StyleSettings';
import { Action, Notice } from './ui';
import { usePresentationStatusRefresh } from './usePresentationStatusRefresh';
import { useReusableGeneration } from './useReusableGeneration';
import { regenerationReference } from './workflow-state';

import type {
  Artifact,
  JobStatus,
  MindMapStyle,
  PresentationScope,
  PresentationSession,
  PresentationStatus,
  StoredSession,
  VersionedId,
} from './server-contract';
import type {
  DeckAction,
  GenerationOptions,
  MindMap,
  Mode,
  PageSnapshot,
  PresentationStyle,
  SavedDeck,
  Slide,
  SlideAssessment,
  SlidesStage,
  StoryPlan,
} from './types';
import './presentation.css';

interface Props {
  workspaceId: string;
  userId: string;
  snapshot: PageSnapshot;
  initialMode?: Mode;
  presentMindMap?: boolean;
  onClose?: () => void;
  onSource?: (id: string, source?: PageSnapshot) => void;
  canWrite?: boolean;
  onUpgrade?: () => void;
  canManageStyles?: boolean;
  initialDeck?: SavedDeck;
  initialAction?: DeckAction;
  onSetupChange?: (open: boolean) => void;
}

type StructuralMapState =
  | { key: string; state: 'loading' }
  | { key: string; state: 'ready'; artifact: Artifact<MindMap> }
  | { key: string; state: 'error'; message: string };

const DEFAULT_OPTIONS: GenerationOptions = {
  designMode: 'auto',
  preconfigure: false,
  tone: 'auto',
  contentDensity: 'auto',
  instructionsEnabled: false,
  layoutPreference: 'auto',
  templateReuse: 'auto',
  audience: '',
  slideCount: 8,
  slideCountMode: 'auto',
  instructions: '',
  includeProperties: true,
  allowWebSearch: false,
};

/** What a cited source says when the page, as it is now, does not have it. */
const MISSING_SOURCE: SourceDetails = {
  documentTitle: 'Source unavailable',
  excerpt: 'Not found in this page as it is now.',
};

/** Key order is not part of a session payload's identity. */
function sessionIdentity(payload: PresentationSession): string {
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
  const [sourceState, setSourceState] = useState<{
    input: PageSnapshot;
    snapshot: PageSnapshot;
    /** The settings this studio read the snapshot's evidence under. */
    evidence?: EvidenceSettings;
  }>({ input: incoming, snapshot: incoming });
  // A new source prop must hide the previous source's map in this render, before effect cleanup.
  const snapshot = sourceState.input === incoming ? sourceState.snapshot : incoming;
  const snapshotEvidence = sourceState.input === incoming ? sourceState.evidence : undefined;
  const identity = `${workspaceId}:${userId}:${snapshot.pageId}`;
  const setSnapshot = useCallback(
    (next: PageSnapshot, read: EvidenceSettings) =>
      setSourceState({ input: incoming, snapshot: next, evidence: evidenceSettings(read) }),
    [incoming]
  );
  const scope = useMemo<PresentationScope>(
    () => ({ workspaceId, pageId: snapshot.pageId }),
    [workspaceId, snapshot.pageId]
  );
  const [runGeneration] = useState(createGenerationRunner);
  const assessmentCache = useRef(new Map<string, SlideAssessment>());
  const [status, setStatus] = useState<PresentationStatus>();
  const refreshStatus = usePresentationStatusRefresh(workspaceId, userId, setStatus);
  const capabilities = presentationCapabilities(status);
  const [mode, setMode] = useState<Mode>(initialMode === 'document' ? 'source' : initialMode);
  const [documentOpen, setDocumentOpen] = useState(initialMode === 'document');
  const [mapPresentationOpen, setMapPresentationOpen] = useState(presentMindMap);
  const [options, setOptions] = useState<GenerationOptions>(DEFAULT_OPTIONS);
  const [style, setStyle] = useState<PresentationStyle>(APPFLOWY_SLIDE_THEMES[0]);
  const preferences = useRef({ options, style });

  preferences.current = { options, style };
  const [companyStyles, setCompanyStyles] = useState<PresentationStyle[]>([]);
  const [activeDeck, setActiveDeck] = useState<SavedDeck | undefined>(initialDeck);
  const [mapArtifact, setMapArtifact] = useState<Artifact<MindMap>>();
  const [loadedIdentity, setLoadedIdentity] = useState<string>();
  // The page whose saved map has been read. A studio opened for slides reads it only once the
  // mind map is shown; until then a missing map artifact does not mean that none is saved.
  const [savedMapIdentity, setSavedMapIdentity] = useState<string>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [structuralState, setStructuralState] = useState<StructuralMapState>();
  const [structuralAttempt, setStructuralAttempt] = useState(0);
  const session = useRef<StoredSession | null>();
  // Identity of the payload last loaded or saved, so an unchanged selection is not written again.
  const savedSession = useRef<string>();
  const scopeEpoch = useRef(0);
  const sessionQueue = useRef<Promise<void>>(Promise.resolve());
  const preferenceTimer = useRef<number>();
  const pendingPreferences = useRef<Partial<PresentationSession>>({});
  const [mapChoice, setMapChoice] = useState<{ identity: string; ai: boolean }>();
  const showAIMap = mapChoice?.identity === identity ? mapChoice.ai : true;
  const setShowAIMap = useCallback((ai: boolean) => setMapChoice({ identity, ai }), [identity]);
  const defaultMapAttempt = useRef<string>();
  const [outlineDraft, setOutlineDraft] = useState<{ plan: StoryPlan; baseline: StoryPlan }>();
  // Whether the supplied deck belongs to another page, once looked up.
  const [deckPage, setDeckPage] = useState<{ key: string; other: boolean }>();
  // When the story editor was opened: web results expire by the clock.
  const [storyOpenedAt, setStoryOpenedAt] = useState(0);
  const [stage, setStage] = useState<SlidesStage>(initialDeck && initialAction !== 'regenerate' ? 'preview' : 'setup');
  const [notice, setNotice] = useState('');
  const [mapGenerationError, setMapGenerationError] = useState<string>();
  const [upgradeRequired, setUpgradeRequired] = useState(false);
  const [outlineError, setOutlineError] = useState<SlidesWorkflowProps['outlineError']>();
  const [busy, setBusy] = useState(false);
  // Polling reports a new job object each time; only its state is shown, so an unchanged state does not render.
  const [jobState, setJobState] = useState<JobStatus['state']>();
  const generation = useRef<AbortController>();
  const [sourceNode, setSourceNode] = useState<string>();
  // A cited source that cannot be opened: the page, as it is now, does not have it, or the page
  // has not been read. The reason stays while the dialog closes.
  const [missingSource, setMissingSource] = useState({ open: false, pageRead: true });
  const structuralKey = JSON.stringify([identity, snapshot.revision, options.includeProperties]);
  const mapView = JSON.stringify([identity, mode, showAIMap, mapPresentationOpen]);
  const structuralResult = structuralState?.key === structuralKey ? structuralState : undefined;
  const loadedMapArtifact = loadedIdentity === identity ? mapArtifact : undefined;
  const savedStructuralArtifact = loadedMapArtifact?.origin === 'structural' ? loadedMapArtifact : undefined;
  // Readers can open an existing structure; writers derive one for the current source and options.
  const structuralArtifact = canWrite
    ? snapshot.serverSource && structuralResult?.state === 'ready' ? structuralResult.artifact : undefined
    : savedStructuralArtifact;
  const savedMapArtifact = loadedMapArtifact?.origin !== 'structural' ? loadedMapArtifact : undefined;
  const mapNeedsRefresh = useMemo(() => mindMapNeedsRefresh(savedMapArtifact, snapshot), [savedMapArtifact, snapshot]);
  const mapOptions = useMemo(
    () => (mapNeedsRefresh && savedMapArtifact?.options ? uiOptions(savedMapArtifact.options) : options),
    [mapNeedsRefresh, savedMapArtifact, options]
  );
  const currentArtifact = showAIMap ? savedMapArtifact : structuralArtifact;
  const mapContext = useRef({ key: structuralKey, canWrite, view: mapView, artifact: currentArtifact });

  // A late style save must not replace a newer generated map or steal another view's selection.
  mapContext.current = { key: structuralKey, canWrite, view: mapView, artifact: currentArtifact };
  const currentMap = currentArtifact?.content;
  const mapReferences = useMemo(
    () => (currentMap ? resolveMapReferences(currentMap, snapshot) : new Map<string, string>()),
    [currentMap, snapshot]
  );
  const sourceHeadings = useMemo(() => documentOutline(splitDocument(snapshot)).headings, [snapshot]);
  const sourceMatches =
    !!activeDeck?.version && !!snapshot.serverSource && activeDeck.sourceRevision === snapshot.revision;
  // Another revision means a changed page only when the page was read under the deck's own
  // evidence settings. Read under other settings, it says nothing about this deck.
  const sourceChanged =
    !!activeDeck && !!snapshot.serverSource && !sourceMatches && comparableEvidence(snapshotEvidence, activeDeck);
  // Share lists every deck of the workspace, so the deck it opened may come from another page.
  // Its story is tied to that page: here it could never be saved.
  const sharedDeck = !!activeDeck && activeDeck.id === initialDeck?.id;
  const deckId = activeDeck?.id;
  const deckKey = `${identity}:${deckId}`;
  const otherPage = sharedDeck && deckPage?.key === deckKey && deckPage.other;
  // Looked up when it matters: the story editor is open, or the deck's evidence differs from this page's.
  const pageCheckDue =
    sharedDeck && canWrite && deckPage?.key !== deckKey && (stage === 'story' || sourceChanged);
  // Reopened decks load their saved plan before evidence. Editing the draft does not wait
  // for evidence; saving resolves it again and checks the immutable source revision.
  // Saving also needs the loaded status, so a deck shown before it arrives is not editable yet.
  const canEditStory = !!status && canWrite && !busy && !!activeDeck?.version && !sourceChanged && !otherPage;
  // What the workflow says in place of "the page changed". While the deck's page is being looked
  // up it says nothing yet. Expired web results are reported in the story editor, which they block.
  const storyBlock: SlidesWorkflowProps['storyBlock'] = otherPage
    ? 'other-page'
    : pageCheckDue
    ? 'pending'
    : stage === 'story' && webResultsExpired(activeDeck, storyOpenedAt)
    ? 'web-results-expired'
    : undefined;
  // Plans are compared by serializing them, so do it when the draft changes rather than on every render.
  const outlineChanged = useMemo(
    () => !!outlineDraft && hasStoryPlanChanges(outlineDraft.plan, outlineDraft.baseline),
    [outlineDraft]
  );
  const canGenerate = !!status && canWrite && !busy && status.remainingSlides > 0;
  const canUseAI = !!status && canWrite && !busy;
  const mapUnavailable = status ? aiMapUnavailableReason(status, canWrite) : undefined;
  const canGenerateMap = canUseAI && !mapUnavailable;
  const compactSetup = mode === 'slides' && stage === 'setup' && loadedIdentity === identity;
  const savedMapKnown = loadedIdentity === identity && savedMapIdentity === identity;
  const checkMapReuse = mode === 'mindmap' && savedMapKnown && (!mapPresentationOpen || !savedMapArtifact || mapNeedsRefresh);
  const reuseInput = {
    scope,
    task: mode === 'mindmap' ? ('mindmap' as const) : ('slides' as const),
    source: snapshot,
    options: mode === 'mindmap' ? mapOptions : options,
    style,
  };
  const reuse = useReusableGeneration(
    reuseInput,
    loadedIdentity === identity &&
      canWrite &&
      (compactSetup || checkMapReuse) &&
      !style.requiresReview &&
      style.reviewed !== false &&
      (mode !== 'slides' || options.designMode !== 'template' || !!style.serverStyle),
    userId
  );
  const plan = activeDeck?.plan;
  const upgrade = onUpgrade ?? (() => setNotice('Open workspace billing to compare plans.'));

  // Before paint, so the dialog never shows a frame of the full-size preview inside the setup popover.
  useLayoutEffect(() => {
    onSetupChange?.(compactSetup);
  }, [compactSetup, onSetupChange]);
  useEffect(() => {
    const controller = new AbortController();

    const epoch = ++scopeEpoch.current;

    assessmentCache.current.clear();
    setLoadFailed(false);
    setStatus(undefined);
    setActiveDeck(initialDeck);
    setMapArtifact(undefined);
    setMapGenerationError(undefined);
    setBusy(false);
    generation.current = undefined;
    defaultMapAttempt.current = undefined;
    setLoadedIdentity(undefined);
    setSavedMapIdentity(undefined);
    setCompanyStyles([]);
    setStyle(initialDeck?.style ?? APPFLOWY_SLIDE_THEMES[0]);
    setOptions(initialDeck?.options ?? DEFAULT_OPTIONS);
    setStage(initialDeck && initialAction !== 'regenerate' ? 'preview' : 'setup');
    setOutlineDraft(undefined);
    session.current = undefined;
    savedSession.current = undefined;
    sessionQueue.current = Promise.resolve();
    window.clearTimeout(preferenceTimer.current);
    pendingPreferences.current = {};
    // The saved map belongs to the mind-map view. Slides open without reading it.
    const restoreMap = initialMode !== 'slides';

    // Share already read this deck and its scene. Only normal page entry restores a saved deck.
    void loadPresentation(scope, controller.signal, initialMode === 'slides' && !initialDeck, restoreMap)
      .then((loaded) => {
        const selected = initialDeck ?? loaded.deck;

        if (controller.signal.aborted || scopeEpoch.current !== epoch) return;
        session.current = loaded.session;
        savedSession.current = loaded.session ? sessionIdentity(loaded.session.payload) : undefined;
        if (selected && !initialDeck) {
          setActiveDeck(selected);
          setStyle(selected.style);
          if (selected.options) setOptions(selected.options);
          setStage(initialAction === 'regenerate' ? 'setup' : 'preview');
        }

        if (!selected && loaded.session) {
          setOptions(uiOptions(loaded.session.payload.options));
          const selected = loaded.styles.find((item) => item.id === loaded.session?.payload.style?.id);

          if (selected) setStyle(selected);
        }

        if (!selected && !loaded.session?.payload.style && loaded.status.themes[0]) {
          // A built-in theme has no style reference; the saved options carry its identity.
          const themeId = loaded.session?.payload.options.themeId;

          setStyle(themeToStyle(loaded.status.themes.find((theme) => theme.id === themeId) ?? loaded.status.themes[0]));
        }

        setStatus(loaded.status);
        setCompanyStyles(loaded.styles);
        setMapArtifact(loaded.mapArtifact);
        if (restoreMap) setSavedMapIdentity(identity);

        setLoadedIdentity(identity);
        setNotice(loaded.warnings?.join(' ') ?? '');
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLoadFailed(true);
          if (initialDeck) setNotice('Some presentation controls are unavailable. Close and reopen to try again.');
        }
      });
    return () => {
      controller.abort();
      window.clearTimeout(preferenceTimer.current);
      generation.current?.abort();
    };
  }, [scope, userId, initialDeck, initialAction, initialMode, identity, presentMindMap, loadAttempt]);

  const savedMapDue =
    (mapPresentationOpen || mode === 'mindmap') && loadedIdentity === identity && !savedMapKnown && !loadFailed;

  // A studio opened for slides shows the mind map without having read the saved one.
  useEffect(() => {
    if (!savedMapDue) return;
    const controller = new AbortController();

    void loadSavedMap(scope, session.current?.payload.narrative, controller.signal)
      .then((artifact) => {
        if (controller.signal.aborted) return;
        // A map opened or generated while this read ran is newer than the saved pointer.
        setMapArtifact((current) => current ?? artifact);
        setSavedMapIdentity(identity);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadFailed(true);
      });
    return () => controller.abort();
  }, [savedMapDue, scope, identity]);

  // A reopened deck shows its saved plan before its evidence is read. Read it while the story
  // editor is open, so a page that changed since generation is reported before the user edits
  // rather than when they save. Saving reads the source again and reports a failure itself.
  // The page is read under the deck's own evidence settings, whatever the settings panel holds.
  // A read that would search the web is left to Save: opening the editor never starts a search.
  const storyRead = deckEvidenceOptions(options, activeDeck);
  const storyEvidenceDue = stage === 'story' && !sourceMatches && !sourceChanged && !storyRead.allowWebSearch;
  const storyReadProperties = storyRead.includeProperties;
  const { pageId: sourcePageId, kind: sourceKind } = snapshot;

  // The read ends with the editor. Answered later, it would change the source under the setup
  // screen, which cancels a generation the user has started there.
  useEffect(() => {
    if (!storyEvidenceDue) return;
    const controller = new AbortController();
    const { options, style } = preferences.current;
    // Due only without a web search, so these are the deck's evidence settings.
    const read = { ...options, allowWebSearch: false, includeProperties: storyReadProperties };

    void loadSourceSnapshot(workspaceId, sourcePageId, read, controller.signal, style)
      .then((source) => {
        // An answer without evidence settles nothing, and taking it would start this read again.
        if (controller.signal.aborted || !source.serverSource) return;
        // Evidence that a save or a generation read in the meantime is newer than this one. The
        // snapshot this read was made for is the one in state, or the prop while state lags behind it.
        setSourceState((current) =>
          (current.input === incoming ? current.snapshot : incoming) === snapshot
            ? { input: incoming, snapshot: { ...source, kind: sourceKind }, evidence: evidenceSettings(read) }
            : current
        );
      })
      // A failed read stays quiet: saving reads again and reports the failure.
      .catch(() => undefined);
    return () => controller.abort();
  }, [storyEvidenceDue, storyReadProperties, identity, workspaceId, sourcePageId, sourceKind, incoming, snapshot]);

  useEffect(() => {
    if (!pageCheckDue || !deckId) return;
    const controller = new AbortController();

    void deckBelongsToPage(scope, deckId, controller.signal)
      .then((belongs) => {
        if (controller.signal.aborted) return;
        setDeckPage({ key: deckKey, other: !belongs });
        // A save refused before this answer reported a changed page. The notice now names the reason.
        if (!belongs) setOutlineError(undefined);
      })
      // Unknown counts as this page: the story is then checked like any other deck's.
      .catch(() => {
        if (!controller.signal.aborted) setDeckPage({ key: deckKey, other: false });
      });
    return () => controller.abort();
  }, [pageCheckDue, scope, deckId, deckKey]);

  // The saved AI map view never shows the page structure, so it does not request one.
  const structuralVisible = (mapPresentationOpen || mode === 'mindmap') && !showAIMap;
  const structuralReady = structuralResult?.state === 'ready';
  const hasServerSource = !!snapshot.serverSource;

  useEffect(() => {
    if (!canWrite || !hasServerSource) {
      setStructuralState(undefined);
      return;
    }

    // A ready map for this source stays while hidden and is shown again without another request.
    if (!structuralVisible || structuralReady) return;
    const controller = new AbortController();

    setStructuralState({ key: structuralKey, state: 'loading' });
    void loadStructuralMap(scope, snapshot, { includeProperties: options.includeProperties }, controller.signal)
      .then((artifact) => {
        if (!controller.signal.aborted) setStructuralState({ key: structuralKey, state: 'ready', artifact });
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted)
          setStructuralState({ key: structuralKey, state: 'error', message: error.message });
      });
    return () => controller.abort();
    // structuralKey covers the scope, source revision and options read here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structuralKey, structuralAttempt, structuralVisible, structuralReady, canWrite, hasServerSource]);

  // Merge when dequeued: a preference edit must preserve pointers saved by an earlier operation.
  function persistSession(patch: Partial<PresentationSession>) {
    const epoch = scopeEpoch.current;

    sessionQueue.current = sessionQueue.current
      .then(async () => {
        if (session.current === undefined || scopeEpoch.current !== epoch) return;
        const payload: PresentationSession = {
          artifact: null,
          narrative: null,
          style: null,
          options: serverOptions(options, style),
          mapStyle: { structure: 'right-facing', branchLine: 'rounded' },
          ...session.current?.payload,
          ...patch,
        };
        const serialized = sessionIdentity(payload);

        if (serialized === savedSession.current) return;
        const saved = await saveSession(scope, session.current?.revision ?? 0, payload);

        if (scopeEpoch.current === epoch) {
          session.current = saved;
          savedSession.current = serialized;
        }
      })
      .catch((error) => {
        if (scopeEpoch.current === epoch) report(error);
      });
  }

  function persistSelection(
    artifact: VersionedId | null,
    savedMap?: VersionedId | null,
    mapStyle?: MindMapStyle,
    selection: { style: PresentationStyle; options?: GenerationOptions } = { style, options }
  ) {
    window.clearTimeout(preferenceTimer.current);
    pendingPreferences.current = {};
    persistSession({
      artifact,
      ...(savedMap !== undefined && { narrative: savedMap }),
      ...(mapStyle && { mapStyle }),
      style: styleReference(selection.style) ?? null,
      options: serverOptions(selection.options ?? options, selection.style),
    });
  }

  function schedulePreferences(patch: Partial<PresentationSession>) {
    pendingPreferences.current = { ...pendingPreferences.current, ...patch };
    window.clearTimeout(preferenceTimer.current);
    preferenceTimer.current = window.setTimeout(() => {
      persistSession(pendingPreferences.current);
      pendingPreferences.current = {};
    }, 600);
  }

  function changeOptions(next: GenerationOptions) {
    preferences.current.options = next;
    setOptions(next);
    schedulePreferences({ options: serverOptions(next, preferences.current.style) });
  }

  function changeStyle(next: PresentationStyle) {
    preferences.current.style = next;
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
    schedulePreferences({ style: styleReference(next) ?? null, options: serverOptions(preferences.current.options, next) });
  }

  // Stable, and applied to the latest draft, so story cards that did not change skip rendering.
  const updatePlan = useCallback<SlidesWorkflowProps['onPlan']>(
    (next) => {
      if (!busy)
        setOutlineDraft(
          (current) => current && { ...current, plan: typeof next === 'function' ? next(current.plan) : next }
        );
    },
    [busy]
  );

  function report(error: unknown) {
    setNotice(error instanceof Error ? error.message : 'Presentation request failed.');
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

  function openDeck(deck: SavedDeck, review = false) {
    const source = snapshot.serverSource && snapshot.revision === deck.sourceRevision ? snapshot : undefined;

    setActiveDeck({ ...deck, source });
    // This render still holds the previous style and options, so save the deck's own.
    if (deck.version) persistSelection({ id: deck.id, version: deck.version }, undefined, undefined, deck);
    setStyle(deck.style);
    if (deck.options) setOptions(deck.options);
    setOutlineDraft(review ? { plan: structuredClone(deck.plan), baseline: structuredClone(deck.plan) } : undefined);
    setOutlineError(undefined);
    setStage(review ? 'outline' : 'preview');
    setMode('slides');
  }

  async function openExisting(present = true) {
    if (busy || !reuse.job) return;
    const controller = new AbortController();
    const requestedView = mapContext.current.view;

    generation.current = controller;
    setBusy(true);
    setNotice('');
    setMapGenerationError(undefined);
    try {
      const result = await openReusableGeneration(reuseInput, controller.signal);

      if (controller.signal.aborted) return;
      setStatus(result.status);
      if (result.deck) openDeck(result.deck, !!options.reviewOutline);
      else if (result.map) {
        setMapArtifact(result.artifact as Artifact<MindMap>);
        // Keep the result available without undoing a view choice made while it loaded.
        if (mapContext.current.view !== requestedView || !mapContext.current.canWrite) return;
        setShowAIMap(true);
        setMapPresentationOpen(present);
        persistSelection(
          { id: result.artifact.id, version: result.artifact.version },
          { id: result.artifact.id, version: result.artifact.version }
        );
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        report(error);
        if (reuseInput.task === 'mindmap')
          setMapGenerationError(error instanceof Error ? error.message : 'Couldn’t open the saved result.');
        reuse.refresh();
      }
    } finally {
      if (generation.current === controller) setBusy(false);
    }
  }

  // Settings only collect intent. Source extraction, saved-result reuse and assessment begin
  // together after Generate, using one fresh source for the entire submitted selection.
  async function prepareSlides(signal: AbortSignal): Promise<PageSnapshot | null> {
    const source = {
      ...(await loadSourceSnapshot(workspaceId, snapshot.pageId, options, signal, style)),
      kind: snapshot.kind,
    };

    if (signal.aborted) return null;
    const result = await tryOpenReusableGeneration({
      scope, task: 'slides', source, options, style,
    }, signal);

    if (signal.aborted) return null;
    if (result?.deck) {
      setSnapshot(source, options);
      setStatus(result.status);
      openDeck(result.deck, !!options.reviewOutline);
      return null;
    }

    return source;
  }

  async function generate(
    task: 'slides' | 'mindmap',
    slide?: Slide,
    editedPlan?: StoryPlan,
    prepared?: PreparedSlideGeneration
  ) {
    // Changing the story or a slide of a saved deck builds on that deck's own evidence, so its
    // page is read under the deck's evidence settings, whatever the settings panel now holds.
    const baseline = task === 'slides' && (slide || editedPlan) ? activeDeck : undefined;
    const options = task === 'mindmap'
      ? mapOptions
      : deckEvidenceOptions(prepared?.options ?? preferences.current.options, baseline);
    const style = prepared?.style ?? preferences.current.style;

    if (!canWrite || busy || !status) return;
    const count = editedPlan?.slides.length ?? (slide ? 1 : options.slideCountMode === 'auto' ? 1 : options.slideCount);
    const custom = serverOptions(options, style).slideCountMode === 'custom';
    const denial = task === 'mindmap' ? aiMapUpgradeMessage(status)
      : custom && capabilities?.customSlideCount === false ? CUSTOM_SLIDE_MESSAGE
      : capabilities?.isPro === false ? slideCountLimitMessage(count, status) : undefined;

    if (denial) {
      if (editedPlan) setOutlineError({ message: denial, code: custom ? 'CUSTOM_SLIDE_COUNT' : 'SLIDE_GENERATION_LIMIT', upgradeRequired: true });
      else {
        setNotice(denial);
        setUpgradeRequired(true);
      }

      void refreshStatus();
      return;
    }

    if (baseline && sourceChanged) {
      report(
        new PresentationAPIError(
          'Select the original, unchanged source before regenerating this saved presentation.',
          'SOURCE_REVISION_CONFLICT',
          409
        )
      );
      return;
    }

    // Reading the page now would search the web again, and new results cannot match the deck's.
    if (webResultsExpired(baseline, Date.now())) {
      if (editedPlan)
        setOutlineError({ message: WEB_RESULTS_EXPIRED_MESSAGE, code: 'SOURCE_REVISION_CONFLICT', upgradeRequired: false });
      else report(new PresentationAPIError(WEB_RESULTS_EXPIRED_MESSAGE, 'SOURCE_REVISION_CONFLICT', 409));
      return;
    }

    const controller = new AbortController();
    const requestedView = mapContext.current.view;

    generation.current = controller;
    setBusy(true);
    setJobState(undefined);
    setNotice('');
    if (task === 'mindmap') setMapGenerationError(undefined);
    setUpgradeRequired(false);
    setOutlineError(undefined);
    try {
      const sourceSnapshot = {
        ...(prepared?.source ?? await loadSourceSnapshot(workspaceId, snapshot.pageId, options, controller.signal, style)),
        kind: snapshot.kind,
      };

      if (controller.signal.aborted) return;
      // Source loading may outlive editor access. Read current permissions before
      // starting a paid job instead of the render that initiated the save.
      if (!mapContext.current.canWrite) throw new Error('Editor access is required to generate a presentation.');
      setSnapshot(sourceSnapshot, options);
      // A snapshot read using different database-property settings can have a different hash for
      // the same page. The read above used the saved map's options. Submit only a confirmed change.
      if (task === 'mindmap' && mapNeedsRefresh && !mindMapNeedsRefresh(savedMapArtifact, sourceSnapshot)) return;
      if (baseline && baseline.sourceRevision !== sourceSnapshot.revision)
        throw new PresentationAPIError(
          // Web results that expired since the deck was saved change its evidence like an edited page does.
          baseline.options?.allowWebSearch
            ? 'The page changed or this presentation’s web results expired. Start a new presentation from the page.'
            : 'The source changed. Start a new presentation from the updated page.',
          'SOURCE_REVISION_CONFLICT',
          409
        );
      const result = await runGeneration(
        {
          scope,
          task,
          source: sourceSnapshot,
          options,
          style,
          ...(task === 'slides' &&
            activeDeck &&
            activeDeck.sourceRevision === sourceSnapshot.revision && {
              artifact: regenerationReference(activeDeck, sourceSnapshot),
            }),
          ...(slide && { targetSlideIds: [slide.id] }),
          ...(editedPlan && { storyPlan: editedPlan, storyPlanSourceRevision: activeDeck!.sourceRevision }),
        },
        controller.signal,
        (next) => setJobState(next.state)
      );

      if (controller.signal.aborted) return;
      setStatus(result.status);
      reuse.refresh();
      if (result.deck) {
        openDeck(result.deck, !editedPlan && !slide && !!options.reviewOutline);
      } else if (result.map) {
        setMapArtifact(result.artifact as Artifact<MindMap>);
        if (mapContext.current.view !== requestedView || !mapContext.current.canWrite) return;
        setShowAIMap(true);
        setMode('mindmap');
        persistSelection(
          { id: result.artifact.id, version: result.artifact.version },
          { id: result.artifact.id, version: result.artifact.version }
        );
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        if (editedPlan)
          setOutlineError({
            message: error instanceof Error ? error.message : 'Regeneration failed.',
            code: error instanceof PresentationAPIError ? error.code : 'REGENERATION_FAILED',
            upgradeRequired: presentationUpgradeRequired(error),
          });
        else {
          report(error);
          if (task === 'mindmap')
            setMapGenerationError(error instanceof Error ? error.message : 'Mind-map generation failed.');
        }

        if (editedPlan && presentationUpgradeRequired(error)) void refreshStatus();
      }
    } finally {
      if (generation.current === controller) setBusy(false);
    }
  }

  async function applyOutline() {
    if (!outlineDraft || busy) return;
    if (!outlineChanged) {
      // Initial outline acceptance opens the already persisted artifact without another AI request.
      setOutlineDraft(undefined);
      setStage('preview');
      return;
    }

    await generate('slides', undefined, prepareStoryPlan(outlineDraft.plan, outlineDraft.baseline));
  }

  // Opening the map is the generation intent. Keep one attempt per opening, so a failed
  // provider call or a status refresh cannot silently start another paid operation.
  const defaultMapAction = useRef<() => void>();

  defaultMapAction.current = () => {
    if (reuse.job) void openExisting(mapPresentationOpen);
    else void generate('mindmap');
  };

  useEffect(() => {
    if (
      !showAIMap || (!mapPresentationOpen && mode !== 'mindmap') || !savedMapKnown ||
      !status || !canWrite || (savedMapArtifact && !mapNeedsRefresh) || busy || (mapUnavailable && !reuse.job) || reuse.checking || reuse.error ||
      defaultMapAttempt.current === identity
    ) return;
    defaultMapAttempt.current = identity;
    defaultMapAction.current?.();
  }, [showAIMap, mapPresentationOpen, mode, savedMapKnown, identity, status, savedMapArtifact, busy,
    canWrite, mapNeedsRefresh, mapUnavailable, reuse.checking, reuse.error, reuse.job]);

  async function saveMap(map: MindMap, mapStyle = currentArtifact?.mapStyle) {
    if (!currentArtifact) throw new Error('Save a source-linked mind map before editing.');
    const key = structuralKey;
    const updated = await editMap(scope, {
      id: currentArtifact.id,
      expectedVersion: currentArtifact.version,
      map,
      style: mapStyle,
    }).finally(refreshStatus);

    if (mapContext.current.key !== key || mapContext.current.view !== mapView ||
      mapContext.current.artifact !== currentArtifact || !mapContext.current.canWrite) {
      throw new Error('The source or your access changed. Reopen the map before editing.');
    }

    if (showAIMap) {
      reuse.refresh();
      setMapArtifact(updated);
    } else setStructuralState({ key: structuralKey, state: 'ready', artifact: updated });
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
  const defaultMapPending = showAIMap && !savedMapArtifact && !!status && (!mapUnavailable || !!reuse.job) && !mapGenerationError &&
    !reuse.error && (busy || reuse.checking || defaultMapAttempt.current !== identity);
  const mapLoading = showAIMap
    ? !loadFailed && (!savedMapKnown || defaultMapPending)
    : canWrite && !!snapshot.serverSource && structuralResult?.state !== 'error' && structuralResult?.state !== 'ready';
  // A presented map that cannot load returns to the page and says why there, rather than
  // replacing the whole screen with an error.
  const mapPresentationError =
    !mapPresentationOpen || currentMap?.nodes.length
      ? undefined
      : showAIMap && loadFailed
      ? 'Couldn’t load your saved mind map. Please try again.'
      : !showAIMap && structuralResult?.state === 'error'
      ? `Couldn’t load the mind map. ${structuralResult.message}`
      : undefined;

  useEffect(() => {
    if (!mapPresentationError) return;
    notify.error(mapPresentationError);
    closeMapPresentation();
  }, [mapPresentationError, closeMapPresentation]);
  const mapStatus: {
    message: string;
    title?: string;
    loading?: boolean;
    retry?: { label: string; run: () => void };
  } = loadFailed
    ? {
        title: 'Couldn’t load your saved mind map',
        message: 'Something went wrong while loading it. Please try again.',
        retry: { label: 'Retry', run: () => setLoadAttempt((value) => value + 1) },
      }
    : showAIMap
    ? !savedMapKnown
      ? { message: 'Loading saved mind map…', loading: true }
      : defaultMapPending
      ? { message: busy ? 'Generating AI mind map…' : 'Checking saved mind maps…', loading: true }
      : !savedMapArtifact && mapUnavailable
      ? { message: mapUnavailable }
      : !savedMapArtifact && mapGenerationError
      ? { title: 'Couldn’t generate your AI mind map', message: mapGenerationError,
          retry: { label: 'Retry AI mind map', run: () => void generate('mindmap') } }
      : { message: currentMap ? 'The saved mind map has no nodes to display.' : 'No saved mind map is selected.' }
    : !canWrite
    ? {
        message:
          'Editor access is required to create a map from page structure. You can view an authorized saved mind map.',
      }
    : !snapshot.serverSource
    ? { message: 'Reload the source before creating a map from page structure.' }
    : structuralResult?.state === 'error'
    ? {
        title: 'Couldn’t load the page structure map',
        message: structuralResult.message,
        retry: { label: 'Retry page structure', run: () => setStructuralAttempt((attempt) => attempt + 1) },
      }
    : structuralResult?.state === 'ready'
    ? { message: 'The source has no content to show as a mind map.' }
    : { message: 'Loading page structure…', loading: true };
  // A saved map can be older than the page. Its sources are described and numbered by what
  // the page has for them now; one that the page no longer has says so, never a guess.
  const pageSources = useMemo(() => describeSlideSources(snapshot), [snapshot]);
  const mapSourceDetails = useMemo(() => {
    const details = citedBy(pageSources, mapReferences);

    if (!snapshot.serverSource) return details;
    for (const id of currentMap?.nodes.flatMap((node) => node.sourceIds) ?? []) {
      if (!details.has(id)) details.set(id, MISSING_SOURCE);
    }

    return details;
  }, [snapshot, pageSources, mapReferences, currentMap]);
  const mapSourceIdentities = useMemo(
    () => citedBy(sourceIdentities(snapshot), mapReferences),
    [snapshot, mapReferences]
  );
  // Shown only: saving a map style saves the map as it is stored.
  const shownMap = useMemo(
    () => (currentMap ? readableMap(currentMap, snapshot, pageSources) : undefined),
    [currentMap, snapshot, pageSources]
  );
  const refreshFailed = !!(mapGenerationError || reuse.error);
  const refreshMessage = !showAIMap || !mapNeedsRefresh ? undefined
    : refreshFailed ? 'Couldn’t update this mind map. Showing the saved version.'
    : busy || reuse.checking ? 'Updating mind map…'
    : mapUnavailable ? 'The page has changed. Showing the saved mind map.'
    : undefined;
  const retryMapRefresh = () => {
    if (reuse.error) {
      defaultMapAttempt.current = undefined;
      reuse.refresh();
    } else defaultMapAction.current?.();
  };

  const mapViewer = currentMap?.nodes.length && shownMap ? (
    <MindMapViewer
      // Another map starts with its own view state; edits keep the artifact ID, so they keep it.
      key={currentArtifact?.id}
      map={shownMap}
      sourceDetails={mapSourceDetails}
      sourceIdentities={mapSourceIdentities}
      origin={showAIMap ? (savedMapArtifact?.origin === 'ai' || savedMapArtifact?.mapContentRevisions ? 'ai' : 'imported') : undefined}
      onUpgrade={upgrade}
      canUsePaidStyles={capabilities?.mindmapStyles}
      generationPaywall={canWrite && !reuse.job ? (upgradeRequired && notice ? notice : aiMapUpgradeMessage(status)) : undefined}
      canGenerate={!busy && !reuse.checking && !reuse.error && (!!reuse.job || canGenerateMap)}
      refreshMessage={refreshMessage}
      onRetryRefresh={mapNeedsRefresh && !busy && !reuse.checking && (canGenerateMap || !!reuse.job) && refreshFailed ? retryMapRefresh : undefined}
      generateLabel={reuse.job ? 'Open mind map' : 'Generate with AI'}
      onGenerate={() => {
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
        currentArtifact && canWrite && !(showAIMap && mapNeedsRefresh && (busy || reuse.checking))
          ? async (next) => {
              const wire: MindMapStyle = { structure: wireStructures[next.structure], branchLine: next.branchLine };

              await saveMap(currentMap, wire);
            }
          : undefined
      }
      onSlides={() => {
        if (currentArtifact) persistSelection(null, { id: currentArtifact.id, version: currentArtifact.version });
        setActiveDeck(undefined);
        setStage('setup');
        setMode('slides');
      }}
      onSource={(id) => {
        // Where the page has the cited source now, also for a map made before the page changed.
        const current = mapReferences.get(id);

        if (current) source(current);
        else setMissingSource({ open: true, pageRead: !!snapshot.serverSource });
      }}
      onClosePresentation={mapPresentationOpen ? closeMapPresentation : undefined}
    />
  ) : mapPresentationOpen && (mapLoading || mapPresentationError) ? (
    // A map that failed to load keeps this surface until the effect above closes it.
    <MindMapLoading onClose={closeMapPresentation} />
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
            {!mapStatus.retry && !mapStatus.loading && (reuse.job || canGenerateMap) && (
              <Button
                disabled={busy || reuse.checking || !!reuse.error}
                onClick={() => (reuse.job ? void openExisting() : void generate('mindmap'))}
              >
                {reuse.job ? 'Open mind map' : 'Generate AI mind map'}
              </Button>
            )}
            {showAIMap && (canWrite || !!savedStructuralArtifact) && !mapStatus.loading && (
              <Button variant='outline' onClick={() => setShowAIMap(false)}>
                Use page structure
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
        {canWrite && !reuse.job && aiMapUpgradeMessage(status) && (
          <PresentationPaywall message={aiMapUpgradeMessage(status)!} onUpgrade={upgrade} />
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
          {notice &&
            (upgradeRequired ? <PresentationPaywall message={notice} onUpgrade={upgrade} /> : <Notice>{notice}</Notice>)}
          {/* A presented mind map shows its own loading surface; closing it cancels or returns here. */}
          {busy && !compactSetup && !mapPresentationOpen && (
            <Notice>
              {jobState ? `Presentation ${jobState}…` : 'Preparing your presentation…'}{' '}
              <Action
                onClick={() => {
                  generation.current?.abort();
                }}
              >
                Cancel
              </Action>
            </Notice>
          )}
          {mode === 'slides' && loadedIdentity !== identity && !initialDeck ? (
            loadFailed ? (
              <PresentationState
                variant='error'
                title='Couldn’t load your presentation'
                message='Something went wrong while loading your saved presentation. Please try again.'
                actions={
                  <>
                    {onClose && (
                      <Button variant='outline' onClick={onClose}>
                        Back to page
                      </Button>
                    )}
                    <Button onClick={() => setLoadAttempt((value) => value + 1)}>Retry</Button>
                  </>
                }
              />
            ) : (
              <PresentationLoading message='Loading saved presentation…' />
            )
          ) : (
            mode === 'slides' && (
              <>
                <SlidesWorkflow
                  scope={scope}
                  snapshot={snapshot}
                  sourceSnapshot={sourceMatches ? snapshot : activeDeck?.source ?? snapshot}
                  activeDeck={activeDeck}
                  busy={busy}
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
                  styles={[...companyStyles, ...(status?.themes.map(themeToStyle) ?? [])]}
                  style={style}
                  onStyle={changeStyle}
                  plan={outlineDraft?.plan ?? plan}
                  onPlan={updatePlan}
                  stage={stage}
                  onStage={(next) => {
                    if (next === 'story' && (!plan || !canEditStory)) return;
                    setOutlineError(undefined);
                    if (next === 'story' && plan) {
                      setOutlineDraft({ plan: structuredClone(plan), baseline: structuredClone(plan) });
                      setStoryOpenedAt(Date.now());
                    } else setOutlineDraft(undefined);

                    setStage(next);
                  }}
                  onPrepareGeneration={canUseAI ? prepareSlides : undefined}
                  onGenerate={(slide, prepared) => {
                    void generate('slides', slide, undefined, prepared);
                  }}
                  onSource={(id) => {
                    // A deck made before the page changed still cites what the page has now. A deck
                    // opened in the slides window comes without a page read: nothing to open it in.
                    const current = resolveCitations([id], snapshot).get(id);

                    if (current) source(current);
                    else setMissingSource({ open: true, pageRead: !!snapshot.serverSource });
                  }}
                  hasOutlineChanges={outlineChanged}
                  outlineError={outlineError}
                  onApplyOutline={applyOutline}
                  onDiscardOutline={() => {
                    setOutlineDraft(undefined);
                    setOutlineError(undefined);
                    setStage(plan ? 'preview' : 'setup');
                  }}
                  exportReady={!!activeDeck?.version && !!status && canWrite}
                  initialAction={initialAction}
                  onDownload={async (requestId, signal, onJob) => {
                    if (!canWrite || !activeDeck?.version)
                      throw new Error('Editor access to a saved presentation is required for downloading.');
                    const result = await exportDeck(
                      scope,
                      { id: activeDeck.id, version: activeDeck.version },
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
                  canEdit={canEditStory}
                  maxSlides={status?.maxSlides}
                  maxTemplateBytes={templateUploadLimit(status)}
                  remainingSlides={status?.remainingSlides}
                  isPro={capabilities?.isPro}
                  customSlideCount={capabilities?.customSlideCount}
                  companyStyles={capabilities?.companyStyles}
                  exportAvailable={capabilities?.exportAvailable}
                  maxExportSlides={capabilities?.maxExportSlides}
                  onStatusRefresh={refreshStatus}
                  onUpgrade={onUpgrade ?? (() => setNotice('Open workspace billing to compare plans.'))}
                  sourceChanged={sourceChanged}
                  storyBlock={storyBlock}
                  origin={activeDeck ? 'Saved presentation' : 'Current page'}
                />
              </>
            )
          )}
          {mode === 'mindmap' && !mapPresentationOpen && (
            <>
              <div className='ps-map-mode-bar'>
                <div className='ps-segmented'>
                  <button aria-pressed={!showAIMap} onClick={() => setShowAIMap(false)}>
                    From page structure
                  </button>
                  <button aria-pressed={showAIMap} onClick={() => setShowAIMap(true)}>
                    AI mind map
                  </button>
                </div>
              </div>
              {currentArtifact && (currentArtifact.mapContentRevisions ? mapNeedsRefresh : currentArtifact.sourceRevision !== snapshot.revision) && (
                <Notice>
                  This map is not based on the page as it is now. Its sources open as long as they are still on
                  this page.
                </Notice>
              )}
              {!canGenerateMap && (!showAIMap || !!currentMap) && (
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
          <p>{String(selectedSource ?? 'Source content is unavailable.')}</p>
          <Action onClick={() => setSourceNode(undefined)}>Back to preview</Action>
        </div>
      </Dialog>
      <Dialog
        open={missingSource.open}
        onClose={() => setMissingSource((current) => ({ ...current, open: false }))}
        maxWidth='sm'
        fullWidth
      >
        <div className='ps-root ps-source-dialog'>
          <h2>{MISSING_SOURCE.documentTitle}</h2>
          <p>
            {missingSource.pageRead
              ? 'This source was not found in this page as it is now, so it cannot be opened from here.'
              : 'This source cannot be opened from here.'}
          </p>
          <Action onClick={() => setMissingSource((current) => ({ ...current, open: false }))}>
            <X size={14} />
            Close
          </Action>
        </div>
      </Dialog>
    </div>
  );
}
