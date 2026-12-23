import Dialog from '@mui/material/Dialog';
import { ArrowLeft, ArrowRight, Download, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as DownloadIcon } from '@/assets/icons/download.svg';
import { ReactComponent as PresentIcon } from '@/assets/icons/full_screen.svg';
import { ReactComponent as RegenerateIcon } from '@/assets/icons/regenerate.svg';
import { Button } from '@/components/ui/button';

import DeckSourceWarning from './DeckSourceWarning';
import { exportFileName } from './export-file-name';
import FullscreenControl from './FullscreenControl';
import { PresentationAPIError } from './presentation-client';
import { presentationUpgradeRequired } from './presentation-policy';
import PresentationFeedback from './PresentationFeedback';
import PresentationPaywall from './PresentationPaywall';
import { presenterNotes, savedDeckScene } from './server-scene';
import ServerSlideCanvas, { ServerSlideSceneProvider } from './ServerSlideCanvas';
import { describeSlideSources, numberSlideSources, slideSourceIds } from './slide-sources';
import SlideGenerationSetup from './SlideGenerationSetup';
import { isSameVersion, type Version } from './slide-history';
import SlideHistory, { EarlierVersion, useSlideHistory, useVersionDate, type SlideHistoryActions } from './SlideHistory';
import { citedBy, nameWrittenCitations, resolveCitations } from './source-citations';
import { sourceIdentities } from './source-numbering';
import {
  GenerationOptions,
  DeckAction,
  GenerationStage,
  PageSnapshot,
  PresentationStyle,
  ReuseStage,
  SavedDeck,
  SlideAssessment,
  SlidesStage,
  StoryPlan,
} from './types';
import { Action, Notice, SourceLinks } from './ui';
import { usePresentationFullscreen } from './usePresentationFullscreen';

import type { JobStatus, SlideHistoryEntry } from './server-contract';

/** The exact source and settings assessed for one Generate click. */
export interface PreparedSlideGeneration {
  source: PageSnapshot;
  options: GenerationOptions;
  style: PresentationStyle;
}

export interface SlidesWorkflowProps {
  snapshot: PageSnapshot;
  sourceSnapshot?: PageSnapshot;
  options: GenerationOptions;
  onOptions: (options: GenerationOptions) => void;
  onCancel?: () => void;
  styles: PresentationStyle[];
  style: PresentationStyle;
  onStyle: (style: PresentationStyle) => void;
  plan?: StoryPlan;
  activeDeck?: SavedDeck;
  stage: SlidesStage;
  onStage: (stage: SlidesStage) => void;
  onGenerate: (prepared?: PreparedSlideGeneration) => void;
  /**
   * Available when source reads and saved-result opening are allowed, independent of AI allowance.
   * Resolve fresh evidence on click; null means an unchanged saved result was opened.
   */
  onPrepareGeneration?: (signal: AbortSignal, onProgress: (stage: ReuseStage) => void) => Promise<PageSnapshot | null>;
  /** Tells while a click on Generate is prepared, before a job runs. */
  onPreparing?: (preparing: boolean) => void;
  onSource: (id: string) => void;
  onStyles: () => void;
  canGenerate: boolean;
  canImportTemplates?: boolean;
  canAssess?: boolean;
  promptBundleVersion?: string;
  assessmentCache?: Map<string, SlideAssessment>;
  canRegenerate?: boolean;
  remainingSlides?: number | null;
  isPro?: boolean;
  companyStyles?: boolean;
  exportAvailable?: boolean;
  maxExportSlides?: number;
  onStatusRefresh?: () => Promise<void>;
  maxTemplateBytes?: number | null;
  onUpgrade: () => void;
  lab?: boolean;
  sourceChanged: boolean;
  loadingSources?: boolean;
  onRetrySources?: () => void;
  sourceStatus?: 'other-page' | 'pending';
  origin: string;
  exportReady?: boolean;
  onDownload?: (
    requestId: string,
    signal: AbortSignal,
    onJob?: (job: JobStatus) => void,
    /** Another version than the one on the screen. */
    version?: Version
  ) => Promise<{ blob: Blob; fileName: string }>;
  initialAction?: DeckAction;
  scope?: { workspaceId: string; pageId: string; userId?: string };
  generationStage?: GenerationStage;
  reuse?: { available: boolean; checking: boolean; error?: string; onOpen: () => void; onRetry: () => void };
  /** Offers the other results of this page. */
  history?: SlideHistoryActions;
}

