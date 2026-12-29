import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as AIIcon } from '@/assets/icons/ai.svg';
import { ReactComponent as ChevronIcon } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as ArrowLeft } from '@/assets/icons/arrow_left.svg';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as InfoIcon } from '@/assets/icons/info.svg';
import { ReactComponent as PageIcon } from '@/assets/icons/page.svg';
import { ReactComponent as UpgradeIcon } from '@/assets/icons/upgrade.svg';
import { ReactComponent as Upload } from '@/assets/icons/upload.svg';
import { Button } from '@/components/ui/button';
import { CheckboxIndicator } from '@/components/ui/checkbox-indicator';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tooltip as AppTooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { countCodePoints, truncateCodePoints } from '@/utils/code-points';

import DeleteTemplateConfirm from './DeleteTemplateConfirm';
import { templateWasDeleted } from './deletion';
import { slideSubmissionTime } from './pending-generation';
import { analyzePresentationTemplate, assessPresentation, importPresentationTemplate, reviewPresentationTemplate } from './presentation-client';
import { presentationMessage } from './presentation-errors';
import { presentationUpgradeRequired, slideAllowanceMessage, templateUploadHint, templateUploadSizeMessage } from './presentation-policy';
import PresentationSettingsDropdown from './PresentationSettingsDropdown';
import { isUnreadTemplate, serverOptions } from './server-adapter';
import { slideStages } from './server-contract';
import { effectiveSlideOptions, instructionLength, MAX_INSTRUCTION_CHARACTERS } from './slide-guidance';
import SlideProgressMessage from './SlideProgressMessage';
import TemplatePages from './TemplatePages';
import { AUTOMATIC_STYLE } from './automatic-style';
import { SLIDE_TONES, SLIDE_DENSITIES } from './types';
import { Notice } from './ui';

import type { SlidesWorkflowProps } from './SlidesWorkflow';
import type { SlideAssessment, PresentationStyle, ReuseStage } from './types';

type AnalysisRetry = 'template' | 'sources';

const BACKGROUND_HINT_DELAY_MS = 30_000;

/**
 * The colors of a template that can be changed, with the keys of their label and full name. Where the content page is a
 * picture, the picture is the background, and the server keeps the text color that reads on it.
 */
const TEMPLATE_COLORS = [
  { key: 'color', label: 'accent', name: 'accentColor', onPicture: true },
  { key: 'background', label: 'background', name: 'backgroundColor', onPicture: false },
  { key: 'textColor', label: 'text', name: 'textColor', onPicture: false },
] as const;

/** Cloud sends text without codes. Match before translating so file-specific losses stay intact. */
const GENERAL_NOTES = [
  {
    message: 'Font files are not embedded; unavailable fonts require a reviewed fallback.',
    key: 'presentation.template.fontFallback',
  },
  {
    message: 'Imported text is reference content, not evidence for new claims. Review detected tokens, artwork and text slots before saving.',
    key: 'presentation.template.reviewContent',
  },
] as const;

/** Why a template has no pages. The server says one of them in the notes, and the settings show it below the name. */
const NO_PAGES_NOTES = [
  {
    message: 'The pages of this template could not be drawn. New slides will fill its sample slides instead.',
    key: 'presentation.template.previewUnavailable',
  },
  {
    message: 'The server was busy and could not draw the pages of this template. New slides will fill its sample slides until you import the file again.',
    key: 'presentation.template.previewBusy',
  },
] as const;

