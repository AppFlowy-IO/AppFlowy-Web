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
import { Switch } from '@/components/ui/switch';
import { Tooltip as AppTooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { analyzePresentationTemplate, assessPresentation, importPresentationTemplate, reviewPresentationTemplate } from './presentation-client';
import { COMPANY_STYLE_MESSAGE, presentationUpgradeRequired, slideCountLimitMessage, templateUploadHint, templateUploadSizeMessage } from './presentation-policy';
import PresentationSettingsDropdown from './PresentationSettingsDropdown';
import { serverOptions } from './server-adapter';
import { effectiveSlideOptions } from './slide-guidance';
import { SLIDE_COUNT_PRESETS } from './slide-limits';
import { AUTOMATIC_STYLE } from './automatic-style';
import SlideCountDropdown from './SlideCountDropdown';
import { SLIDE_TONES, SLIDE_DENSITIES } from './types';
import { Notice } from './ui';

import type { SlidesWorkflowProps } from './SlidesWorkflow';
import type { SlideAssessment, PresentationStyle } from './types';

type AnalysisRetry = 'template' | 'sources';

const slideCounts: readonly number[] = SLIDE_COUNT_PRESETS;

export default function SlideGenerationSetup({
  props,
  scope,
  busy = false,
}: {
  props: SlidesWorkflowProps;
  scope?: { workspaceId: string; pageId: string };
  busy?: boolean;
}) {
  const { t } = useTranslation();
  const { snapshot, options, onOptions, style, onStyle, onGenerate, canGenerate, plan, onStage } = props;
  const designMode = (options.designMode ?? (style.templateName ? 'template' : 'auto')) === 'template' ? 'template' : 'auto';
  // Assessment uses the effective brief, including visual instructions. A count change
  // alone can reuse the same source analysis and visual direction.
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
      selectedStyle.serverStyle?.reference ?? null,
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
  const [assessing, setAssessing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [analyzingTemplate, setAnalyzingTemplate] = useState(false);
  const templateRequest = useRef<AbortController>();
  const canImport = props.canImportTemplates ?? canGenerate;
  const controlsId = useId();
  const autoCount = options.slideCountMode === 'auto';
  const selectedCount = options.slideCount;
  const selection = options.slideCountSelection;
  const { remainingSlides, maxSlides } = props;
  const maxTemplateBytes = props.maxTemplateBytes === undefined ? 5 * 1024 * 1024 : props.maxTemplateBytes;
  const recommendedCount = Math.min(
    assessment?.recommendedSlideCount ?? options.slideCount,
    maxSlides ?? Infinity,
    remainingSlides ?? Infinity
  );
  const limitMessage = slideCountLimitMessage(autoCount ? recommendedCount : selectedCount, props);
  const showCustomCount =
    !autoCount &&
    (selection === 'custom' || (!selection && !slideCounts.includes(selectedCount)));
  const customDenied = showCustomCount && props.customSlideCount === false;
  const canAssess = (props.canAssess ?? canGenerate) && !customDenied && (designMode !== 'template' || (templateApproved && !draft));
  const countPaywall = props.reuse?.available ? undefined : customDenied ? t('presentation.customLimit') : props.isPro === false ? limitMessage : undefined;
  const presetOptions = effectiveSlideOptions(options);
  // The assessment key already includes the versioned template reference. Never
  // serialize every imported slide and text slot on each instructions keystroke.
  const selectionKey = JSON.stringify([assessmentKey, options, style.id, style.serverStyle?.theme.id]);
  // Template analysis can be retried after changing the count or instructions.
  const noticeKey = (retry?: AnalysisRetry) => JSON.stringify(retry === 'template' ? [
    scope?.workspaceId, scope?.pageId, snapshot.revision, designMode, canImport,
    props.isPro, props.companyStyles, maxTemplateBytes,
  ] : [
    selectionKey, props.isPro, props.customSlideCount, props.companyStyles,
    remainingSlides, maxSlides, maxTemplateBytes,
  ]);
  const [feedback, setFeedback] = useState<{ key: string; message: string; upgrade: boolean; retry?: AnalysisRetry }>();
  const activeFeedback = feedback && feedback.key === noticeKey(feedback.retry) ? feedback : undefined;
  const notice = activeFeedback?.message ?? '';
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
        setNotice(error instanceof Error ? error.message : 'Unable to load the template.', presentationUpgradeRequired(error), 'template');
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
    const analyzed = await analyzePresentationTemplate(scope, candidate, signal);

    if (!signal.aborted) setDraft(analyzed);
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
  const requiresUpgrade = !props.reuse?.available && (!!countPaywall || noticeUpgrade);
  const [requestedSelection, setRequestedSelection] = useState<string>();
  const waitingForResult = requestedSelection === selectionKey;
  const submitting = busy || waitingForResult || assessing;
  const canPrepare = !!props.onPrepareGeneration;
  const canGenerateSelection = canGenerate && canAssess && !limitMessage && !customDenied;
  const ready =
    (hasSource && (props.reuse?.available || canPrepare || canGenerateSelection)) &&
    !props.reuse?.error &&
    !busy &&
    (!assessing || props.reuse?.available) &&
    !importing &&
    !draft &&
    (designMode !== 'template' || templateApproved) &&
    (!question || props.reuse?.available);
  const showProgress = submitting;

  useEffect(() => {
    setAssessing(false);
    return () => {
      assessmentRequest.current?.abort();
      assessmentRequest.current = undefined;
    };
  }, [selectionKey, canGenerateSelection, canPrepare]);

  // Only an explicit click waits for a background lookup. If a match arrives, Open must win
  // over artifact regeneration, which deliberately bypasses reuse on the server.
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
  const selectCount = (next: 'auto' | { count: number; selection: 'preset' | 'custom' }) => {
    change(next === 'auto'
      ? { slideCountMode: 'auto', slideCountSelection: undefined }
      : { slideCount: next.count, slideCountMode: 'fixed', slideCountSelection: next.selection });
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
    if (mode === 'auto' && style.serverStyle) onStyle(AUTOMATIC_STYLE);
  };

  async function analyzeAndGenerate() {
    if (!scope || (!canPrepare && !canGenerateSelection) || assessmentRequest.current) return;
    const controller = new AbortController();

    assessmentRequest.current = controller;
    setAssessing(true);
    setNotice('');
    try {
      const source = props.onPrepareGeneration ? await props.onPrepareGeneration(controller.signal) : snapshot;

      if (!source || controller.signal.aborted) return;
      // Opening an existing result is free. A miss must still respect AI admission before assessment.
      if (!canGenerateSelection) {
        setNotice(countPaywall ?? 'New slides are unavailable right now. Please try again shortly.', !!countPaywall, 'sources');
        return;
      }

      const key = assessmentIdentity(source.revision);
      const saved = savedDeck?.assessment && savedDeck.options && key === assessmentIdentity(
        savedDeck.sourceRevision, savedDeck.options, savedDeck.style, savedDeck.assessment.promptBundleVersion
      ) ? savedDeck.assessment.value : undefined;
      const cached = props.assessmentCache?.get(key) ??
        (assessed?.key === assessmentKey && assessed.sourceRevision === source.revision ? assessed.assessment : saved);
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
      if (!controller.signal.aborted) {
        setAssessed(undefined);
        setNotice(error instanceof Error ? error.message : 'Unable to analyze the sources.', presentationUpgradeRequired(error), 'sources');
        if (presentationUpgradeRequired(error)) void props.onStatusRefresh?.();
      }
    } finally {
      if (assessmentRequest.current === controller) {
        assessmentRequest.current = undefined;
        setAssessing(false);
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
        <div className='ps-ppt-web-search-setting'>
          <div>
            <Label className='cursor-pointer text-sm text-text-primary' htmlFor={`${controlsId}-web-search`}>{t('presentation.webSearch')}</Label>
            <p id={`${controlsId}-web-search-description`} className='mt-1 text-xs text-text-secondary'>
              {t('presentation.webSearchHint')}
            </p>
          </div>
          <Switch
            id={`${controlsId}-web-search`}
            aria-label={t('presentation.webSearch')}
            aria-describedby={`${controlsId}-web-search-description`}
            checked={options.allowWebSearch}
            onCheckedChange={(checked) => change({ allowWebSearch: checked })}
          />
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
          <div className='ps-ppt-import'>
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
                    label: `${item.name}${item.requiresReview || item.reviewed === false ? ' · Review required' : ''}`,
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
            {review && (
              <div className='ps-ppt-template-review'>
                <div className='ps-inline ps-between'>
                  <strong>{review.templateName}</strong>
                  <AppTooltip delayDuration={500}>
                    <TooltipTrigger asChild>
                      <Button variant='ghost' size='icon' aria-label={t('presentation.removeTemplate')} onClick={clearTemplate}>
                        <CloseIcon className='h-5 w-5' aria-hidden='true' />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent className='z-[1500]'>{t('presentation.removeTemplate')}</TooltipContent>
                  </AppTooltip>
                </div>
                <p className='ps-muted'>
                  {review.serverStyle?.templateSlides.length ?? 0} supported layouts · Review the colors and fonts.
                </p>
                {analyzingTemplate && <p role='status' className='ps-muted'>Analyzing template theme with AI…</p>}
                {review.serverStyle?.analysis && (
                  <div className='flex flex-col gap-1 text-sm text-text-secondary' aria-label='AI theme analysis'>
                    <strong>AI theme analysis</strong>
                    <p>{review.serverStyle.analysis.description}</p>
                    <details>
                      <summary>Design guidance</summary>
                      <p>{review.serverStyle.analysis.guidelines}</p>
                      </details>
                  </div>
                )}
                {analyzeTemplate && (
                  <Button variant='outline' className='self-start' onClick={analyzeTemplate}>
                    Analyze theme with AI
                  </Button>
                )}
                <Label className='min-w-0 flex-col items-stretch gap-2 text-sm text-text-primary'>
                  Template name
                  <Input
                    className='w-full font-normal'
                    aria-label='Template name'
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
                  {(['color', 'background', 'textColor'] as const).map((key, i) => (
                    <label key={key}>
                      {['Accent', 'Background', 'Text'][i]}
                      <input
                        aria-label={`Template ${['accent', 'background', 'text'][i]} color`}
                        type='color'
                        disabled={importing}
                        value={review[key] ?? '#20242B'}
                        onChange={(e) => updateReview({ [key]: e.target.value })}
                      />
                    </label>
                  ))}
                </div>
                <div className='grid grid-cols-2 gap-3'>
                  <Label className='min-w-0 flex-col items-stretch gap-2 text-sm text-text-primary'>
                    Heading font
                    <Input
                      className='w-full font-normal'
                      aria-label='Template heading font'
                      disabled={importing}
                      value={review.font}
                      onChange={(e) =>
                        updateReview({
                          font: e.target.value,
                          templateSlides: review.templateSlides?.map((s) => ({
                            ...s,
                            elements: s.elements.map((el) =>
                              el.type === 'text' && el.role === 'title' ? { ...el, font: e.target.value } : el
                            ),
                          })),
                        })
                      }
                    />
                  </Label>
                  <Label className='min-w-0 flex-col items-stretch gap-2 text-sm text-text-primary'>
                    Body font
                    <Input
                      className='w-full font-normal'
                      aria-label='Template body font'
                      disabled={importing}
                      value={review.bodyFont ?? review.font}
                      onChange={(e) =>
                        updateReview({
                          bodyFont: e.target.value,
                          templateSlides: review.templateSlides?.map((s) => ({
                            ...s,
                            elements: s.elements.map((el) =>
                              el.type === 'text' && el.role !== 'title' ? { ...el, font: e.target.value } : el
                            ),
                          })),
                        })
                      }
                    />
                  </Label>
                </div>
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
                  Reuse its sequence and sections when the topics are similar
                </Label>
                {review.templateSlides?.length ? (
                  <details>
                    <summary>Detected slide sequence</summary>
                    <ol>
                      {review.templateSlides.map((s) => (
                        <li key={s.id}>{s.title}</li>
                      ))}
                    </ol>
                    </details>
                ) : null}
                {!!review.compatibilityWarnings?.length && (
                  <details>
                    <summary>Import notes</summary>
                    {review.compatibilityWarnings.map((w) => (
                      <p key={w}>{w}</p>
                    ))}
                    </details>
                )}
                {needsReview && (
                  <Button
                    className='self-start'
                    disabled={!canImport || importing || !review.name.trim() || requiresAnalysis}
                    onClick={() => {
                      if (!scope) return;
                      if (review.company && props.companyStyles === false) {
                        setNotice(COMPANY_STYLE_MESSAGE, true);
                        return;
                      }

                      void runTemplateRequest(async (signal) => {
                        const selected = await reviewPresentationTemplate(scope, review, signal);

                        if (signal.aborted) return;
                        onStyle(selected);
                        setDraft(undefined);
                        setNotice('');
                      });
                    }}
                  >
                    Use this template
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
        <div className='ps-ppt-slide-count'>
          <div className='ps-ppt-section-heading'>
            <h2 id={`${controlsId}-slide-count`}>{t('presentation.slideCount')}</h2>
          </div>
          <div className='ps-ppt-count-options' role='group' aria-labelledby={`${controlsId}-slide-count`}>
            <Button
              variant='outline'
              className='min-w-0'
              disabled={busy}
              aria-pressed={autoCount}
              onClick={() => {
                // The Auto count is derived from the assessment; the server receives no count for it.
                selectCount('auto');
              }}
            >
              {t('presentation.auto')}
            </Button>
            {slideCounts.map((count) => (
              <Button
                variant='outline'
                key={count}
                type='button'
                disabled={busy}
                aria-pressed={!autoCount && !showCustomCount && selectedCount === count}
                onClick={() => {
                  selectCount({ count, selection: 'preset' });
                }}
              >
                {count}
              </Button>
            ))}
            <SlideCountDropdown
              value={showCustomCount ? selectedCount : undefined}
              maxCount={maxSlides}
              disabled={busy || maxSlides === undefined}
              allowed={props.customSlideCount}
              onUpgrade={props.onUpgrade}
              onValueChange={(slideCount) => {
                selectCount({ count: slideCount, selection: 'custom' });
              }}
            />
          </div>
          {!countPaywall && limitMessage && !props.reuse?.available && <Notice>{limitMessage}</Notice>}
          {requiresUpgrade && (
            <div
              role='status'
              className='mt-2 flex items-start gap-3 rounded-300 border border-border-primary bg-surface-primary p-4 text-sm'
              data-testid='presentation-upgrade-prompt'
            >
              <UpgradeIcon className='h-5 w-5 shrink-0 text-icon-primary' aria-hidden='true' />
              <div className='min-w-0 flex-1'>
                <p className='font-medium text-text-primary'>
                  {!countPaywall ? t('presentation.upgradeRequired') : remainingSlides === 0 ? t('presentation.limit')
                    : customDenied ? t('presentation.presetOrUpgrade') : t('presentation.fewerOrUpgrade')}
                </p>
                <p className='mt-1 text-text-secondary'>{countPaywall ?? notice}</p>
              </div>
            </div>
          )}
        </div>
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
          </div>
          <textarea
            className='ps-ppt-instructions'
            aria-label={t('presentation.instructions')}
            rows={3}
            maxLength={6000}
            placeholder={
              designMode === 'template' ? t('presentation.templateInstructionsExample') : t('presentation.instructionsExample')
            }
            value={options.instructionsEnabled === false ? '' : options.instructions}
            onChange={(e) => change({ instructions: e.target.value, instructionsEnabled: true })}
          />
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
        {props.reuse?.error && (
          <Notice>
            {props.reuse.error} <Button variant='link' size='sm' className='p-0' onClick={props.reuse.onRetry}>{t('presentation.retry')}</Button>
          </Notice>
        )}

        {notice && !props.reuse?.available && !requiresUpgrade && (
          <Notice>
            {notice}{' '}
            {retryAnalysis && (
              <Button variant='link' size='sm' className='p-0' onClick={retryAnalysis}>{t('presentation.retryAnalysis')}</Button>
            )}
          </Notice>
        )}
        {!hasSource && <Notice>{t('presentation.missingSource')}</Notice>}
      </div>
      <footer className='ps-ppt-setup-footer'>
        <p className='ps-ppt-setup-progress' role={showProgress ? 'status' : undefined} aria-hidden={!showProgress}>
          {showProgress && (
            <>
              <span
                aria-hidden='true'
                className='h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-border-primary border-t-fill-theme-thick motion-reduce:animate-none'
              />
              {assessing
                ? t('presentation.analyzing')
                : waitingForResult
                ? t('presentation.preparing')
                : busy
                ? props.reuse?.available
                  ? t('presentation.openingDeck')
                  : t('presentation.generatingDeck')
                : t('presentation.analyzing')}
            </>
          )}
        </p>
        {props.onCancel && (
          <Button variant='outline' size='lg' onClick={props.onCancel}>
            {t('button.cancel')}
          </Button>
        )}
        <Button
          size='lg'
          disabled={
            (requiresUpgrade ? busy || importing : !ready) ||
            // An explicit click waits for the selected saved-result lookup before analysis.
            waitingForResult ||
            assessing
          }
          onClick={requiresUpgrade ? props.onUpgrade : generate}
        >
          {requiresUpgrade ? <UpgradeIcon className='h-5 w-5' aria-hidden='true' /> : <AIIcon className='h-4 w-4' />}
          {requiresUpgrade
            ? t('presentation.upgrade')
            : submitting
            ? props.reuse?.available
              ? t('presentation.opening')
              : t('presentation.generating')
            : props.reuse?.available
            ? t('presentation.open')
            : plan
            ? t('presentation.regenerate')
            : t('presentation.generate')}
        </Button>
      </footer>
    </section>
  );
}