function ownsSlideShortcut(surface: HTMLElement, target: Element) {
  const dialog = surface.closest('[role="dialog"]');

  if (!dialog) return surface.contains(target) || target === document.body;
  // MUI moves focus just outside the dialog paper when a navigation button becomes disabled.
  if (target === dialog.parentElement && target.matches('[role="presentation"]')) return true;
  return target.closest('[role="dialog"]') === dialog;
}

export default function SlidesWorkflow(props: SlidesWorkflowProps) {
  const { t } = useTranslation();
  const {
    snapshot,
    sourceSnapshot = snapshot,
    style,
    plan,
    stage,
    onStage,
    onSource,
    lab = false,
    sourceChanged,
    sourceStatus,
    origin,
    exportReady = false,
    onDownload,
    initialAction,
    activeDeck,
    scope,
    history,
  } = props;
  const [index, setIndex] = useState(0);
  const [presenting, setPresenting] = useState(initialAction === 'present');
  const [downloadOpen, setDownloadOpen] = useState(initialAction === 'download');
  // The version from the history that the download is for. Without it, it is for the one on the screen.
  const [chosen, setChosen] = useState<SlideHistoryEntry>();
  const formatDate = useVersionDate();
  const [notice, setNotice] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  const [downloadUpgrade, setDownloadUpgrade] = useState(false);
  const retryId = useRef<string>();
  const downloadController = useRef<AbortController>();
  const previewRef = useRef<HTMLDivElement>(null);
  // An empty historical projection still means the original evidence was unavailable.
  // Never substitute today's wording for an omitted or deleted historical passage.
  const scene = savedDeckScene(props.activeDeck, props.scope?.workspaceId);
  const pageWarning = sourceStatus === 'other-page' ? 'other-page' : sourceChanged && !sourceStatus ? 'changed' : undefined;
  const savedCitations = scene?.citations;
  const previewSources = useMemo(() => {
    if (stage !== 'preview' || !plan) return;
    const citations = resolveCitations(plan.slides.flatMap(slideSourceIds), sourceSnapshot);
    const details = savedCitations
      ? new Map(Object.entries(savedCitations).map(([id, citation]) => [id, {
        ...citation,
        saved: true,
        canOpen: !!citation.url || citations.has(id),
      }]))
      : citedBy(describeSlideSources(sourceSnapshot, t), citations);
    const identities = citedBy(sourceIdentities(sourceSnapshot), citations);

    // Measurements and line ranges may share a navigation target but have distinct saved excerpts.
    for (const id of Object.keys(savedCitations ?? {})) {
      if (/:(?:figure|lines):\d+-\d+$/.test(id)) identities.set(id, JSON.stringify(['span', id]));
    }

    return { details, references: numberSlideSources(plan, details, identities, t) };
  }, [stage, plan, sourceSnapshot, savedCitations, t]);

  const { id: downloadId, version: downloadVersion } = chosen ?? activeDeck ?? {};

  useEffect(() => () => downloadController.current?.abort(), []);
  useEffect(() => {
    downloadController.current?.abort();
    retryId.current = undefined;
    setDownloading(false);
    setDownloadError('');
    setDownloadUpgrade(false);
  }, [downloadId, downloadVersion]);
  // Another deck starts at its first slide and at the top, before a frame of it is painted.
  useLayoutEffect(() => {
    setIndex(0);
    previewRef.current?.querySelectorAll('.ps-thumbnails, .ps-preview-main').forEach((element) => {
      element.scrollTop = element.scrollLeft = 0;
    });
  }, [activeDeck?.id, activeDeck?.version]);
  const knownHistory = useSlideHistory(scope, stage === 'preview' ? history?.pageDeck : undefined);
  const selectedIndex = Math.min(index, Math.max(0, (plan?.slides.length ?? 1) - 1));
  const slide = plan?.slides[selectedIndex];
  const sceneSlide = scene?.slides.find((item) => item.id === slide?.id);
  const notes = presenterNotes(slide?.notes, sceneSlide);
  const slideCount = plan?.slides.length ?? 0;

  useEffect(() => {
    if (stage !== 'preview' || presenting || downloadOpen || !slideCount) return;
    // The Generate button unmounts when preview opens, and "Back to latest" with the version that it leaves;
    // move their focus into the preview. A deletion in the history can change the deck as well, but the list stays open.
    if (!document.querySelector('.ps-history')) previewRef.current?.focus({ preventScroll: true });
    const navigate = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        !['ArrowLeft', 'ArrowRight'].includes(event.key)
      )
        return;
      const target = event.target instanceof Element ? event.target : null;
      const preview = previewRef.current;

      if (!target || !preview || !ownsSlideShortcut(preview, target)) return;
      if (
        target.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="slider"], [role="menu"], [role="listbox"], [role="tablist"]'
        )
      )
        return;
      event.preventDefault();
      const offset = event.key === 'ArrowRight' ? 1 : -1;

      setIndex((current) => Math.max(0, Math.min(slideCount - 1, Math.min(current, slideCount - 1) + offset)));
    };

    window.addEventListener('keydown', navigate);
    return () => window.removeEventListener('keydown', navigate);
  }, [stage, presenting, downloadOpen, slideCount, activeDeck?.id, activeDeck?.version]);

  const exportLimit = props.maxExportSlides;
  const freeExportBlocked = props.isPro === false &&
    (props.exportAvailable === false || (exportLimit !== undefined && (chosen?.slideCount ?? slideCount) > exportLimit));
  const exportMessage = exportLimit === undefined
    ? t('presentation.download.freeLimit') : t('presentation.download.freeLimitSlides', { count: exportLimit });

  function openDownload(version?: SlideHistoryEntry) {
    setChosen(version && activeDeck && !isSameVersion(version, activeDeck) ? version : undefined);
    setDownloadOpen(true);
    setNotice('');
  }

  function closeDownload() {
    downloadController.current?.abort();
    setDownloadOpen(false);
  }

  async function download() {
    if (!onDownload || downloading) return;
    // An uncertain delivery may already own the last export. Replaying its receipt stays free.
    if (!retryId.current && freeExportBlocked) {
      setDownloadError(exportMessage);
      setDownloadUpgrade(true);
      void props.onStatusRefresh?.();
      return;
    }

    const controller = new AbortController();

    downloadController.current = controller;
    const requestId = retryId.current ?? crypto.randomUUID();

    retryId.current = requestId;
    setDownloading(true);
    setDownloadError('');
    setDownloadUpgrade(false);
    try {
      const result = await onDownload(requestId, controller.signal, (job) => {
        // An earlier deck's cancellation can arrive after a new download has started.
        if (retryId.current === requestId && (job.state === 'failed' || job.state === 'canceled')) retryId.current = undefined;
      }, chosen);

      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(result.blob);
      const link = document.createElement('a');

      link.href = url;
      link.download = exportFileName((chosen ?? plan)?.title ?? '', result.fileName);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      retryId.current = undefined;
      setDownloadOpen(false);
      setNotice(t('presentation.download.done'));
    } catch (e) {
      if (!controller.signal.aborted) {
        // A failed job or a refusal leaves nothing to resume.
        const resumes = e instanceof PresentationAPIError && e.retryable;

        setDownloadError((e as Error).message + (resumes ? ` ${t('presentation.download.resume')}` : ''));
        setDownloadUpgrade(presentationUpgradeRequired(e));
        if (presentationUpgradeRequired(e)) void props.onStatusRefresh?.();
      }
    } finally {
      if (downloadController.current === controller) setDownloading(false);
    }
  }

  const content = (
    <div className='ps-slides-workflow'>
      {stage === 'setup' ? (
        <SlideGenerationSetup props={props} scope={props.scope} />
      ) : plan && slide && previewSources ? (
        <div className='ps-deck-preview' ref={previewRef} tabIndex={-1}>
          <header className='ps-preview-heading'>
            <div className='ps-preview-title'>
              <h2 title={plan.title}>{plan.title}</h2>
              <p aria-live='polite'>
                {history && activeDeck && !isSameVersion(activeDeck, history.pageDeck) ? (
                  <EarlierVersion deck={activeDeck} pageDeck={history.pageDeck} onLatest={history.onLatest} />
                ) : (
                  <>{style.name && <>{style.name} · </>}{t('presentation.deck.slideCount', { count: plan.slides.length })} · {origin}</>
                )}
              </p>
            </div>
            <div className='ps-preview-actions' role='group' aria-label={t('presentation.deck.actions')}>
              {history && scope && activeDeck && knownHistory && (
                <SlideHistory
                  {...history}
                  scope={scope}
                  entries={knownHistory}
                  shown={activeDeck}
                  onDownload={exportReady ? openDownload : undefined}
                />
              )}
              <Button
                variant='outline'
                disabled={!props.canRegenerate}
                onClick={() => onStage('setup')}
              >
                <RegenerateIcon className='h-4 w-4' aria-hidden='true' />
                {t('presentation.deck.regenerate')}
              </Button>
              <Button
                variant='outline'
                disabled={!exportReady}
                onClick={() => openDownload()}
              >
                <DownloadIcon className='h-4 w-4' aria-hidden='true' />
                {t('presentation.deck.export')}
              </Button>
              <Button onClick={() => setPresenting(true)}>
                <PresentIcon className='h-4 w-4' aria-hidden='true' />
                {t('presentation.present')}
              </Button>
            </div>
          </header>
          {(pageWarning || !!scene?.sourceWarnings?.length) && (
            <DeckSourceWarning
              key={JSON.stringify([scope?.workspaceId, activeDeck?.id, activeDeck?.version, pageWarning, scene?.sourceWarnings])}
              page={pageWarning}
              warnings={scene?.sourceWarnings}
              canRegenerate={!!props.canRegenerate && !sourceStatus}
              onDismiss={() => previewRef.current?.focus({ preventScroll: true })}
            />
          )}
          <div className='ps-preview-layout'>
            <nav className='ps-thumbnails' aria-label={t('presentation.deck.slideList')}>
              {plan.slides.map((s, i) => (
                <button
                  key={s.id}
                  aria-label={t('presentation.deck.previewSlide', { number: i + 1, title: s.title, interpolation: { escapeValue: false } })}
                  aria-current={selectedIndex === i ? 'true' : undefined}
                  className={selectedIndex === i ? 'ps-thumb-selected' : ''}
                  onClick={() => setIndex(i)}
                >
                  <span>{i + 1}</span>
                  <ServerSlideCanvas index={i} miniature />
                </button>
              ))}
            </nav>
            <div className='ps-preview-main'>
              <ServerSlideCanvas index={selectedIndex} />
              <div className='ps-inline ps-between ps-preview-controls'>
                <Button
                  variant='ghost'
                  size='icon'
                  disabled={!selectedIndex}
                  aria-label={t('presentation.deck.previous')}
                  aria-keyshortcuts='ArrowLeft'
                  onClick={() => setIndex(selectedIndex - 1)}
                >
                  <ArrowLeft size={16} />
                </Button>
                <span>
                  {selectedIndex + 1} / {plan.slides.length}
                </span>
                <Button
                  variant='ghost'
                  size='icon'
                  disabled={selectedIndex === plan.slides.length - 1}
                  aria-label={t('presentation.deck.next')}
                  aria-keyshortcuts='ArrowRight'
                  onClick={() => setIndex(selectedIndex + 1)}
                >
                  <ArrowRight size={16} />
                </Button>
              </div>
              <details className='ps-details'>
                <summary>{t('presentation.deck.details')}</summary>
                {props.loadingSources ? (
                  <p role='status' className='ps-notes'>{t('presentation.source.loadingList')}</p>
                ) : props.onRetrySources ? (
                  <Notice>
                    {t('presentation.source.listFailed')} <Action onClick={props.onRetrySources}>{t('presentation.retry')}</Action>
                  </Notice>
                ) : null}
                {(savedCitations || (!props.loadingSources && !props.onRetrySources)) && (
                  <SourceLinks
                    ids={slideSourceIds(slide)}
                    references={previewSources.references}
                    isPending={(id) => !!props.loadingSources && !savedCitations?.[id]?.url}
                    onSource={onSource}
                  />
                )}
                {(notes.length ? notes : [t('presentation.deck.noNotes')]).map((paragraph, i) => (
                  <p key={i} className='ps-notes'>{paragraph}</p>
                ))}
                {[...new Set([...slide.warnings, ...(sceneSlide?.warnings ?? [])])].map((warning) => (
                  <Notice key={warning}>{nameWrittenCitations(warning, sourceSnapshot, previewSources.details)}</Notice>
                ))}
              </details>
            </div>
          </div>
          {!lab && props.scope && !!props.activeDeck?.version && (
            <PresentationFeedback
              key={`${props.activeDeck.id}:${props.activeDeck.version}`}
              workspaceId={props.scope.workspaceId}
              id={props.activeDeck.id}
              version={props.activeDeck.version}
            />
          )}
        </div>
      ) : null}
      {notice && !downloadOpen && <Notice>{notice}</Notice>}
      {presenting && plan && (
        <DeckPresenter plan={plan} initialIndex={selectedIndex} onClose={() => setPresenting(false)} />
      )}
      <Dialog open={downloadOpen} onClose={closeDownload} maxWidth='sm' fullWidth>
        <div className='ps-root ps-download-dialog'>
          <div className='ps-icon-tile'>
            <Download size={25} />
          </div>
          <h2>{t(!lab && !exportReady ? 'presentation.download.unavailable' : 'presentation.download.title')}</h2>
          <p>{t(!lab && !exportReady ? 'presentation.download.accessNeeded' : 'presentation.download.description')}</p>
          {!exportReady && <Notice>{t('presentation.download.reload')}</Notice>}
          {chosen && <p>{chosen.title} · {formatDate(chosen.createdAt)}</p>}
          {!chosen && style.compatibilityWarnings?.map((w) => (
            <Notice key={w}>{w}</Notice>
          ))}
          {!downloadError && freeExportBlocked && (
            <PresentationPaywall message={exportMessage + ' ' + t('presentation.download.viewingFree')} onUpgrade={props.onUpgrade} />
          )}
          {downloadError &&
            (downloadUpgrade ? (
              <PresentationPaywall message={downloadError} onUpgrade={props.onUpgrade} />
            ) : (
              <Notice>{downloadError}</Notice>
            ))}
          <div className='ps-inline'>
            <Action onClick={closeDownload}>{t(downloading ? 'presentation.download.cancel' : 'presentation.deck.backToPreview')}</Action>
            <Action
              primary
              disabled={!exportReady || downloading}
              onClick={() => {
                void download();
              }}
            >
              {t(downloading ? 'presentation.download.preparing'
                : downloadError ? 'presentation.download.retry' : 'presentation.download.start')}
            </Action>
          </div>
        </div>
      </Dialog>
    </div>
  );

  return props.activeDeck && props.scope ? (
    <ServerSlideSceneProvider deck={props.activeDeck} scope={props.scope}>
      {content}
    </ServerSlideSceneProvider>
  ) : (
    content
  );
}