export default function SlideGenerationSetup({
  props,
  scope,
}: {
  props: SlidesWorkflowProps;
  scope?: { workspaceId: string; pageId: string };
}) {
  const { t, i18n } = useTranslation();
  const { snapshot, options, onOptions, style, onStyle, onGenerate, canGenerate, plan, onStage } = props;
  const busy = props.generationStage !== undefined;
  const openSaved = busy ? props.generationStage === 'opening' : props.reuse?.available;
  const designMode = (options.designMode ?? (style.templateName ? 'template' : 'auto')) === 'template' ? 'template' : 'auto';
  // The same brief controls the story, visual direction and length.
  const assessmentIdentity = (
    revision = snapshot.revision,
    selectedOptions = options,
    selectedStyle = style,
    bundle = props.promptBundleVersion
  ) => {
    const brief = serverOptions(selectedOptions);

    return JSON.stringify([
      scope?.workspaceId,
      scope?.pageId,
      revision,
      selectedOptions.includeProperties,
      selectedOptions.allowWebSearch,
      // The assessment of a deck was made for its template, also if that one is deleted now.
      selectedStyle.serverStyle?.reference ?? selectedStyle.templateDeleted ?? null,
      bundle,
      brief.purpose,
      brief.audience,
      brief.tone,
      brief.contentDensity,
      brief.instructions,
      brief.templateReuse,
    ]);
  };

  const assessmentKey = assessmentIdentity();
  const savedDeck = props.activeDeck;
  const savedAssessment =
    savedDeck?.assessment &&
    savedDeck.options &&
    assessmentKey ===
      assessmentIdentity(
        savedDeck.sourceRevision,
        savedDeck.options,
        savedDeck.style,
        savedDeck.assessment.promptBundleVersion
      )
      ? savedDeck.assessment.value
      : undefined;
  const cachedAssessment = props.assessmentCache?.get(assessmentKey) ?? savedAssessment;
  const [draft, setDraft] = useState<PresentationStyle>();
  const templateApproved = !!style.serverStyle && !style.requiresReview && style.reviewed !== false;
  const [assessed, setAssessed] = useState<{
    key: string;
    sourceRevision: string;
    assessment: SlideAssessment;
  }>();
  const assessment = assessed?.key === assessmentKey ? assessed.assessment : cachedAssessment;
  const assessmentRequest = useRef<AbortController>();
  // Once asked for this source, the purpose field stays while the user answers, even if a reassessment stops asking.
  const sourceKey = JSON.stringify([scope?.workspaceId, scope?.pageId, snapshot.revision]);
  const [asked, setAsked] = useState<{ key: string; question?: string }>();
  const purposeQuestion = asked?.key === sourceKey ? asked : undefined;
  const [analysisStage, setAnalysisStage] = useState<'preparing' | ReuseStage | 'analyzing'>();
  const assessing = !!analysisStage;
  const [importing, setImporting] = useState(false);
  const [analyzingTemplate, setAnalyzingTemplate] = useState(false);
  const templateRequest = useRef<AbortController>();
  const templates = useRef<HTMLDivElement>(null);
  // The saved template that is deleted after a question.
  const [toDelete, setToDelete] = useState<PresentationStyle>();
  const canImport = props.canImportTemplates ?? canGenerate;
  const controlsId = useId();
  const { remainingSlides } = props;
  const maxTemplateBytes = props.maxTemplateBytes === undefined ? 5 * 1024 * 1024 : props.maxTemplateBytes;
  const limitMessage = slideAllowanceMessage(remainingSlides);
  const canAssess = (props.canAssess ?? canGenerate) && (designMode !== 'template' || (templateApproved && !draft));
  const allowancePaywall = props.isPro === false ? limitMessage : undefined;
  const presetOptions = effectiveSlideOptions(options);
  const instructionCount = instructionLength(options);
  const instructionsTooLong = instructionCount > MAX_INSTRUCTION_CHARACTERS;
  const instructionLimitLabel = MAX_INSTRUCTION_CHARACTERS.toLocaleString(i18n.resolvedLanguage);
  // The assessment key already includes the versioned template reference. Never
  // serialize every imported slide and text slot on each instructions keystroke.
  const selectionKey = JSON.stringify([assessmentKey, options, style.id, style.serverStyle?.theme.id]);
  // Template analysis can be retried after editing instructions.
  const noticeKey = (retry?: AnalysisRetry) => JSON.stringify(retry === 'template' ? [
    scope?.workspaceId, scope?.pageId, snapshot.revision, designMode, canImport,
    props.isPro, props.companyStyles, maxTemplateBytes,
  ] : [
    selectionKey, props.isPro, props.companyStyles,
    remainingSlides, maxTemplateBytes,
  ]);
  const [feedback, setFeedback] = useState<{ key: string; message: string; upgrade: boolean; retry?: AnalysisRetry }>();
  const activeFeedback = feedback && feedback.key === noticeKey(feedback.retry) ? feedback : undefined;
  // Nothing can be generated before another choice. A job that runs already finishes with the template.
  const needsOtherTemplate = designMode === 'template' && !!style.templateDeleted && !draft && !importing && !busy;
  const notice = activeFeedback?.message ?? (needsOtherTemplate ? presentationMessage('templateDeleted') : '');
  const noticeUpgrade = activeFeedback?.upgrade ?? false;
  const setNotice = (message: string, upgrade = false, retry?: AnalysisRetry) =>
    setFeedback(message ? { key: noticeKey(retry), message, upgrade, retry } : undefined);

  useEffect(() => {
    setDraft(undefined);
    setImporting(false);
    setAnalyzingTemplate(false);
    return () => {
      templateRequest.current?.abort();
      templateRequest.current = undefined;
    };
  }, [scope?.workspaceId, scope?.pageId, snapshot.revision, designMode, canImport]);

  function cancelTemplateRequest() {
    templateRequest.current?.abort();
    templateRequest.current = undefined;
    setImporting(false);
    setAnalyzingTemplate(false);
  }

  async function runTemplateRequest(work: (signal: AbortSignal) => Promise<void>) {
    if (!canImport || templateRequest.current) return;
    const controller = new AbortController();

    templateRequest.current = controller;
    setImporting(true);
    setNotice('');
    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) {
        setNotice(error instanceof Error ? error.message : presentationMessage('general'), presentationUpgradeRequired(error), 'template');
      }
    } finally {
      if (templateRequest.current === controller) {
        if (!controller.signal.aborted) void props.onStatusRefresh?.();
        templateRequest.current = undefined;
        setImporting(false);
        setAnalyzingTemplate(false);
      }
    }
  }

  async function analyzeCandidate(candidate: PresentationStyle, signal: AbortSignal) {
    if (!scope || signal.aborted) return;
    setAnalyzingTemplate(true);
    const analyzed = await analyzePresentationTemplate(scope, candidate, signal)
      .catch((error: unknown) => leaveIfDeleted(candidate, error, signal));

    if (!signal.aborted) setDraft(analyzed);
  }

  /** Everybody can delete a template that is under review here. Then nothing is chosen. */
  async function leaveIfDeleted(template: PresentationStyle, error: unknown, signal: AbortSignal): Promise<never> {
    if (!scope || !(await templateWasDeleted(scope, error, template.serverStyle?.reference)) || signal.aborted) throw error;
    setDraft(undefined);
    onStyle(AUTOMATIC_STYLE);
    props.onTemplateDeleted?.(template.id);
    throw new Error(presentationMessage('templateDeleted'));
  }

  const hasSource =
    !!props.onPrepareGeneration ||
    !!snapshot.serverSource ||
    !!snapshot.blocks.length ||
    (options.includeProperties && !!snapshot.properties.length);
  const question =
    !!purposeQuestion &&
    assessment?.condition === 'ambiguous' &&
    !options.purpose?.trim();
  const requiresUpgrade = !openSaved && (!!allowancePaywall || noticeUpgrade);
  const [requestedSelection, setRequestedSelection] = useState<string>();
  const waitingForResult = requestedSelection === selectionKey;
  const progress = props.generationStage ?? (waitingForResult ? 'checking' : analysisStage);
  const submitting = progress !== undefined;
  const preparing = waitingForResult || assessing;
  const { onPreparing } = props;
  const activeJob = progress === 'running' || slideStages.some((stage) => stage === progress);
  const [showBackgroundHint, setShowBackgroundHint] = useState(false);
  const { workspaceId, pageId } = scope ?? {};

  useEffect(() => {
    if (!preparing) return;
    onPreparing?.(true);
    return () => onPreparing?.(false);
  }, [preparing, onPreparing]);

  useEffect(() => {
    setShowBackgroundHint(false);
    if (!activeJob) return;

    const submittedAt = workspaceId && pageId ? slideSubmissionTime({ workspaceId, pageId }) : undefined;
    const elapsed = submittedAt === undefined ? 0 : Date.now() - submittedAt;
    const timer = window.setTimeout(() => setShowBackgroundHint(true), Math.max(0, BACKGROUND_HINT_DELAY_MS - elapsed));

    return () => window.clearTimeout(timer);
  }, [activeJob, workspaceId, pageId]);

  const canPrepare = !!props.onPrepareGeneration;
  const canGenerateSelection = canGenerate && canAssess && !limitMessage;
  const ready =
    !instructionsTooLong &&
    (hasSource && (props.reuse?.available || canPrepare || canGenerateSelection)) &&
    !props.reuse?.error &&
    !busy &&
    (!assessing || props.reuse?.available) &&
    !importing &&
    !draft &&
    (designMode !== 'template' || templateApproved) &&
    (!question || props.reuse?.available);

  useEffect(() => {
    setAnalysisStage(undefined);
    return () => {
      assessmentRequest.current?.abort();
      assessmentRequest.current = undefined;
    };
  }, [selectionKey, canGenerateSelection, canPrepare]);

  // Initial generation waits for a pending lookup so a match can open without a new job.
  useEffect(() => {
    if (!requestedSelection) return;
    if (!waitingForResult || !ready) {
      setRequestedSelection(undefined);
      return;
    }

    if (props.reuse?.checking) return;
    setRequestedSelection(undefined);
    if (props.reuse?.available) props.reuse.onOpen();
    else void analyzeAndGenerate();
    // The requested selection captures this click; later edits cancel it instead of submitting.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedSelection, waitingForResult, ready, props.reuse]);
  const change = (patch: Partial<typeof options>) => onOptions({ ...options, ...patch });
  const changeInstructions = (field: HTMLTextAreaElement) => {
    // Native maxLength counts UTF-16 units. Clip only the inserted text, keeping the suffix
    // and letting users shorten an older saved instruction without discarding it on load.
    const limit = Math.max(instructionCount, MAX_INSTRUCTION_CHARACTERS);
    const { value, selectionStart } = field;

    if (countCodePoints(value) > limit) {
      const available = limit - countCodePoints(value.slice(selectionStart));

      if (available < 0) return;
      field.setRangeText('', truncateCodePoints(value, available).length, selectionStart, 'end');
    }

    if (field.value !== presetOptions.instructions) change({ instructions: field.value, instructionsEnabled: true });
  };

  const changePreset = (patch: Partial<Pick<typeof options, 'audience' | 'tone' | 'contentDensity'>>) =>
    change({
      audience: presetOptions.audience,
      tone: presetOptions.tone ?? 'auto',
      contentDensity: presetOptions.contentDensity ?? 'auto',
      preconfigure: true,
      ...patch,
    });

  const clearTemplate = () => {
    cancelTemplateRequest();
    setDraft(undefined);
    setNotice('');
    onStyle(AUTOMATIC_STYLE);
  };

  const chooseDesign = (mode: 'auto' | 'template') => {
    if (mode === designMode) return;
    cancelTemplateRequest();
    setDraft(undefined);
    setNotice('');
    change({ designMode: mode, ...(mode === 'auto' && { layoutPreference: 'auto' }) });
    if (mode === 'auto' && (style.serverStyle || style.templateDeleted)) onStyle(AUTOMATIC_STYLE);
  };

  async function analyzeAndGenerate() {
    if (!scope || (!canPrepare && !canGenerateSelection) || assessmentRequest.current) return;
    const controller = new AbortController();

    assessmentRequest.current = controller;
    setAnalysisStage(props.onPrepareGeneration ? 'preparing' : 'analyzing');
    setNotice('');
    try {
      const source = props.onPrepareGeneration
        ? await props.onPrepareGeneration(controller.signal, setAnalysisStage)
        : snapshot;

      if (!source || controller.signal.aborted) return;
      // Opening an existing result is free. A miss must still respect AI admission before assessment.
      if (!canGenerateSelection) {
        setNotice(allowancePaywall ?? presentationMessage('unavailable'), !!allowancePaywall, 'sources');
        return;
      }

      const key = assessmentIdentity(source.revision);
      const saved = savedDeck?.assessment && savedDeck.options && key === assessmentIdentity(
        savedDeck.sourceRevision, savedDeck.options, savedDeck.style, savedDeck.assessment.promptBundleVersion
      ) ? savedDeck.assessment.value : undefined;
      const cached = props.assessmentCache?.get(key) ??
        (assessed?.key === assessmentKey && assessed.sourceRevision === source.revision ? assessed.assessment : saved);

      if (!cached) setAnalysisStage('analyzing');
      const result = cached ?? (await assessPresentation({ scope, source, options, style }, controller.signal)).assessment;

      if (controller.signal.aborted) return;
      if (props.assessmentCache) {
        if (props.assessmentCache.size >= 20 && !props.assessmentCache.has(key))
          props.assessmentCache.delete(props.assessmentCache.keys().next().value);
        props.assessmentCache.set(key, result);
      }

      setAssessed({ key: assessmentKey, sourceRevision: source.revision, assessment: result });
      if (result.condition === 'ambiguous') {
        setAsked({ key: sourceKey, question: result.question });
        if (!options.purpose?.trim()) return;
      }

      // A saved deck may carry a retired palette. Only an explicit template
      // selection carries styling into a new full generation.
      onGenerate({ source, options, style: designMode === 'template' ? style : AUTOMATIC_STYLE });
    } catch (error) {
      const deleted = await templateWasDeleted(scope, error, style.serverStyle?.reference);

      if (controller.signal.aborted) return;
      if (deleted) props.onTemplateDeleted?.(style.id);
      else {
        setAssessed(undefined);
        setNotice(error instanceof Error ? error.message : presentationMessage('general'), presentationUpgradeRequired(error), 'sources');
        if (presentationUpgradeRequired(error)) void props.onStatusRefresh?.();
      }
    } finally {
      if (assessmentRequest.current === controller) {
        assessmentRequest.current = undefined;
        setAnalysisStage(undefined);
      }
    }
  }

  const generate = () => {
    if (!ready) return;
    if (props.reuse?.checking) setRequestedSelection(selectionKey);
    else if (props.reuse?.available) props.reuse.onOpen();
    else void analyzeAndGenerate();
  };

  const review = draft ?? (style.templateName ? style : undefined);
  // Saving it here would take the slides of the template away.
  const unread = !draft && isUnreadTemplate(style);
  const look = review?.serverStyle?.look;
  const warnings = review?.compatibilityWarnings;
  const noPages = NO_PAGES_NOTES.find(({ message }) => warnings?.includes(message));
  const notes = warnings?.filter((note) => note !== noPages?.message) ?? [];
  const losses = notes.filter((note) => !GENERAL_NOTES.some(({ message }) => message === note));
  // An older server cannot read the pages of a file, so another import would not help. It sends the notes only in the answer
  // to the upload.
  const importAgain = !look && !noPages && !!warnings && !review?.justImported;
  const samples = review?.serverStyle?.templateSlides ?? [];
  // The server skips a sample slide without a title as well.
  const sequence = samples.filter(({ title }) => title.trim());
  const needsReview = !!draft || !!review?.requiresReview || review?.reviewed === false;
  const requiresAnalysis = (!!review?.requiresReview || review?.reviewed === false) && !review?.serverStyle?.analysis;
  const analyzeTemplate = canImport && review && requiresAnalysis && !importing
    ? () => void runTemplateRequest((signal) => analyzeCandidate(review, signal))
    : undefined;
  const retryAnalysis = activeFeedback?.retry === 'template' ? analyzeTemplate
    : activeFeedback?.retry === 'sources' && ready ? generate : undefined;
  const savedTemplates = props.styles.filter((item) => item.serverStyle);
  const updateReview = (patch: Partial<PresentationStyle>) => {
    if (!review?.serverStyle) return;
    const next = { ...review, ...patch };

    setNotice('');
    setDraft({
      ...next,
      serverStyle: {
        ...review.serverStyle,
        theme: {
          ...review.serverStyle.theme,
          name: next.name,
          color: next.color,
          background: next.background,
          textColor: next.textColor ?? review.serverStyle.theme.textColor,
          font: next.font,
          bodyFont: next.bodyFont ?? next.font,
        },
      },
    });
  };

  function templateDeleted({ id }: PresentationStyle) {
    setToDelete(undefined);
    props.onTemplateDeleted?.(id);
    if (review?.id === id) clearTemplate();
    // It was chosen, but another one is under review.
    else if (style.id === id) onStyle(AUTOMATIC_STYLE);
  }

  const templateHeading = (
    <div className='ps-inline ps-between'>
      <strong>{review?.templateName}</strong>
      <AppTooltip delayDuration={500}>
        <TooltipTrigger asChild>
          <Button variant='ghost' size='icon' aria-label={t('presentation.removeTemplate')} onClick={clearTemplate}>
            <CloseIcon className='h-5 w-5' aria-hidden='true' />
          </Button>
        </TooltipTrigger>
        <TooltipContent className='z-[1500]'>{t('presentation.removeTemplate')}</TooltipContent>
      </AppTooltip>
    </div>
  );

  return (
    <section className='ps-ppt-setup' aria-label={t('presentation.settings')}>
      <header className='ps-ppt-heading'>
        <div>
          <span className='ps-ppt-heading-icon'>
            <AIIcon />
          </span>
          <h1>{t('presentation.create')}</h1>
        </div>
        {plan && !busy && (
          <Button variant='ghost' size='sm' className='shrink-0' onClick={() => onStage('preview')}>
            <ArrowLeft className='h-5 w-5 text-icon-primary' aria-hidden='true' />
            {t('presentation.back')}
          </Button>
        )}
      </header>
      <div className='ps-ppt-setup-body'>
        <fieldset className='min-w-0' disabled={busy || analysisStage === 'opening'}>
          <div className='ps-ppt-section-heading ps-ppt-source-heading'>
            <h2>{t('presentation.sources')}</h2>
            <AppTooltip>
              <TooltipTrigger asChild>
                <Button variant='ghost' size='icon-sm' aria-label={t('presentation.aboutSources')} className='text-icon-secondary'>
                  <InfoIcon className='h-5 w-5' aria-hidden='true' />
                </Button>
              </TooltipTrigger>
              <TooltipContent side='top' sideOffset={6} className='z-[1500] max-w-[320px] break-normal'>
                {t('presentation.sourcesHint')}
              </TooltipContent>
            </AppTooltip>
          </div>
          <div className='ps-ppt-source-card' aria-label={t('presentation.selectedSource')}>
            <PageIcon className='h-5 w-5 shrink-0 text-icon-primary' aria-hidden='true' />
            <strong>{snapshot.title}</strong>
            <span>{t('presentation.currentPage')}</span>
          </div>
          <div className='ps-ppt-section-heading'>
            <h2>{t('presentation.design')}</h2>
          </div>
          <div className='ps-ppt-design-choices' role='group' aria-label={t('presentation.design')}>
            {(
              [
                { id: 'template', label: t('presentation.importTemplate'), Icon: Upload },
                { id: 'auto', label: t('presentation.aiChoice'), Icon: AIIcon },
              ] as const
            ).map(({ id, label, Icon }) => (
              <Button
                key={id}
                variant='outline'
                className='min-w-0 whitespace-normal py-3'
                aria-pressed={designMode === id}
                onClick={() => chooseDesign(id)}
              >
                {designMode === id && <Icon className='h-5 w-5' aria-hidden='true' />}
                {label}
              </Button>
            ))}
          </div>
          {designMode === 'template' && (
            <div ref={templates} className='ps-ppt-import'>
              {!!savedTemplates.length && (
                <PresentationSettingsDropdown
                  className='mb-3 flex min-w-0 flex-col gap-2'
                  labelClassName='text-sm text-text-primary'
                  label={t('presentation.savedTemplates')}
                  value={savedTemplates.some((item) => item.id === review?.id) ? review!.id : ''}
                  options={[
                    { value: '', label: t('presentation.newTemplate') },
                    ...savedTemplates.map((item) => ({
                      value: item.id,
                      label: item.requiresReview || item.reviewed === false
                        ? t('presentation.template.unreviewed', { name: item.name, interpolation: { escapeValue: false } })
                        : item.name,
                      deletion: canImport ? {
                        label: t('presentation.template.delete', { name: item.name, interpolation: { escapeValue: false } }),
                        onSelect: () => setToDelete(item),
                      } : undefined,
                    })),
                  ]}
                  disabled={importing || busy}
                  onValueChange={(id) => {
                    const selected = savedTemplates.find((item) => item.id === id);

                    if (!selected) {
                      clearTemplate();
                      return;
                    }

                    cancelTemplateRequest();
                    setNotice('');
                    if (selected.requiresReview || selected.reviewed === false) setDraft(selected);
                    else {
                      setDraft(undefined);
                      onStyle(selected);
                    }
                  }}
                />
              )}
              {!review && (
                <label className={`ps-ppt-upload ${importing ? 'ps-disabled' : ''}`}>
                  <Upload className='h-5 w-5 text-icon-secondary' aria-hidden='true' />
                  <strong>
                    {importing ? t('presentation.reading') : t('presentation.upload')}
                  </strong>
                  <span>{templateUploadHint(maxTemplateBytes)}</span>
                  <input
                    aria-label={t('presentation.importLabel')}
                    type='file'
                    accept='.pptx,.potx'
                    disabled={importing || !scope || !canImport}
                    onChange={(e) => {
                      const file = e.target.files?.[0];

                      e.target.value = '';
                      if (!file || !scope) return;
                      if (maxTemplateBytes !== null && file.size > maxTemplateBytes) {
                        setNotice(templateUploadSizeMessage(maxTemplateBytes), props.isPro === false);
                        return;
                      }

                      void runTemplateRequest(async (signal) => {
                        const candidate = await importPresentationTemplate(scope, file, signal);

                        if (!signal.aborted) setDraft(candidate);
                        await analyzeCandidate(candidate, signal);
                      });
                    }}
                  />
                </label>
              )}
              {!review && (
                <p className='ps-muted'>
                  {t('presentation.importHint')}
                </p>
              )}
              {unread && <div className='ps-ppt-template-review'>{templateHeading}</div>}
              {review && !unread && (
                <div key={review.id} className='ps-ppt-template-review'>
                  {templateHeading}
                  <p className='ps-muted'>
                    {noPages ? t(noPages.key) : (look ? t('presentation.template.pages')
                      : t('presentation.template.layouts', { count: samples.length }))}
                    {importAgain && <span className='mt-1 block'>{t('presentation.template.importAgain')}</span>}
                  </p>
                  {look && scope && review.serverStyle && (
                    <TemplatePages
                      workspaceId={scope.workspaceId}
                      reference={review.serverStyle.reference}
                      look={look}
                      background={review.background}
                    />
                  )}
                  {analyzingTemplate && <p role='status' className='ps-muted'>{t('presentation.template.analyzing')}</p>}
                  {review.serverStyle?.analysis && (
                    <div className='flex flex-col gap-1 text-sm text-text-secondary' aria-label={t('presentation.template.analysis')}>
                      <strong>{t('presentation.template.analysis')}</strong>
                      <p>{review.serverStyle.analysis.description}</p>
                      <details>
                        <summary>{t('presentation.template.guidance')}</summary>
                        <p>{review.serverStyle.analysis.guidelines}</p>
                        </details>
                    </div>
                  )}
                  {analyzeTemplate && (
                    <Button variant='outline' className='self-start' onClick={analyzeTemplate}>
                      {t('presentation.template.analyze')}
                    </Button>
                  )}
                  <Label className='min-w-0 flex-col items-stretch gap-2 text-sm text-text-primary'>
                    {t('presentation.template.name')}
                    <Input
                      className='w-full font-normal'
                      aria-label={t('presentation.template.name')}
                      value={review.name}
                      maxLength={80}
                      disabled={importing}
                      onChange={(event) => updateReview({ name: event.target.value, templateName: event.target.value })}
                    />
                  </Label>
                  <div className='ps-ppt-detected-colors'>
                    {review.palette?.map((color, i) => (
                      <span key={`${color}-${i}`} style={{ background: color }} title={color} />
                    ))}
                  </div>
                  <div className='ps-ppt-theme-fields'>
                    {TEMPLATE_COLORS.filter(({ onPicture }) => onPicture || !look?.content.art).map(({ key, label, name }) => (
                      <label key={key}>
                        {t(`presentation.template.${label}`)}
                        <input
                          aria-label={t(`presentation.template.${name}`)}
                          type='color'
                          disabled={importing}
                          value={review[key]}
                          onChange={(e) => updateReview({ [key]: e.target.value })}
                        />
                      </label>
                    ))}
                  </div>
                  <div className='grid grid-cols-2 gap-3'>
                    <Label className='min-w-0 flex-col items-stretch gap-2 text-sm text-text-primary'>
                      {t('presentation.template.headingFont')}
                      <Input
                        className='w-full font-normal'
                        aria-label={t('presentation.template.headingFontName')}
                        disabled={importing}
                        value={review.font}
                        onChange={(e) => updateReview({ font: e.target.value })}
                      />
                    </Label>
                    <Label className='min-w-0 flex-col items-stretch gap-2 text-sm text-text-primary'>
                      {t('presentation.template.bodyFont')}
                      <Input
                        className='w-full font-normal'
                        aria-label={t('presentation.template.bodyFontName')}
                        disabled={importing}
                        value={review.bodyFont ?? review.font}
                        onChange={(e) => updateReview({ bodyFont: e.target.value })}
                      />
                    </Label>
                  </div>
                  {!!samples.length && (
                    <Label className='flex cursor-pointer items-start gap-2 text-sm font-normal text-text-primary'>
                      <input
                        className='peer sr-only'
                        type='checkbox'
                        checked={options.templateReuse !== 'style-only'}
                        onChange={(e) => change({ templateReuse: e.target.checked ? 'auto' : 'style-only' })}
                      />
                      <CheckboxIndicator
                        checked={options.templateReuse !== 'style-only'}
                        className='shrink-0 rounded-200 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-border-theme-thick'
                      />
                      {t('presentation.template.reuse')}
                    </Label>
                  )}
                  {!!sequence.length && (
                    <details>
                      <summary>{t('presentation.template.sequence')}</summary>
                      <ol>
                        {sequence.map(({ id, title }) => (
                          <li key={id}>{title}</li>
                        ))}
                      </ol>
                    </details>
                  )}
                  {!!notes.length && (
                    <details open={!!review.requiresReview && !!losses.length}>
                      <summary>{t('presentation.template.notes')}</summary>
                      <ul>
                        {losses.map((note) => <li key={note}>{note}</li>)}
                        {GENERAL_NOTES.filter(({ message }) => notes.includes(message)).map(({ key }) => (
                          <li key={key}>{t(key)}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {needsReview && (
                    <Button
                      className='self-start'
                      disabled={!canImport || importing || !review.name.trim() || requiresAnalysis}
                      onClick={() => {
                        if (!scope) return;
                        if (review.company && props.companyStyles === false) {
                          setNotice(presentationMessage('companyStyleNeedsPro'), true);
                          return;
                        }

                        void runTemplateRequest(async (signal) => {
                          const selected = await reviewPresentationTemplate(scope, review, signal)
                            .catch((error: unknown) => leaveIfDeleted(review, error, signal));

                          if (signal.aborted) return;
                          onStyle(selected);
                          setDraft(undefined);
                          setNotice('');
                        });
                      }}
                    >
                      {t('presentation.template.use')}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
          {purposeQuestion && (
            <Label className='mt-4 flex-col items-stretch gap-2 text-sm text-text-primary'>
              {purposeQuestion.question}
              <Input
                className='w-full font-normal'
                aria-label={t('presentation.purpose')}
                placeholder={t('presentation.purposeExample')}
                value={options.purpose ?? ''}
                onChange={(e) => change({ purpose: e.target.value })}
              />
            </Label>
          )}
          <section className='ps-ppt-instructions-section' aria-labelledby={`${controlsId}-instructions-heading`}>
            <div className='ps-ppt-section-heading'>
              <h2 id={`${controlsId}-instructions-heading`}>{t('presentation.instructions')}</h2>
              <span>{t('presentation.optional')}</span>
              <AppTooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant='ghost'
                    size='icon-sm'
                    aria-label={t('presentation.aboutInstructions')}
                    className='text-icon-secondary'
                  >
                    <InfoIcon className='h-5 w-5' aria-hidden='true' />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side='top' sideOffset={6} className='z-[1500] max-w-[320px] break-normal'>
                  {designMode === 'template' ? t('presentation.templateInstructionsHint') : t('presentation.instructionsHint')}
                </TooltipContent>
              </AppTooltip>
              <span id={`${controlsId}-instruction-count`} className='ml-auto whitespace-nowrap tabular-nums'>
                {instructionCount.toLocaleString(i18n.resolvedLanguage)} / {instructionLimitLabel}
                <span className='sr-only'> {t('presentation.characters')}</span>
              </span>
            </div>
            <textarea
              className='ps-ppt-instructions'
              aria-label={t('presentation.instructions')}
              aria-describedby={`${controlsId}-instruction-count`}
              aria-invalid={instructionsTooLong}
              rows={3}
              placeholder={
                designMode === 'template' ? t('presentation.templateInstructionsExample') : t('presentation.instructionsExample')
              }
              value={presetOptions.instructions}
              onChange={(e) => changeInstructions(e.currentTarget)}
            />
            {instructionsTooLong && (
              <p className='mt-1 text-xs text-text-error' role='alert'>
                {t('presentation.instructionsTooLong', { limit: instructionLimitLabel })}
              </p>
            )}
            <details className='ps-ppt-advanced'>
              <summary>
                <ChevronIcon className='h-5 w-5 text-icon-secondary' aria-hidden='true' />
                {t('presentation.moreSettings')}
              </summary>
              <div className='ps-ppt-presets' role='group' aria-label={t('presentation.presets')}>
                <PresentationSettingsDropdown
                  label={t('presentation.audience')}
                  labelClassName='text-sm font-medium leading-5 text-text-primary'
                  value={presetOptions.audience || 'Auto'}
                  options={(['Auto', 'Executives', 'Team', 'Clients', 'General'] as const).map((value) => ({
                    value,
                    label: value === 'Auto' ? t('presentation.aiChoice') : t(`presentation.${value}`),
                  }))}
                  onValueChange={(audience) => changePreset({ audience })}
                />
                <PresentationSettingsDropdown
                  label={t('presentation.tone')}
                  labelClassName='text-sm font-medium leading-5 text-text-primary'
                  value={presetOptions.tone ?? 'auto'}
                  options={SLIDE_TONES.map((value) => ({
                    value,
                    label: value === 'auto' ? t('presentation.aiChoice') : t(`presentation.${value}`),
                  }))}
                  onValueChange={(tone) => changePreset({ tone: tone as typeof options.tone })}
                />
                <PresentationSettingsDropdown
                  label={t('presentation.density')}
                  labelClassName='text-sm font-medium leading-5 text-text-primary'
                  value={presetOptions.contentDensity ?? 'auto'}
                  options={SLIDE_DENSITIES.map((value) => ({
                    value,
                    label: value === 'auto' ? t('presentation.aiChoice') : t(`presentation.${value}`),
                  }))}
                  onValueChange={(contentDensity) =>
                    changePreset({ contentDensity: contentDensity as typeof options.contentDensity })
                  }
                />
              </div>
            </details>
          </section>
          {snapshot.kind === 'row' && (
            <Label className='flex cursor-pointer items-start gap-2 text-sm font-normal text-text-primary'>
              <input
                className='peer sr-only'
                type='checkbox'
                checked={options.includeProperties}
                onChange={(e) => change({ includeProperties: e.target.checked })}
              />
              <CheckboxIndicator
                checked={options.includeProperties}
                className='shrink-0 rounded-200 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-border-theme-thick'
              />
              {t('presentation.properties')}
            </Label>
          )}
        </fieldset>
      </div>
      <footer className='ps-ppt-setup-footer'>
        {/* Beside the buttons that they are about, so that nobody has to scroll to learn why nothing happens. */}
        <div className='flex min-w-0 basis-full flex-col gap-3 empty:hidden'>
          {!allowancePaywall && limitMessage && !openSaved && <Notice>{limitMessage}</Notice>}
          {requiresUpgrade && (
            <div
              role='status'
              className='flex items-start gap-3 rounded-300 border border-border-primary bg-surface-primary p-4 text-sm'
              data-testid='presentation-upgrade-prompt'
            >
              <UpgradeIcon className='h-5 w-5 shrink-0 text-icon-primary' aria-hidden='true' />
              <div className='min-w-0 flex-1'>
                <p className='font-medium text-text-primary'>
                  {allowancePaywall ? t('presentation.limit') : t('presentation.upgradeRequired')}
                </p>
                <p className='mt-1 text-text-secondary'>{allowancePaywall ?? notice}</p>
              </div>
            </div>
          )}
          {props.reuse?.error && (
            <Notice>
              {props.reuse.error} <Button variant='link' size='sm' className='p-0' onClick={props.reuse.onRetry}>{t('presentation.retry')}</Button>
            </Notice>
          )}
          {notice && !openSaved && !requiresUpgrade && (
            <Notice>
              {notice}{' '}
              {retryAnalysis && (
                <Button variant='link' size='sm' className='p-0' onClick={retryAnalysis}>{t('presentation.retryAnalysis')}</Button>
              )}
            </Notice>
          )}
          {!busy && !hasSource && <Notice>{t('presentation.missingSource')}</Notice>}
        </div>
        {submitting && (
          <div className='ps-ppt-setup-progress'>
            <span
              aria-hidden='true'
              className='mt-0.5 h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-border-primary border-t-fill-theme-thick motion-reduce:animate-none'
            />
            <p className='min-w-0' role='status'>
              <SlideProgressMessage stage={progress} />
              {activeJob && showBackgroundHint && (
                <span className='mt-1 block text-balance text-xs text-text-secondary'>
                  {t('presentation.backgroundGenerationHint')}
                </span>
              )}
            </p>
          </div>
        )}
        {props.onCancel && (
          <Button variant='outline' size='lg' onClick={props.onCancel}>
            {t('button.cancel')}
          </Button>
        )}
        <Button
          size='lg'
          loading={submitting}
          disabled={requiresUpgrade ? importing : !ready}
          onClick={requiresUpgrade ? props.onUpgrade : generate}
        >
          {requiresUpgrade ? <UpgradeIcon className='h-5 w-5' aria-hidden='true' /> : <AIIcon className='h-4 w-4' />}
          {requiresUpgrade
            ? t('presentation.upgrade')
            : openSaved
            ? t('presentation.open')
            : plan
            ? t('presentation.regenerate')
            : t('presentation.generate')}
        </Button>
      </footer>
      {toDelete && scope && (
        <DeleteTemplateConfirm
          scope={scope}
          template={toDelete}
          container={templates.current?.closest('[role="dialog"]')}
          onDeleted={() => templateDeleted(toDelete)}
          onClose={() => setToDelete(undefined)}
          // The list, or the upload after the last template is gone.
          onCloseAutoFocus={() => templates.current?.querySelector<HTMLElement>('button, input')?.focus()}
        />
      )}
    </section>
  );
}
