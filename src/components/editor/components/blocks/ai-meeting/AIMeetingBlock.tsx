import CircularProgress from '@mui/material/CircularProgress';
import TextareaAutosize from '@mui/material/TextareaAutosize';
import { forwardRef, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Element, Node } from 'slate';
import { useReadOnly, useSlateStatic } from 'slate-react';

import { WEB_LIVE_MEETINGS_ENABLED } from '@/application/integrations/meeting-start';
import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { BlockType, UIVariant } from '@/application/types';
import { ReactComponent as TranscriptIcon } from '@/assets/icons/ai_meeting_transcript_tab.svg';
import { ReactComponent as NotesIcon } from '@/assets/icons/ai_notes.svg';
import { ReactComponent as SummaryIcon } from '@/assets/icons/ai_summary_tab.svg';
import { ReactComponent as TriangleDownIcon } from '@/assets/icons/triangle_down.svg';
import { useMeetingEnabled } from '@/components/app/hooks/useMeetingEnabled';
import { useIsTemplateDocument } from '@/components/database/components/template/TemplateParentContext';
import { AIMeetingNode, EditorElementProps } from '@/components/editor/editor.type';
import { useEditorContext } from '@/components/editor/EditorContext';
import { useEditorPreviewId } from '@/components/editor/EditorPreviewContext';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { initializeMeetingSections, isLiveMeeting } from './ai-meeting.import';
import {
  buildCopyText,
  COPY_META,
  type CopyMeta,
  type TabKey,
  getBaseSpeakerId,
  getFlutterTabKeys,
  hasChildBlocks,
  parseSpeakerInfoMap,
} from './ai-meeting.utils';
import { AIMeetingChat, type AIMeetingChatHandle } from './AIMeetingChat';
import { ChatStarters } from './ChatStarters';
import {
  AIMeetingErrorBanner,
  AIMeetingImportActions,
  AIMeetingImportProgress,
  AIMeetingTranscriptLanguage,
  AIMeetingUpgradeBanner,
} from './AIMeetingImport';
import { AIMeetingLanguageBanner } from './AIMeetingLanguageBanner';
import { AIMeetingMoreMenu } from './AIMeetingMoreMenu';
import { AIMeetingRecording } from './AIMeetingRecording';
import { AIMeetingSummaryErrorBanner } from './AIMeetingSummaryErrorBanner';
import { useMeetingRecording } from './MeetingRecorderContext';
import { MeetingSkillActions } from './MeetingSkillActions';
import { MeetingSkills, PageMeetings } from './MeetingSkills';
import { MeetingSpeakerProvider } from './MeetingSpeakerContext';
import { RegenerateMenu } from './RegenerateMenu';
import { useAIMeetingClipboard } from './useAIMeetingClipboard';
import { useAIMeetingImport } from './useAIMeetingImport';
import { SUMMARY_LANGUAGE_OPTIONS, useAIMeetingRegenerate } from './useAIMeetingRegenerate';
import './ai-meeting.scss';

const DEFAULT_TITLE = 'Meeting';

const TAB_DEFS = [
  {
    key: 'summary',
    type: BlockType.AIMeetingSummaryBlock,
    labelKey: 'document.aiMeeting.tab.summary',
    Icon: SummaryIcon,
  },
  {
    key: 'notes',
    type: BlockType.AIMeetingNotesBlock,
    labelKey: 'document.aiMeeting.tab.notes',
    Icon: NotesIcon,
  },
  {
    key: 'transcript',
    type: BlockType.AIMeetingTranscriptionBlock,
    labelKey: 'document.aiMeeting.tab.transcript',
    Icon: TranscriptIcon,
  },
] as const;

const hasNodeContent = (node?: Node) => {
  if (!node) return false;

  const text = CustomEditor.getBlockTextContent(node).trim();

  return text.length > 0;
};