function DeckPresenter({ plan, initialIndex, onClose }: { plan: StoryPlan; initialIndex: number; onClose: () => void }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(initialIndex);
  const ref = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(false);
  const attach = useCallback((node: HTMLDivElement | null) => {
    ref.current = node;
    setMounted(!!node);
  }, []);
  const fullscreen = usePresentationFullscreen(ref);
  const entered = useRef(false);
  const enterFullscreen = fullscreen.toggle;

  useEffect(() => {
    if (mounted) void enterFullscreen();
  }, [mounted, enterFullscreen]);
  useEffect(() => {
    if (fullscreen.active) entered.current = true;
    else if (entered.current) onClose();
  }, [fullscreen.active, onClose]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const forward = ['ArrowRight', 'PageDown', ' '].includes(e.key);

      if (!forward && !['ArrowLeft', 'PageUp'].includes(e.key)) return;
      const target = e.target instanceof Element ? e.target : null;
      const presenter = ref.current;

      if (!presenter) return;
      // Fullscreen can leave focus on the body.
      if (target && target !== document.body && !ownsSlideShortcut(presenter, target)) return;
      if (
        target?.closest(
          'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="slider"], [role="menu"], [role="listbox"], [role="tablist"]'
        )
      )
        return;
      // Buttons keep Space activation; arrows still navigate after clicking a presenter control.
      if (e.key === ' ' && target?.closest('button, a[href], summary, [role="button"], [role="link"]')) return;

      e.preventDefault();
      setIndex((i) => Math.max(0, Math.min(plan.slides.length - 1, i + (forward ? 1 : -1))));
    };

    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [plan.slides.length]);
  return (
    <Dialog
      open
      fullScreen
      onClose={(_event, reason) => {
        if (reason === 'escapeKeyDown' && fullscreen.isActive()) void fullscreen.toggle();
        else onClose();
      }}
    >
      <div className='ps-root ps-presenter' ref={attach}>
        <header>
          <span>{plan.title}</span>
          <Action aria-label={t('presentation.deck.exit')} onClick={onClose}>
            <X size={18} />
          </Action>
        </header>
        <main className='ps-deck-fullscreen'>
          <ServerSlideCanvas index={index} />
        </main>
        <footer>
          <span>{t('presentation.deck.keys')}</span>
          <div className='ps-inline'>
            <Action aria-label={t('presentation.deck.previous')} disabled={!index} onClick={() => setIndex(index - 1)}>
              <ArrowLeft size={17} />
            </Action>
            <span>
              {index + 1} / {plan.slides.length}
            </span>
            <Action
              aria-label={t('presentation.deck.next')}
              disabled={index === plan.slides.length - 1}
              onClick={() => setIndex(index + 1)}
            >
              <ArrowRight size={17} />
            </Action>
          </div>
          <FullscreenControl fullscreen={fullscreen} />
        </footer>
      </div>
    </Dialog>
  );
}