/** The stored tab index may be a number or a numeric string. */
const parseTabIndex = (raw: unknown) => {
  const index = typeof raw === 'string' && raw.trim() ? Number(raw) : raw;

  return typeof index === 'number' && !Number.isNaN(index) ? index : 0;
};

export const AIMeetingBlock = memo(
  forwardRef<HTMLDivElement, EditorElementProps<AIMeetingNode>>(
    ({ node, children, className, ...attributes }, ref) => {
      const { t } = useTranslation();
      const editor = useSlateStatic() as YjsEditor;
      const slateReadOnly = useReadOnly();
      const isTemplate = useIsTemplateDocument(editor.sharedRoot?.doc);
      const meetingEnabled = useMeetingEnabled();
      const readOnly = slateReadOnly || editor.isElementReadOnly(node as unknown as Element);
      const data = node.data ?? {};
      const { workspaceId, viewId, mentionContext, variant, readSummary, jumpBlockId } = useEditorContext();
      const previewId = useEditorPreviewId();
      const sourceId = mentionContext?.row_id ?? viewId;
      const containerRef = useRef<HTMLDivElement | null>(null);
      const registerMeeting = useContext(PageMeetings);
      const chatRef = useRef<AIMeetingChatHandle>(null);
      const [chatOpen, setChatOpen] = useState(false);
      const contentRef = useRef<HTMLDivElement | null>(null);
      const setRefs = useCallback(
        (element: HTMLDivElement | null) => {
          containerRef.current = element;
          if (!ref) return;
          if (typeof ref === 'function') {
            ref(element);
          } else {
            ref.current = element;
          }
        },
        [ref]
      );

      // Match Desktop's LayoutBuilder at the block boundary. The tab row
      // loses space to padding, and resizing side peek need not resize the window.
      const [compact, setCompact] = useState(false);
      const startWithTabRef = useRef<(() => void) | null>(null);
      const [startSlot, setStartSlot] = useState<HTMLDivElement | null>(null);
      const [transcriptSlot, setTranscriptSlot] = useState<HTMLDivElement | null>(null);

      useLayoutEffect(() => {
        const block = containerRef.current;

        if (!block || typeof ResizeObserver === 'undefined') return;
        const measure = () => setCompact(block.offsetWidth <= 480);
        const observer = new ResizeObserver(measure);

        measure();
        observer.observe(block, { box: 'border-box' });
        return () => observer.disconnect();
      }, []);

      // --- Title ---
      const storedTitle = typeof data.title === 'string' ? data.title.trim() : '';
      const hasStoredTitle = storedTitle.length > 0;
      const defaultTitle = t('document.aiMeeting.titleDefault', { defaultValue: DEFAULT_TITLE });
      const displayTitle = storedTitle || defaultTitle;
      const [title, setTitle] = useState(displayTitle);

      useEffect(() => {
        setTitle(displayTitle);
      }, [displayTitle]);

      const commitTitle = useCallback(() => {
        const trimmed = title.trim();

        if (!trimmed) {
          setTitle(displayTitle);
          return;
        }

        if (!hasStoredTitle && trimmed === defaultTitle) {
          setTitle(defaultTitle);
          return;
        }

        if (!readOnly && editor && trimmed !== storedTitle) {
          CustomEditor.setBlockData(editor, node.blockId, { title: trimmed });
        }

        setTitle(trimmed);
      }, [defaultTitle, displayTitle, editor, hasStoredTitle, node.blockId, readOnly, storedTitle, title]);

      // --- Section nodes ---
      const sectionNodes = useMemo(() => {
        const childrenList = (node.children ?? []) as Array<Node & { type?: BlockType }>;
        const summaryNode = childrenList.find((child) => child.type === BlockType.AIMeetingSummaryBlock);
        const notesNode = childrenList.find((child) => child.type === BlockType.AIMeetingNotesBlock);
        const transcriptNode = childrenList.find((child) => child.type === BlockType.AIMeetingTranscriptionBlock);

        return { summaryNode, notesNode, transcriptNode };
      }, [node.children]);
      const hasSummary = useMemo(() => hasNodeContent(sectionNodes.summaryNode), [sectionNodes.summaryNode]);
      const hasTranscript = useMemo(() => hasNodeContent(sectionNodes.transcriptNode), [sectionNodes.transcriptNode]);
      const hasNotes = useMemo(() => hasNodeContent(sectionNodes.notesNode), [sectionNodes.notesNode]);
      const hasSource = hasTranscript || hasNotes;
      // Flutter shows Summary once its section has any child block; summary text always has one.
      const summaryHasBlocks = hasSummary || hasChildBlocks(sectionNodes.summaryNode);
      const needsSections = !sectionNodes.summaryNode || !sectionNodes.notesNode || !sectionNodes.transcriptNode;

      useEffect(() => {
        if (!readOnly && needsSections) {
          initializeMeetingSections(editor, node.blockId);
        }
      }, [editor, needsSections, node.blockId, readOnly]);

      // --- Speaker info ---
      const speakerInfoMap = useMemo(() => parseSpeakerInfoMap(data.speaker_info_map), [data.speaker_info_map]);
      const unknownSpeakerLabel = t('document.aiMeeting.speakerUnknown');
      const getFallbackSpeakerLabel = useCallback(
        (id: string) => t('document.aiMeeting.speakerFallback', { id }),
        [t]
      );
      const resolveSpeakerName = useCallback(
        (speakerId?: string) => {
          if (!speakerId) return unknownSpeakerLabel;

          const baseId = getBaseSpeakerId(speakerId);
          const info = speakerInfoMap?.[speakerId] ?? speakerInfoMap?.[baseId];
          const name = typeof info?.name === 'string' ? info?.name.trim() : '';

          if (name) return name;

          return getFallbackSpeakerLabel(baseId);
        },
        [getFallbackSpeakerLabel, speakerInfoMap, unknownSpeakerLabel]
      );

      // --- Regenerate hook ---
      const regenerate = useAIMeetingRegenerate({
        node,
        meetingEnabled,
      });

      const canTranscribe = regenerate.isAIEnabled && meetingEnabled;
      const [localCapture, setCapturing] = useState(false);
      const transcriptBlockId = (sectionNodes.transcriptNode as { blockId?: string } | undefined)?.blockId;
      const meeting = useMeetingRecording(
        editor,
        viewId,
        node.blockId,
        transcriptBlockId,
        data.web_recording_id,
        !readOnly && !isTemplate,
        hasTranscript,
        regenerate.handleTranscriptReady,
        canTranscribe
      );
      const capturing = localCapture || meeting.capturing;
      const recording = capturing || isLiveMeeting(data);
      const isEmptyMeeting = !data.transcript_id && !data.audio_file_path && !hasSummary && !hasSource;
      // Both imports and live capture add Transcript to Flutter's saved tab order.
      const transcriptTabIndex = getFlutterTabKeys({ summary: summaryHasBlocks, transcript: true }).indexOf('transcript');
      const importer = useAIMeetingImport({
        blockId: node.blockId,
        data,
        transcriptBlockId,
        transcriptTabIndex,
        hasTranscript,
        isEmptyMeeting,
        readOnly,
        enabled: canTranscribe && !capturing,
        onFinished: () => {
          void regenerate.handleTranscriptReady();
        },
      });
      const canStartRecording =
        importer.available && !importer.busy && !recording && !regenerate.isRegeneratingSummary &&
        !data.transcript_id && !data.audio_file_path && !hasTranscript && !hasSummary;
      const showWelcome =
        isEmptyMeeting && !recording && !data.show_notes_directly && !importer.busy && !regenerate.isRegeneratingSummary;

      // --- Tabs ---
      // `selected_tab_index` is a position in Flutter's tabs. As in Flutter, work running or pending
      // here counts toward the tab it fills: summary generation or its error keeps Summary, and an
      // import or transcript job keeps Transcript.
      const flutterSummaryTab = summaryHasBlocks || regenerate.isRegeneratingSummary || Boolean(regenerate.summaryError);
      const showTranscriptTab = recording || hasTranscript || importer.busy || Boolean(data.transcript_id);
      const flutterTranscriptTab = showTranscriptTab || hasSummary;
      const flutterTabs = useMemo(
        () => getFlutterTabKeys({ summary: flutterSummaryTab, transcript: flutterTranscriptTab }),
        [flutterSummaryTab, flutterTranscriptTab]
      );
      // Do not insert a blank Summary tab for prefilled calendar attendees.
      // Only offer sections we can render, including on partially synced pages.
      const availableTabs = useMemo(() => TAB_DEFS.filter(({ key }) => {
        if (key === 'summary') return Boolean(sectionNodes.summaryNode) && flutterSummaryTab;
        if (key === 'transcript') return Boolean(sectionNodes.transcriptNode) && showTranscriptTab;
        return Boolean(sectionNodes.notesNode);
      }), [sectionNodes, flutterSummaryTab, showTranscriptTab]);
      const showTabs = !showWelcome && availableTabs.length > 0;
      const storedIndex = parseTabIndex(data.selected_tab_index);
      // Like Flutter, an index outside its tabs selects the first tab.
      const storedTab = flutterTabs[storedIndex] ?? flutterTabs[0];
      const selectedTab =
        (!readOnly && availableTabs.find((tab) => tab.key === storedTab)) || availableTabs[0] || TAB_DEFS[1];
      // Track the active section by name when generation adds or removes a tab.
      const [localTab, selectTab] = useState<TabKey>(selectedTab.key);
      const dismissedLink = useRef<string>();
      const setLocalTab = useCallback((tab: TabKey) => {
        dismissedLink.current = jumpBlockId;
        selectTab(tab);
      }, [jumpBlockId]);

      // The editor scrolls to a linked paragraph after mount. Reveal it first, without
      // persisting a tab change in the meeting shared with other readers.
      const linkedTab = useMemo(() => {
        if (!jumpBlockId) return;
        for (const key of ['notes', 'summary', 'transcript'] as const) {
          const section = sectionNodes[`${key}Node` as const];

          if (!section) continue;
          for (const [element] of Node.elements(section)) {
            if (element.blockId === jumpBlockId) return key;
          }
        }
      }, [jumpBlockId, sectionNodes]);

      // Keep the link active through hydration, but don't replay it after a local choice.
      useEffect(() => {
        if (dismissedLink.current !== jumpBlockId) dismissedLink.current = undefined;
        selectTab(linkedTab && !dismissedLink.current ? linkedTab : selectedTab.key);
      }, [availableTabs.length, jumpBlockId, linkedTab, selectedTab.key]);

      const activeTab = availableTabs.find((tab) => tab.key === localTab) ?? selectedTab;
      const activeTabKey = activeTab.key;
      const showLiveTranscript = capturing && activeTabKey === 'transcript';

      const handleLocalTabSwitch = useCallback(
        (tabKey?: string) => {
          if (!tabKey) return;

          const tab = availableTabs.find((candidate) => candidate.key === tabKey);

          if (tab) setLocalTab(tab.key);
        },
        [availableTabs, setLocalTab]
      );

      // Listen for tab switch custom events (used by InlineReference in readonly mode)
      useEffect(() => {
        const handler = (event: Event) => {
          const element = containerRef.current;

          if (!element) return;

          const target = event.target as HTMLElement | null;

          if (!target) return;
          if (!(target === element || element.contains(target) || target.contains(element))) return;

          const detail = (event as CustomEvent<{ tabKey?: string }>).detail;

          handleLocalTabSwitch(detail?.tabKey);
        };

        document.addEventListener('ai-meeting-switch-tab', handler as EventListener);

        return () => {
          document.removeEventListener('ai-meeting-switch-tab', handler as EventListener);
        };
      }, [handleLocalTabSwitch]);

      const handleTabChange = useCallback(
        (index: number) => {
          const tabKey = availableTabs[index]?.key;

          if (!tabKey) return;
          setLocalTab(tabKey);
          const flutterIndex = flutterTabs.indexOf(tabKey);

          if (!readOnly && editor && flutterIndex >= 0 && flutterIndex !== storedIndex) {
            CustomEditor.setBlockData(editor, node.blockId, { selected_tab_index: flutterIndex });
          }
        },
        [availableTabs, editor, flutterTabs, node.blockId, readOnly, setLocalTab, storedIndex]
      );

      // --- Copy item ---
      const activeCopyItem = useMemo<CopyMeta>(() => {
        const nodeByTab: Record<TabKey, Node | undefined> = {
          summary: sectionNodes.summaryNode,
          notes: sectionNodes.notesNode,
          transcript: sectionNodes.transcriptNode,
        };
        const sectionNode = nodeByTab[activeTabKey];
        const meta = COPY_META[activeTabKey];

        return {
          tabKey: activeTabKey,
          node: sectionNode,
          labelKey: meta.labelKey,
          successKey: meta.successKey,
          dataBlockType: meta.dataBlockType,
          hasContent: Boolean(buildCopyText(sectionNode)),
        };
      }, [activeTabKey, sectionNodes.notesNode, sectionNodes.summaryNode, sectionNodes.transcriptNode]);

      // --- Clipboard hook ---
      const { handleCopy } = useAIMeetingClipboard({
        contentRef,
        activeCopyItem,
        resolveSpeakerName,
      });

      // Close regenerate menu when switching away from summary tab
      const { handleRegenerateMenuClose } = regenerate;

      useEffect(() => {
        if (activeTabKey !== 'summary') {
          handleRegenerateMenuClose();
        }
      }, [activeTabKey, handleRegenerateMenuClose]);

      const canAsk = canTranscribe && !previewId && !isTemplate && variant !== UIVariant.Publish && !readSummary &&
        !recording && !importer.busy && (hasSource || hasSummary);
      const chatKey = canAsk && workspaceId && sourceId && node.blockId
        ? `${workspaceId}:${sourceId}:${node.blockId}` : undefined;

      useEffect(() => setChatOpen(false), [chatKey]);

      // A transcript or an empty Summary tab can precede the saved summary.
      // Eva stays available on the page while the wrap-up skills wait for it.
      const summaryReady = !!chatKey && hasSummary && !regenerate.isRegeneratingSummary;

      useLayoutEffect(() => {
        if (!summaryReady || !registerMeeting || !containerRef.current) return;
        return registerMeeting({
          id: node.blockId,
          anchor: containerRef.current,
          run: (prompt, skill) => chatRef.current?.runSkill(prompt, skill),
        });
      }, [summaryReady, node.blockId, registerMeeting]);

      const showRecorder = WEB_LIVE_MEETINGS_ENABLED && !showWelcome && !isTemplate && !readOnly &&
        (meeting.capturing || (canTranscribe && (localCapture || canStartRecording)));
      const showStart = showRecorder && !!workspaceId && !!viewId && !capturing && canStartRecording;
      const startInToolbar = showStart && !compact && activeTabKey === 'notes' && !flutterSummaryTab;
      const canShareTab = showStart && transcriptBlockId && typeof navigator.mediaDevices?.getDisplayMedia === 'function';
      // Keep Web's notes-only generation in More, away from the primary
      // recording action. A calendar invite alone can already contain text.
      const notesOnly = activeTabKey === 'notes' && !hasTranscript && !hasSummary;
      const showSummaryRegenerate = activeTabKey === 'summary' && activeCopyItem.hasContent;
      const summaryControl = !recording && !readOnly && regenerate.isAIEnabled && !importer.busy && !regenerate.isRegeneratingSummary && (hasSource || hasSummary) ? (
        <RegenerateMenu
          action={hasSummary ? 'regenerate' : 'generate'}
          compact={compact && hasTranscript}
          disabledReason={meetingEnabled ? undefined : t('document.aiMeeting.notesUnavailable')}
          isRegenerating={regenerate.isRegeneratingSummary}
          menuOpen={regenerate.regenerateMenuOpen}
          onMenuOpenChange={regenerate.setRegenerateMenuOpen}
          onRegenerate={() => {
            void regenerate.handleRegenerateSummary();
          }}
          onOptionSelect={regenerate.handleSummaryOptionSelect}
          selectedTemplate={regenerate.selectedSummaryTemplate}
          selectedDetail={regenerate.selectedSummaryDetail}
          selectedLanguage={regenerate.selectedSummaryLanguage}
          templateSections={regenerate.templateSections}
          detailOptions={regenerate.detailOptions}
          languageOptions={SUMMARY_LANGUAGE_OPTIONS}
          getOptionLabel={regenerate.getRegenerateOptionLabel}
        />
      ) : null;

      return (
        <div
          {...attributes}
          ref={setRefs}
          data-ai-meeting-active={activeTabKey}
          aria-busy={importer.busy || regenerate.isRegeneratingSummary}
          className={cn(
            'ai-meeting-block my-2 flex flex-col overflow-hidden rounded-xl border border-border-primary bg-[var(--block-bg-color-20)]',
            Boolean(importer.error && data.transcript_id && !hasTranscript) && 'min-h-[300px]',
            className
          )}
        >
          <div className="ai-meeting-header px-4 py-3" data-compact={compact} contentEditable={false}>
            <div className="flex min-h-10 flex-wrap items-center gap-1.5">
              <TextareaAutosize
                minRows={1}
                className="ai-meeting-title resize-none overflow-hidden bg-transparent font-semibold leading-9 text-text-primary outline-none placeholder:text-text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick"
                placeholder={showWelcome || data.audio_file_path || data.transcript_id || data.youtube_caption_source ? t('document.aiMeeting.import.title') : defaultTitle}
                value={!hasStoredTitle && title === defaultTitle ? '' : title}
                onChange={(event) => setTitle(event.target.value)}
                onBlur={commitTitle}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitTitle();
                    event.currentTarget.blur();
                  }
                }}
                disabled={readOnly}
                aria-label={t('document.aiMeeting.titleDefault', { defaultValue: DEFAULT_TITLE })}
              />
              {canAsk && workspaceId && sourceId && node.blockId && (
                <AIMeetingChat
                  key={`chat:${chatKey}`}
                  ref={chatRef}
                  onOpenChange={setChatOpen}
                  renderStarters={(choose) => <ChatStarters content={node} choose={choose} />}
                  renderSkillActions={(skill, reply, requestId, authorize, question) => (
                    <MeetingSkillActions
                      key={requestId}
                      requestId={requestId}
                      question={question}
                      meetingTitle={displayTitle}
                      meetingContext={mentionContext}
                      workspaceId={workspaceId}
                      sourceId={sourceId}
                      skill={skill}
                      reply={reply}
                      editor={editor}
                      meetingBlockId={node.blockId}
                      readOnly={readOnly || regenerate.isRegeneratingSummary}
                      authorize={authorize}
                      reveal={setLocalTab}
                    />
                  )}
                  workspaceId={workspaceId}
                  sourceId={sourceId}
                  meetingBlockId={node.blockId}
                  title={displayTitle}
                  contentRef={contentRef}
                  showTab={setLocalTab}
                />
              )}
              {importer.busy && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-8 font-medium focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick"
                  onClick={() => {
                    void importer.cancel();
                  }}
                >
                  {t('button.cancel')}
                </Button>
              )}
              {!readOnly && regenerate.isRegeneratingSummary && (
                <Button
                  type="button"
                  size="lg"
                  className="h-10 rounded-full focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill"
                  onClick={regenerate.handleCancelSummary}
                >
                  <CircularProgress size={16} thickness={5.5} sx={{ color: 'currentColor' }} aria-hidden="true" />
                  {t('button.cancel')}
                </Button>
              )}
              {!hasSummary && hasTranscript && summaryControl}
              {showRecorder && workspaceId && viewId && (
                <AIMeetingRecording
                  key={`${workspaceId}:${viewId}:${node.blockId}`}
                  workspaceId={workspaceId}
                  viewId={viewId}
                  blockId={node.blockId}
                  transcriptBlockId={transcriptBlockId}
                  transcriptTabIndex={transcriptTabIndex}
                  startSlot={startInToolbar ? startSlot : null}
                  transcriptSlot={transcriptSlot}
                  hasTranscript={hasTranscript}
                  startWithTabRef={startWithTabRef}
                  pendingDuration={data.pending_billing_duration}
                  language={importer.language}
                  speakerLabels={importer.speakerLabels}
                  onActiveChange={setCapturing}
                  onFinished={() => {
                    void regenerate.handleTranscriptReady();
                  }}
                />
              )}
            </div>
            {isLiveMeeting(data) && !capturing && !meeting.recovering && (
              <p className="mt-2 text-sm text-text-secondary" role="status">{t('document.aiMeeting.recordingElsewhere')}</p>
            )}
          </div>

          <div className="flex-1 rounded-2xl bg-bg-body">
            {showTabs && (
              <div className="ai-meeting-tabs p-4" data-compact={compact} contentEditable={false}>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="ai-meeting-tab-picker relative h-8 items-center gap-1 rounded-200 bg-fill-content-visible px-2 text-sm font-medium text-text-primary focus-within:ring-2 focus-within:ring-inset focus-within:ring-border-theme-thick">
                    <activeTab.Icon className="h-5 w-5" aria-hidden="true" />
                    {t(activeTab.labelKey)}
                    <TriangleDownIcon className="h-4 w-3" aria-hidden="true" />
                    <select
                      aria-label={t('document.aiMeeting.tab.choose')}
                      className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      value={activeTabKey}
                      onChange={(event) => handleTabChange(event.target.selectedIndex)}
                      onKeyDown={(event) => {
                        // macOS Chromium leaves a closed native picker unchanged on Home and End.
                        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                        if (event.key !== 'Home' && event.key !== 'End') return;
                        event.preventDefault();
                        event.stopPropagation();
                        handleTabChange(event.key === 'Home' ? 0 : availableTabs.length - 1);
                      }}
                    >
                      {availableTabs.map((tab) => (
                        <option key={tab.key} value={tab.key}>{t(tab.labelKey)}</option>
                      ))}
                    </select>
                  </label>
                  <div className="ai-meeting-tab-list flex-wrap items-center gap-1">
                    {availableTabs.map((tab, index) => {
                      const isActive = tab.key === activeTabKey;
                      const Icon = tab.Icon;

                      return (
                        <Button
                          variant="ghost"
                          aria-pressed={isActive}
                          key={tab.key}
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => handleTabChange(index)}
                          className={cn(
                            'gap-1.5 rounded-200 font-medium transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick',
                            isActive
                              ? 'bg-fill-content-visible hover:bg-fill-content-visible'
                              : 'text-text-secondary'
                          )}
                        >
                          <Icon className="h-5 w-5 text-current" aria-hidden="true" />
                          <span>{t(tab.labelKey)}</span>
                        </Button>
                      );
                    })}
                  </div>
                  <div className="ml-auto flex items-center gap-2">
                    {activeTabKey === 'transcript' && !readOnly && (
                      <AIMeetingTranscriptLanguage
                        value={importer.language}
                        disabled={
                          importer.busy ||
                          recording ||
                          !importer.available ||
                          data.transcription_type === 'audioFile' ||
                          data.transcription_type === 'urlSource'
                        }
                        onChange={importer.setLanguage}
                      />
                    )}
                    {showSummaryRegenerate && summaryControl}
                    <AIMeetingMoreMenu
                      key={activeTabKey}
                      activeCopyItem={activeCopyItem}
                      onCopy={handleCopy}
                      besideStart={startInToolbar}
                      onShareTab={canShareTab ? () => startWithTabRef.current?.() : undefined}
                      notesSummary={notesOnly ? summaryControl : null}
                    />
                  </div>
                  {startInToolbar && <div className="contents" ref={setStartSlot} />}
                </div>
              </div>
            )}

            {workspaceId && !recording && !data.youtube_caption_source && (showWelcome || activeTabKey === 'transcript') && (
              <AIMeetingLanguageBanner key={workspaceId} workspaceId={workspaceId} />
            )}
            {showWelcome && !readOnly && !regenerate.isAIEnabled && (
              <AIMeetingErrorBanner message={t('document.aiMeeting.import.aiDisabled')} />
            )}
            {!importer.errorDismissed && (importer.error || importer.quotaExceeded) && importer.errorCode !== 'fileTooLarge' && (
              <AIMeetingErrorBanner
                message={importer.message}
                onRetry={
                  importer.canRetry && !readOnly && meetingEnabled
                    ? () => {
                        void importer.retry();
                      }
                    : undefined
                }
                onDismiss={data.transcript_id ? undefined : importer.dismissError}
              />
            )}
            {regenerate.summaryError && (
              <AIMeetingSummaryErrorBanner
                message={regenerate.summaryError}
                errorCode={regenerate.summaryErrorCode}
                workspaceId={workspaceId}
                readOnly={readOnly || !meetingEnabled}
                onRetry={() => { void regenerate.handleRegenerateSummary(); }}
                onDismiss={regenerate.dismissSummaryError}
                dismissLabel={t('document.aiMeeting.regenerate.dismissError', { defaultValue: 'Dismiss summary error' })}
              />
            )}
            <AIMeetingImportActions
              onNewMeeting={WEB_LIVE_MEETINGS_ENABLED && !isTemplate && !readOnly && canTranscribe && canStartRecording && workspaceId && viewId
                ? () => CustomEditor.setBlockData(editor, node.blockId, { show_notes_directly: true })
                : undefined}
              state={importer}
              showWelcome={showWelcome}
              disabledReason={readOnly || meetingEnabled ? undefined : t('document.aiMeeting.transcriptionUnavailable')}
            />
            {importer.busy ? (
              <AIMeetingImportProgress stage={importer.stage} progress={importer.progress} />
            ) : regenerate.isRegeneratingSummary && activeTabKey === 'summary' ? (
              <AIMeetingImportProgress stage={regenerate.isPreprocessingSpeakers ? 'analyzing' : 'summarizing'} />
            ) : null}
            <div
              ref={contentRef}
              className={cn(
                'ai-meeting-content px-4 pb-4',
                (activeTabKey === 'notes' || showLiveTranscript) && 'min-h-[200px]',
                activeTabKey === 'notes' && 'pl-11',
                (showWelcome || importer.busy) && 'hidden'
              )}
            >
              <MeetingSpeakerProvider
                blockId={node.blockId}
                readOnly={readOnly}
                speakerInfoMap={speakerInfoMap}
                transcript={sectionNodes.transcriptNode}
              >
                {children}
              </MeetingSpeakerProvider>
              {/* Keep live words outside the editable, copyable transcript until the turn is final. */}
              {showLiveTranscript && <div ref={setTranscriptSlot} contentEditable={false} />}
            </div>
            {!registerMeeting && summaryReady && workspaceId && (
              <div hidden={chatOpen} contentEditable={false}>
                <MeetingSkills
                  key={`skills:${chatKey}`}
                  workspaceId={workspaceId}
                  onAsk={() => chatRef.current?.open()}
                  onRun={(prompt, skill) => chatRef.current?.runSkill(prompt, skill)}
                />
              </div>
            )}
          </div>
          {importer.showPromotion && <AIMeetingUpgradeBanner onDismiss={importer.dismissPromotion} />}
        </div>
      );
    }
  )
);

AIMeetingBlock.displayName = 'AIMeetingBlock';
