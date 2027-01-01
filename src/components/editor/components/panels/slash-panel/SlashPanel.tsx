import { autoUpdate } from '@floating-ui/react';
import { Button } from '@mui/material';
import { PopoverOrigin } from '@mui/material/Popover/Popover';
import isEqual from 'lodash-es/isEqual';
import { type FC, type ReactNode, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Editor, Element, RangeRef, Transforms } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { creationFailureReason } from '@/application/atomic-creation/refusal';
import { isDatabaseBlockType } from '@/application/database-block';
import { createLinkedDefaultDatabaseView } from '@/application/database-yjs/creation/create-linked-default-view';
import { FOLDER_LAYOUTS } from '@/application/database-yjs/creation/row-template-graph-data';
import { createLinkedDatabaseViewForLayout } from '@/application/database-yjs/linked-view-creation';
import { getWorkspaceDatabaseCatalog } from '@/application/services/domains/view';
import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { isEmbedBlockTypes } from '@/application/slate-yjs/command/const';
import {
  findSlateEntryByBlockId,
  getBlockEntry,
  isInsideSimpleTableCell as isBlockInsideSimpleTableCell,
} from '@/application/slate-yjs/utils/editor';
import { getBlockIndex, getParent } from '@/application/slate-yjs/utils/yjs';
import {
  AlignType,
  AIMeetingBlockData,
  AudioBlockData,
  AudioUrlType,
  BlockData,
  BlockType,
  CodeBlockData,
  GalleryBlockData,
  GalleryLayout,
  GoogleDriveBlockData,
  HeadingBlockData,
  ImageBlockData,
  LinkPreviewBlockData,
  LinkPreviewType,
  ToggleListBlockData,
  VideoBlockData,
  View,
  ViewLayout,
  DatabaseViewLayout,
  YjsEditorKey,
} from '@/application/types';
import { applyYDoc } from '@/application/ydoc/apply';
// import { ReactComponent as AIWriterIcon } from '@/assets/slash_menu_icon_ai_writer.svg';
import { ReactComponent as EmojiIcon } from '@/assets/icons/add_emoji.svg';
import { ReactComponent as AddPageIcon } from '@/assets/icons/add_to_page.svg';
import { ReactComponent as AskAIIcon } from '@/assets/icons/ai.svg';
import { ReactComponent as TranscriptIcon } from '@/assets/icons/ai_meeting_transcript_tab.svg';
import { ReactComponent as MeetingNotesIcon } from '@/assets/icons/ai_notes.svg';
import { ReactComponent as AudioIcon } from '@/assets/icons/audio.svg';
import { ReactComponent as BoardIcon } from '@/assets/icons/board.svg';
import { ReactComponent as BookmarkIcon } from '@/assets/icons/bookmark/bookmark.svg';
import { ReactComponent as BreadcrumbIcon } from '@/assets/icons/breadcrumbs.svg';
import { ReactComponent as BulletedListIcon } from '@/assets/icons/bulleted_list.svg';
import { ReactComponent as CalendarIcon } from '@/assets/icons/calendar.svg';
import { ReactComponent as CalloutIcon } from '@/assets/icons/callout.svg';
import { ReactComponent as ChartIcon } from '@/assets/icons/chart.svg';
import { ReactComponent as ContinueWritingIcon } from '@/assets/icons/continue_writing.svg';
import { ReactComponent as DashboardIcon } from '@/assets/icons/dashboard.svg';
import { ReactComponent as DateIcon } from '@/assets/icons/date.svg';
import { ReactComponent as DividerIcon } from '@/assets/icons/divider.svg';
import { ReactComponent as OutlineIcon } from '@/assets/icons/doc.svg';
import { ReactComponent as FeedIcon } from '@/assets/icons/feed.svg';
import { ReactComponent as FileIcon } from '@/assets/icons/file.svg';
import { ReactComponent as FormulaIcon } from '@/assets/icons/formula.svg';
import { ReactComponent as GalleryIcon } from '@/assets/icons/gallery.svg';
import { ReactComponent as GridIcon } from '@/assets/icons/grid.svg';
import { ReactComponent as Heading1Icon } from '@/assets/icons/h1.svg';
import { ReactComponent as Heading2Icon } from '@/assets/icons/h2.svg';
import { ReactComponent as Heading3Icon } from '@/assets/icons/h3.svg';
import { ReactComponent as ImageIcon } from '@/assets/icons/image.svg';
import { ReactComponent as CodeIcon } from '@/assets/icons/inline_code.svg';
import { ReactComponent as ListIcon } from '@/assets/icons/list.svg';
import { ReactComponent as NumberedListIcon } from '@/assets/icons/numbered_list.svg';
import { ReactComponent as DocumentIcon } from '@/assets/icons/page.svg';
import { ReactComponent as PDFIcon } from '@/assets/icons/pdf.svg';
import { ReactComponent as QuoteIcon } from '@/assets/icons/quote.svg';
import { ReactComponent as RefDocumentIcon } from '@/assets/icons/ref_page.svg';
import { ReactComponent as SimpleTableIcon } from '@/assets/icons/table.svg';
import { ReactComponent as TextIcon } from '@/assets/icons/text.svg';
import { ReactComponent as TimelineIcon } from '@/assets/icons/timeline.svg';
import { ReactComponent as TodoListIcon } from '@/assets/icons/todo.svg';
import { ReactComponent as ToggleHeading1Icon } from '@/assets/icons/toggle_h1.svg';
import { ReactComponent as ToggleHeading2Icon } from '@/assets/icons/toggle_h2.svg';
import { ReactComponent as ToggleHeading3Icon } from '@/assets/icons/toggle_h3.svg';
import { ReactComponent as ChevronRight, ReactComponent as ToggleListIcon } from '@/assets/icons/toggle_list.svg';
import { ReactComponent as VideoIcon } from '@/assets/icons/video-block/video.svg';
import { ReactComponent as GoogleIcon } from '@/assets/login/google.svg';
import { DatabaseViewCreationHint, DatabaseViewProBadge } from '@/components/_shared/DatabaseViewCreationItem';
import { notify } from '@/components/_shared/notify';
import { calculateOptimalOrigins, Popover } from '@/components/_shared/popover';
import PageIcon from '@/components/_shared/view-icon/PageIcon';
import { useAIEnabled } from '@/components/app/app.hooks';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import { isWidgetViewInOutline } from '@/components/app/hooks/resolveSidebarSelectedViewId';
import { useDashboardCreationGate } from '@/components/app/hooks/useDashboardCreationGate';
import { useDatabaseViewCreation } from '@/components/app/hooks/useDatabaseViewCreation';
import { useMeetingEnabled } from '@/components/app/hooks/useMeetingEnabled';
import { useAIWriter } from '@/components/chat';
import { SearchInput } from '@/components/chat/components/ui/search-input';
import { TemplateParentContext } from '@/components/database/components/template/TemplateParentContext';
import { usePopoverContext } from '@/components/editor/components/block-popover/BlockPopoverContext';
import { initializeMeetingSections } from '@/components/editor/components/blocks/ai-meeting/ai-meeting.import';
import { DEFAULT_CALLOUT_DATA } from '@/components/editor/components/blocks/callout/callout.utils';
import { DEFAULT_MERMAID_CODE } from '@/components/editor/components/blocks/code/constants';
import {
  createDatabaseNodeData,
  createLoadingDatabaseNodeData,
} from '@/components/editor/components/blocks/database/utils/databaseBlockUtils';
import FormulaPopover from '@/components/editor/components/leaf/formula/FormulaPopover';
import { usePanelContext } from '@/components/editor/components/panels/Panels.hooks';
import { PanelType } from '@/components/editor/components/panels/PanelsContext';
import { getRangeRect } from '@/components/editor/components/toolbar/selection-toolbar/utils';
import { useEditorContext } from '@/components/editor/EditorContext';
import { createSubpage } from '@/components/editor/subpage/create-subpage';
import { captureBlockCreationTarget, captureExistingDatabaseBlock } from '@/components/editor/utils/block-creation-target';
import { insertDatabaseBlockWithLoading } from '@/components/editor/utils/loading-database-block';
import { insertInlineEquation } from '@/components/editor/utils/math-equation';
import { notifyViewCreationError } from '@/components/error/notify-view-creation-error';
import { useAnchoredViewPrompt } from '@/components/feature-prompts/anchored-view-prompt';
import { Button as OutlineButton } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Log } from '@/utils/log';
import { isLimitedDatabaseViewLayout } from '@/utils/subscription';
import { getCharacters } from '@/utils/word';

import { getDatabaseBlockTypeForLayout } from './database-layout';
import {
  filterLinkedDatabaseTree,
  findLinkedDatabaseSelection,
  getLinkedDatabaseOptions,
  getLinkedDatabaseSelectableIds,
  LinkedDatabaseOption,
} from './linked-database-options';
import {
  filterSlashMenuOptions,
  groupSlashMenuOptions,
  SlashMenuGroupKey,
  SlashMenuOptionBase,
} from './slash-menu-options';

interface SlashMenuOption extends SlashMenuOptionBase {
  creationLayout?: ViewLayout;
  icon: ReactNode;
  onClick?: () => void;
  /** Keeps the option visible but not selectable, with this reason as its tooltip. */
  disabledReason?: string;
}

const AI_MEETING_BLOCK_TYPES = new Set<BlockType>([
  BlockType.AIMeetingBlock,
  BlockType.AIMeetingSummaryBlock,
  BlockType.AIMeetingNotesBlock,
  BlockType.AIMeetingTranscriptionBlock,
  BlockType.AIMeetingSpeakerBlock,
]);

const DatabaseTreeItem: FC<{
  view: View;
  allowedIds: Set<string>;
  onSelect: (view: View) => void;
  fallbackTitle: string;
  isSearching?: boolean;
  /** Show the children (a database's dashboards) without a click. */
  defaultExpanded?: boolean;
}> = ({ view, allowedIds, onSelect, fallbackTitle, isSearching, defaultExpanded = false }) => {
  const [expanded, setExpanded] = useState(defaultExpanded || view.extra?.is_space || false);
  // Auto-expand all nodes when searching so filtered results are visible
  const effectiveExpanded = isSearching ? true : expanded;
  const isDatabase = allowedIds.has(view.view_id);
  const hasChildren = view.children?.length > 0;
  const name = view.name || fallbackTitle;

  return (
    <div className={'flex flex-col'}>
      <div
        data-testid={'linked-database-option'}
        data-view-id={view.view_id}
        onClick={() => {
          if (!hasChildren) {
            if (isDatabase) onSelect(view);
            return;
          }

          if (isDatabase) {
            onSelect(view);
          }

          if (!isSearching) {
            setExpanded((prev) => !prev);
          }
        }}
        className={
          'flex h-[28px] w-full cursor-pointer select-none items-center justify-between gap-2 rounded-[8px] px-1.5 text-sm hover:bg-muted'
        }
      >
        <div className={'flex w-full items-center gap-2 overflow-hidden'}>
          {hasChildren ? (
            <OutlineButton
              variant={'ghost'}
              className={'!h-4 !min-h-4 !w-4 !min-w-4 !p-0 hover:bg-muted-foreground/10'}
              onClick={(e) => {
                e.stopPropagation();
                if (!isSearching) {
                  setExpanded((prev) => !prev);
                }
              }}
            >
              <ChevronRight
                className={`transform transition-transform ${effectiveExpanded ? 'rotate-90' : 'rotate-0'}`}
              />
            </OutlineButton>
          ) : (
            <div style={{ width: 16, height: 16 }} />
          )}
          <PageIcon view={view} className={'flex h-5 w-5 min-w-5 items-center justify-center'} />
          <span className={'flex-1 truncate'}>{name}</span>
        </div>
        {isDatabase && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              onSelect(view);
            }}
          >
            <OutlineButton variant={'ghost'} className={'!h-5 !w-5 rounded-md !p-0 hover:bg-muted-foreground/10'}>
              <AddPageIcon className={'h-5 w-5'} />
            </OutlineButton>
          </div>
        )}
      </div>
      {hasChildren && effectiveExpanded && (
        <div className={'flex flex-col gap-1 pl-4'}>
          {view.children?.map((child) => (
            <DatabaseTreeItem
              key={child.view_id}
              view={child}
              allowedIds={allowedIds}
              onSelect={onSelect}
              fallbackTitle={fallbackTitle}
              isSearching={isSearching}
            />
          ))}
        </div>
      )}
    </div>
  );
};

function slashMenuPlacement(position: { top: number; left: number }) {
  const margin = 16;
  const lineOffset = 30;
  const menuHeight = 400;
  const above = position.top - margin;
  const below = window.innerHeight - position.top - lineOffset - margin;
  const openAbove = below < menuHeight && above > below;
  const { transformOrigin } = calculateOptimalOrigins(position, 320, menuHeight, undefined, margin);

  // MUI shifts an oversized popover back over the caret. Limit the scroll area to one side of the line.
  return {
    position,
    transformOrigin: { ...transformOrigin, vertical: openAbove ? 'bottom' : -lineOffset } as PopoverOrigin,
    maxHeight: Math.min(menuHeight, openAbove ? above : below),
  };
}

export function SlashPanel({
  setEmojiPosition,
}: {
  setEmojiPosition: (position: { top: number; left: number }) => void;
}) {
  const { isPanelOpen, activeTrigger, panelPosition: origin, closePanel, searchText, removeContent, openPanel } = usePanelContext();
  const {
    addPage,
    openPageModal,
    workspaceId,
    viewId: documentId,
    loadViewMeta,
    loadView,
    bindViewSync,
    scheduleDeferredCleanup,
    getMoreAIContext,
    createDatabaseView,
    deletePage,
    updatePage,
  } = useEditorContext();
  const editorContext = useEditorContext();
  const parentTemplate = useContext(TemplateParentContext);
  const templateDraft = parentTemplate?.documentId === documentId ? parentTemplate.draft : undefined;
  const outline = useContext(AppOutlineContext);
  const confirmViewCreation = useAnchoredViewPrompt();
  const creationOwnerRef = useRef({ documentId, workspaceId, outline });

  creationOwnerRef.current = { documentId, workspaceId, outline };
  const [viewName, setViewName] = useState('');
  const [linkedPicker, setLinkedPicker] = useState<{
    position: { top: number; left: number };
    layout: ViewLayout;
  } | null>(null);
  const [linkedTransformOrigin, setLinkedTransformOrigin] = useState<PopoverOrigin | undefined>(undefined);
  const [databaseSearch, setDatabaseSearch] = useState('');
  const [databaseOptions, setDatabaseOptions] = useState<LinkedDatabaseOption[]>([]);
  const databaseOutline = useMemo(() => databaseOptions.map((option) => option.view), [databaseOptions]);
  const [databaseLoading, setDatabaseLoading] = useState(false);
  const [databaseError, setDatabaseError] = useState<string | null>(null);

  const editor = useSlateStatic() as YjsEditor;

  const { t } = useTranslation();
  const [menu, setMenu] = useState<HTMLDivElement | null>(null);
  const [placement, setPlacement] = useState<ReturnType<typeof slashMenuPlacement>>();
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const selectedOptionRef = useRef<string | null>(null);
  const { openPopover } = usePopoverContext();
  const [inlineEquation, setInlineEquation] = useState<{ range: RangeRef; position: { top: number; left: number } }>();
  const closeInlineEquation = useCallback(() => {
    const range = inlineEquation?.range.unref();

    // Remove the popover's focus trap before returning focus to Slate.
    flushSync(() => setInlineEquation(undefined));
    if (range) { editor.select(range); ReactEditor.focus(editor); }
  }, [editor, inlineEquation]);

  useEffect(() => () => { inlineEquation?.range.unref(); }, [inlineEquation]);


  const open = useMemo(() => {
    return isPanelOpen(PanelType.Slash);
  }, [isPanelOpen]);

  useLayoutEffect(() => {
    if (!open) return;
    if (!menu || !origin) {
      setPlacement(origin ? slashMenuPlacement(origin) : undefined);
      return;
    }

    // A banner can move the entire line without changing the Slate selection.
    // Follow the block's displacement so typing more text never moves the menu sideways.
    const root = ReactEditor.toDOMNode(editor, editor);
    const block = root.ownerDocument.getSelection()?.anchorNode?.parentElement?.closest('[data-block-type]');
    const reference = block && root.contains(block) ? block : root;
    const initial = reference.getBoundingClientRect();
    // In an empty row, typing the slash removes the template prompt before the menu mounts.
    // Measure the updated line once. The block's movement still tracks scrolling and banners.
    const lineTop = activeTrigger === '/' && reference !== root ? getRangeRect()?.top ?? origin.top : origin.top;

    return autoUpdate(reference, menu, () => {
      const rect = reference.getBoundingClientRect();
      const top = lineTop + (rect.top - initial.top);
      const left = origin.left + (rect.left - initial.left);

      const next = slashMenuPlacement({ top, left });

      setPlacement((prev) => (isEqual(prev, next) ? prev : next));
    });
  }, [activeTrigger, editor, menu, open, origin]);

  const { available: canCreateDashboard } = useDashboardCreationGate();
  const checkCreationRef = useRef<ReturnType<typeof useDatabaseViewCreation>['checkCreation']>(() => false);
  // The picker stays open while a linked view is created: one pick at a time. A linked
  // dashboard closes it at once, for a loading block in the document.
  const linkingRef = useRef(false);

  const getIsInsideAIMeeting = useCallback(() => {
    const { selection } = editor;

    if (!selection) return false;

    try {
      const inAIMeeting = Editor.above(editor, {
        at: selection,
        match: (n) => !Editor.isEditor(n) && Element.isElement(n) && AI_MEETING_BLOCK_TYPES.has(n.type as BlockType),
      });

      return Boolean(inAIMeeting);
    } catch {
      return false;
    }
  }, [editor]);

  const getIsInsideSimpleTableCell = useCallback(() => {
    try {
      const block = getBlockEntry(editor);
      const blockId = block?.[0].blockId;

      if (blockId && isBlockInsideSimpleTableCell(editor, blockId)) return true;
    } catch {
      // Fall back to the ancestor lookup below; selections can briefly point at stale paths while the panel opens.
    }

    try {
      const inSimpleTableCell = Editor.above(editor, {
        match: (n) => !Editor.isEditor(n) && Element.isElement(n) && n.type === BlockType.SimpleTableCellBlock,
      });

      return Boolean(inSimpleTableCell);
    } catch {
      return false;
    }
  }, [editor]);

  useEffect(() => {
    if (documentId && open) {
      void loadViewMeta?.(documentId).then((view) => {
        if (view) {
          setViewName(view.name);
        }
      });
    }
  }, [documentId, loadViewMeta, open]);

  const getBeforeContent = useCallback(() => {
    const { selection } = editor;

    if (!selection) return '';

    const start = {
      path: [0],
      offset: 0,
    };

    const end = editor.end(selection);

    const moreContext = getMoreAIContext?.();

    return (
      viewName +
      '\n' +
      (moreContext ? `More context: ${moreContext} \n` : '') +
      CustomEditor.getSelectionContent(editor, {
        anchor: start,
        focus: end,
      })
    );
  }, [editor, viewName, getMoreAIContext]);

  const chars = useMemo(() => {
    if (!open) return 0;

    return getCharacters(getBeforeContent());
  }, [open, getBeforeContent]);

  const handleSelectOption = useCallback(
    (option: string) => {
      setSelectedOption(option);
      removeContent();
      closePanel();
      editor.flushLocalChanges();
    },
    [closePanel, removeContent, editor]
  );

  const executeOption = useCallback(
    async (option: SlashMenuOption, anchor?: HTMLElement) => {
      // Decide before removing slash text or flushing changes, including keyboard selection.
      if (option.disabledReason || !checkCreationRef.current(option.creationLayout, closePanel)) return;
      if (option.group === SlashMenuGroupKey.Database) {
        const decision = confirmViewCreation(anchor);

        if (typeof decision === 'boolean') {
          if (!decision) return;
        } else {
          // The dialog takes focus. Keep the slash insertion point through remote edits.
          const selection = editor.selection && Editor.rangeRef(editor, editor.selection);
          const root = editor.sharedRoot;
          const allowed = await decision;
          const range = selection?.unref();

          if (!allowed || !range || root !== editor.sharedRoot || editor.readOnly || !YjsEditor.connected(editor)) return;
          if (!checkCreationRef.current(option.creationLayout, closePanel)) return;
          Transforms.select(editor, range);
        }
      }

      handleSelectOption(option.key);
      option.onClick?.();
    },
    [closePanel, confirmViewCreation, editor, handleSelectOption]
  );

  const turnInto = useCallback(
    (type: BlockType, data: BlockData, targetBlockId?: string) => {
      const block = targetBlockId ? findSlateEntryByBlockId(editor, targetBlockId) : getBlockEntry(editor);

      if (!block) return;

      const blockId = block[0].blockId as string;
      const isEmpty = !CustomEditor.getBlockTextContent(block[0], 2);
      let newBlockId: string | undefined;

      if (isEmpty) {
        newBlockId = CustomEditor.turnToBlock(editor, blockId, type, data);
      } else {
        newBlockId = CustomEditor.addBelowBlock(editor, blockId, type, data);
      }

      if (newBlockId && type === BlockType.AIMeetingBlock) {
        initializeMeetingSections(editor, newBlockId);
        Transforms.deselect(editor);
        return;
      }

      if (newBlockId && isEmbedBlockTypes(type)) {
        // Skip selection for database blocks as they open in a modal
        // and don't need cursor positioning. Explicitly deselect to prevent Slate from scrolling.
        if (isDatabaseBlockType(type)) {
          Transforms.deselect(editor);
        } else {
          const entry = findSlateEntryByBlockId(editor, newBlockId);

          if (!entry) return;

          const [, path] = entry;

          editor.select(editor.start(path));
        }
      }

      if (
        newBlockId &&
        [
          BlockType.FileBlock,
          BlockType.AudioBlock,
          BlockType.ImageBlock,
          BlockType.LinkPreview,
          BlockType.GalleryBlock,
          BlockType.GoogleDriveBlock,
          BlockType.EquationBlock,
          BlockType.VideoBlock,
          BlockType.PDFBlock,
        ].includes(type)
      ) {
        openPopover(newBlockId, type);
      }

      return newBlockId;
    },
    [editor, openPopover]
  );

  const createInlineDatabase = useCallback(
    async (layout: ViewLayout) => {
      if (!documentId || !addPage) return;

      const blockType = getDatabaseBlockTypeForLayout(layout);

      if (!blockType) return;

      let scrollContainer: HTMLElement | null = null;

      try {
        const domNode = ReactEditor.toDOMNode(editor, editor);

        scrollContainer = domNode.closest('.appflowy-scroll-container');
      } catch {
        // The editor can briefly be detached while the slash menu closes.
      }

      if (!scrollContainer) {
        scrollContainer = document.querySelector('.appflowy-scroll-container');
      }

      const savedScrollTop = scrollContainer?.scrollTop;

      try {
        const name = t('document.plugins.database.newDatabase');
        const blockId = layout === ViewLayout.Dashboard ? getBlockEntry(editor)?.[0].blockId : undefined;

        if (layout === ViewLayout.Dashboard && !blockId) return;
        const target = blockId ? captureBlockCreationTarget(editor, blockId) : undefined;
        const response = await addPage(documentId, { layout, name });

        if (creationOwnerRef.current.documentId !== documentId || creationOwnerRef.current.workspaceId !== workspaceId) return;
        Log.debug('[SlashPanel] {} created inline database', {
          documentId,
          databaseViewId: response.view_id,
          layout,
        });

        const data = createDatabaseNodeData({
          parentId: documentId,
          viewIds: response.view_ids ?? [response.view_id],
          databaseId: response.database_id,
        });

        if (target) target.replace((id) => turnInto(blockType, data, id));
        else turnInto(blockType, data);

        openPageModal?.(response.view_id);

        if (savedScrollTop !== undefined) {
          const restoreScroll = () => {
            let currentContainer: HTMLElement | null = null;

            if (scrollContainer?.isConnected) {
              currentContainer = scrollContainer;
            } else {
              try {
                const domNode = ReactEditor.toDOMNode(editor, editor);

                currentContainer = domNode.closest('.appflowy-scroll-container');
              } catch {
                currentContainer = document.querySelector('.appflowy-scroll-container');
              }
            }

            if (!currentContainer) return;
            if (Math.abs(currentContainer.scrollTop - savedScrollTop) <= 5) return;

            currentContainer.scrollTop = savedScrollTop;
          };

          requestAnimationFrame(restoreScroll);
          setTimeout(restoreScroll, 50);
          setTimeout(restoreScroll, 250);
          setTimeout(restoreScroll, 600);
          setTimeout(restoreScroll, 1200);
          setTimeout(restoreScroll, 1800);
        }
      } catch (e) {
        notify.error((e as Error).message);
      }
    },
    [
      addPage,
      documentId,
      workspaceId,
      editor,
      openPageModal,
      t,
      turnInto,
    ]
  );

  const allowedDatabaseIds = useMemo(() => getLinkedDatabaseSelectableIds(databaseOptions), [databaseOptions]);

  const filteredDatabaseTree = useMemo(() => {
    if (!databaseOutline.length) return [];
    return filterLinkedDatabaseTree(databaseOutline, allowedDatabaseIds, databaseSearch);
  }, [databaseOutline, allowedDatabaseIds, databaseSearch]);

  const { askAIAnything, continueWriting } = useAIWriter();
  const aiEnabled = useAIEnabled();
  const meetingEnabled = useMeetingEnabled();

  const loadDatabasesForPicker = useCallback(async (layout: ViewLayout) => {
    if (!workspaceId) return false;
    setDatabaseLoading(true);
    setDatabaseError(null);

    try {
      const databases = await getWorkspaceDatabaseCatalog(workspaceId);
      const pages = creationOwnerRef.current.outline?.outline;
      const options = getLinkedDatabaseOptions(databases, layout, (viewId) => isWidgetViewInOutline(pages, viewId));

      Log.debug('[SlashPanel] loadDatabasesForPicker:', {
        databaseViews: options.length,
        databaseViewNames: options.map(({ view }) => view.name),
      });

      setDatabaseOptions(options);
      return options.length > 0;
    } catch (e) {
      const error = e as Error;

      notify.error(error.message);
      setDatabaseError(error.message);
      setDatabaseOptions([]);
      return false;
    } finally {
      setDatabaseLoading(false);
    }
  }, [workspaceId]);

  const handleOpenLinkedDatabasePicker = useCallback(
    async (layout: ViewLayout) => {
      if (!documentId || !workspaceId || editor.firstBody || editorContext.readOnly || editorContext.canWrite === false) return;
      const rect = getRangeRect();

      if (!rect) return;

      setDatabaseSearch('');
      setLinkedPicker({ position: { top: rect.top, left: rect.left }, layout });
      const hasDatabases = await loadDatabasesForPicker(layout);

      if (!hasDatabases) {
        notify.error(
          t('document.slashMenu.linkedDatabase.empty', {
            defaultValue: 'No databases available to link',
          })
        );
        setLinkedPicker(null);
      }
    },
    [loadDatabasesForPicker, t, documentId, workspaceId, editor.firstBody, editorContext.readOnly, editorContext.canWrite]
  );

  const handleSelectDatabase = useCallback(
    async (targetViewId: string) => {
      if (linkingRef.current) return;
      if (!linkedPicker || !checkCreationRef.current(linkedPicker.layout, () => setLinkedPicker(null))) return;

      const selection = findLinkedDatabaseSelection(databaseOptions, targetViewId);
      // Copying a picked dashboard creates a view for every widget.
      const copyUnavailable = Boolean(selection?.dashboard) && (!workspaceId || !loadViewMeta || !updatePage || !deletePage);

      if (
        !documentId ||
        !loadView ||
        !bindViewSync ||
        !scheduleDeferredCleanup ||
        copyUnavailable ||
        editorContext.readOnly ||
        editorContext.canWrite === false
      ) {
        notify.error(
          t('document.slashMenu.linkedDatabase.actionUnavailable', {
            defaultValue: 'Linking databases is not available right now',
          })
        );
        return;
      }

      const blockType = getDatabaseBlockTypeForLayout(linkedPicker.layout);

      if (!selection || !blockType) {
        setLinkedPicker(null);
        return;
      }

      const { option, dashboard } = selection;
      let pickerClosed = false;
      const closePicker = () => {
        pickerClosed = true;
        linkingRef.current = false;
        setLinkedPicker(null);
      };

      linkingRef.current = true;
      try {
        const databaseViewId = option.view.view_id;
        const baseName = option.view.name || t('document.view.placeholder', { defaultValue: 'Untitled' });
        const databaseId = option.databaseId;

        Log.debug('[SlashPanel] resolved database_id:', {
          targetViewId: databaseViewId,
          databaseId,
          source: 'workspace database catalog',
        });

        Log.debug('[SlashPanel] Found database_id:', {
          viewId: databaseViewId,
          databaseId,
        });

        const prefix = (() => {
          switch (linkedPicker.layout) {
            case ViewLayout.Grid:
              return t('document.grid.referencedGridPrefix', {
                defaultValue: 'View of',
              });
            case ViewLayout.Board:
              return t('document.board.referencedBoardPrefix', {
                defaultValue: 'View of',
              });
            case ViewLayout.Calendar:
              return t('document.calendar.referencedCalendarPrefix', {
                defaultValue: 'View of',
              });
            case ViewLayout.List:
              return t('list.referencedListPrefix', {
                defaultValue: 'View of',
              });
            case ViewLayout.Gallery:
              return t('gallery.referencedGalleryPrefix', {
                defaultValue: 'View of',
              });
            case ViewLayout.Feed:
              return t('feed.referencedFeedPrefix', {
                defaultValue: 'View of',
              });
            case ViewLayout.Chart:
              return t('document.chart.referencedChartPrefix', {
                defaultValue: 'View of',
              });
            case ViewLayout.Timeline:
              return t('timeline.referencedTimelinePrefix', {
                defaultValue: 'View of',
              });
            case ViewLayout.Dashboard:
              return t('dashboard.referencedDashboardPrefix', {
                defaultValue: 'View of',
              });
            default:
              return '';
          }
        })();
        const referencedName = prefix ? `${prefix} ${baseName}` : baseName;
        const sourceViewId = option.sourceViewId;

        if (templateDraft) {
          const slashBlockId = getBlockEntry(editor)?.[0].blockId;

          if (!slashBlockId || !loadView) throw new Error('Linked template source unavailable');
          const target = captureBlockCreationTarget(editor, slashBlockId);
          const source = await loadView(sourceViewId);

          target.assertCurrent();
          const viewId = templateDraft.addLink(
            source,
            databaseId,
            sourceViewId,
            FOLDER_LAYOUTS.indexOf(linkedPicker.layout),
            referencedName
          );

          target.replace((blockId) =>
            turnInto(blockType, createDatabaseNodeData({ parentId: documentId, viewIds: [viewId], databaseId }), blockId)
          );
          return;
        }

        if (linkedPicker.layout === ViewLayout.Dashboard) {
          if (!createDatabaseView) throw new Error('Dashboard creation is unavailable');
          const slashBlockId = getBlockEntry(editor)?.[0].blockId;

          if (!slashBlockId) throw new Error('The linked Dashboard insertion block is unavailable');
          const layout = linkedPicker.layout;
          // The database starts an empty dashboard. One of its dashboards starts a
          // copy of its widgets and global filters with independent view settings.
          const createDashboard = async () => {
            const { response, databaseUpdatePending } = await createLinkedDatabaseViewForLayout(layout, {
              workspaceId,
              requestViewId: documentId,
              sourceViewId: dashboard?.view_id ?? sourceViewId,
              duplicate: Boolean(dashboard),
              payload: {
                parent_view_id: documentId,
                database_id: databaseId,
                name: referencedName,
                embedded: true,
              },
              createDatabaseView,
              loadView,
              loadViewMeta,
              updatePage,
              bindViewSync,
              deletePage,
              scheduleDeferredCleanup,
            });

            if (databaseUpdatePending && response.database_update?.length && loadView) {
              const databaseDoc = await loadView(response.view_id, false, false, { databaseId });

              applyYDoc(databaseDoc, new Uint8Array(response.database_update));
            }

            return {
              data: createDatabaseNodeData({ parentId: documentId, viewIds: [response.view_id], databaseId }),
              discard: async () => {
                try {
                  await deletePage?.(response.view_id);
                } catch (cleanupError) {
                  Log.warn('[SlashPanel] failed to remove a linked dashboard without a block', {
                    viewId: response.view_id,
                    error: cleanupError,
                  });
                }
              },
            };
          };

          // A copy is a request per view the widgets own. The block where `/` was
          // typed shows a loading block meanwhile, even if the cursor moves.
          closePicker();
          await insertDatabaseBlockWithLoading(editor, {
            targetBlockId: slashBlockId,
            insertLoading: (blockId) => turnInto(blockType, createLoadingDatabaseNodeData(documentId), blockId),
            create: createDashboard,
          });
          return;
        }

        if (!workspaceId || editor.firstBody) throw new Error('Linked Database creation is unavailable');
        const targetBlockId = getBlockEntry(editor)?.[0].blockId;

        if (!targetBlockId) throw new Error('The linked Database insertion block is unavailable');
        const target = captureBlockCreationTarget(editor, targetBlockId);
        const layouts: Partial<Record<ViewLayout, DatabaseViewLayout>> = {
          [ViewLayout.Grid]: DatabaseViewLayout.Grid, [ViewLayout.Board]: DatabaseViewLayout.Board,
          [ViewLayout.Calendar]: DatabaseViewLayout.Calendar, [ViewLayout.Chart]: DatabaseViewLayout.Chart,
          [ViewLayout.List]: DatabaseViewLayout.List, [ViewLayout.Gallery]: DatabaseViewLayout.Gallery,
          [ViewLayout.Feed]: DatabaseViewLayout.Feed, [ViewLayout.Form]: DatabaseViewLayout.Form,
          [ViewLayout.Timeline]: DatabaseViewLayout.Timeline,
        };
        const layout = layouts[linkedPicker.layout];

        if (layout === undefined) throw new Error('Unsupported linked Database layout');
        const assertCurrent = () => {
          const current = creationOwnerRef.current;

          target.assertCurrent();
          if (current.documentId !== documentId || current.workspaceId !== workspaceId) {
            throw new Error('Linked Database creation owner changed');
          }
        };

        await createLinkedDefaultDatabaseView({
          workspaceId, requestViewId: documentId, sourceViewId, layout,
          payload: { parent_view_id: documentId, database_id: databaseId, name: referencedName, embedded: true },
          loadView, bindViewSync, scheduleDeferredCleanup, assertCurrent,
          findExistingActivation: (id) => captureExistingDatabaseBlock(editor, documentId, databaseId, id),
          activate: async (id) => {
            const ensure = creationOwnerRef.current.outline?.ensureViewVisibleInOutline;

            if (!ensure) throw new Error('The sidebar creation owner is unavailable');
            assertCurrent();
            const ancestors = await ensure(id);

            assertCurrent();
            if (ancestors.length === 0) {
              throw new Error('Created linked Database view is missing from the sidebar');
            }

            target.replace((blockId) => turnInto(blockType, createDatabaseNodeData({
              parentId: documentId, viewIds: [id], databaseId,
            }), blockId));
          },
        });

      } catch (error) {
        const reason = creationFailureReason(error);

        notifyViewCreationError(reason, t, (reason as Error).message);
      } finally {
        // A picker that a loading block took over from may be open again, for another link.
        if (!pickerClosed) closePicker();
      }
    },
    [
      templateDraft,
      linkedPicker,
      createDatabaseView,
      deletePage,
      editorContext.readOnly,
      editorContext.canWrite,
      editor,
      workspaceId,
      documentId,
      databaseOptions,
      turnInto,
      t,
      bindViewSync,
      loadView,
      loadViewMeta,
      updatePage,
      scheduleDeferredCleanup,
    ]
  );

  const groupLabels = useMemo<Record<SlashMenuGroupKey, string>>(
    () => ({
      [SlashMenuGroupKey.AppFlowyAI]: t('document.slashMenu.group.appflowyAI', { defaultValue: 'AppFlowy AI' }),
      [SlashMenuGroupKey.BasicBlocks]: t('document.slashMenu.group.basicBlocks', { defaultValue: 'Basic blocks' }),
      [SlashMenuGroupKey.Media]: t('document.slashMenu.group.media', { defaultValue: 'Media' }),
      [SlashMenuGroupKey.Database]: t('document.slashMenu.group.database', { defaultValue: 'Database' }),
      [SlashMenuGroupKey.AdvancedBlocks]: t('document.slashMenu.group.advancedBlocks', {
        defaultValue: 'Advanced blocks',
      }),
      [SlashMenuGroupKey.Inline]: t('document.slashMenu.group.inline', { defaultValue: 'Inline' }),
    }),
    [t]
  );

  const options: SlashMenuOption[] = useMemo(() => {
    const isInsideSimpleTableCell = getIsInsideSimpleTableCell();
    const isInsideAIMeeting = getIsInsideAIMeeting();

    const allOptions: SlashMenuOption[] = [
      ...(aiEnabled
        ? [
            {
              label: t('document.aiMeeting.noteCommand'),
              key: 'aiMeetingNote',
              disabledReason: meetingEnabled ? undefined : t('document.aiMeeting.transcriptionUnavailable'),
              icon: <MeetingNotesIcon />,
              group: SlashMenuGroupKey.AppFlowyAI,
              keywords: ['ai', 'meeting', 'note', 'record', 'minutes'],
              onClick: () => {
                const now = new Date().toISOString();

                turnInto(BlockType.AIMeetingBlock, {
                  title: '',
                  // Template instances get a row-specific date and recording ID on creation.
                  ...(!templateDraft && { date: now, created_at: now }),
                  show_notes_directly: true,
                  recording_state: 'idle',
                  transcription_type: 'none',
                } as AIMeetingBlockData);
              },
            },
            {
              label: t('document.aiMeeting.import.title'),
              key: 'aiTranscript',
              disabledReason: meetingEnabled ? undefined : t('document.aiMeeting.transcriptionUnavailable'),
              icon: <TranscriptIcon />,
              group: SlashMenuGroupKey.AppFlowyAI,
              keywords: ['ai', 'transcript', 'transcription', 'meeting', 'audio', 'video'],
              onClick: () => turnInto(BlockType.AIMeetingBlock, {
                title: '',
                recording_state: 'idle',
                transcription_type: 'none',
                created_at: new Date().toISOString(),
              } as AIMeetingBlockData),
            },
            {
              label: t('document.slashMenu.name.askAIAnything'),
              key: 'askAIAnything',
              icon: <AskAIIcon />,
              group: SlashMenuGroupKey.AppFlowyAI,
              keywords: ['ai', 'writer', 'ask', 'anything', 'askAIAnything', 'askai'],
              onClick: () => {
                const content = getBeforeContent();

                askAIAnything(content);
              },
            },
            {
              label: t('document.slashMenu.name.continueWriting'),
              key: 'continueWriting',
              disabled: chars < 2,
              icon: <ContinueWritingIcon />,
              group: SlashMenuGroupKey.AppFlowyAI,
              keywords: ['ai', 'writing', 'continue'],
              onClick: () => {
                const content = getBeforeContent();

                void continueWriting(content);
              },
            },
          ]
        : []),
      {
        label: t('document.slashMenu.name.text'),
        key: 'text',
        icon: <TextIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        onClick: () => {
          turnInto(BlockType.Paragraph, {});
        },
        keywords: ['text', 'paragraph'],
      },
      {
        label: t('document.slashMenu.name.heading1'),
        key: 'heading1',
        icon: <Heading1Icon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['heading1', 'h1', 'heading', 'heading 1'],
        shortcut: '#',
        onClick: () => {
          turnInto(BlockType.HeadingBlock, {
            level: 1,
          } as HeadingBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.heading2'),
        key: 'heading2',
        icon: <Heading2Icon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['heading2', 'h2', 'subheading', 'heading', 'heading 2'],
        shortcut: '##',
        onClick: () => {
          turnInto(BlockType.HeadingBlock, {
            level: 2,
          } as HeadingBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.heading3'),
        key: 'heading3',
        icon: <Heading3Icon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['heading3', 'h3', 'subheading', 'heading', 'heading 3'],
        shortcut: '###',
        onClick: () => {
          turnInto(BlockType.HeadingBlock, {
            level: 3,
          } as HeadingBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.image'),
        key: 'image',
        icon: <ImageIcon />,
        group: SlashMenuGroupKey.Media,
        keywords: ['image', 'img', 'photo', 'picture'],
        onClick: () => {
          turnInto(BlockType.ImageBlock, {
            url: '',
            align: AlignType.Center,
          } as ImageBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.photoGallery', { defaultValue: 'Photo gallery' }),
        key: 'photoGallery',
        icon: <GalleryIcon />,
        group: SlashMenuGroupKey.Media,
        keywords: ['photo', 'gallery', 'image gallery', 'photo gallery', 'browser'],
        onClick: () => {
          turnInto(BlockType.GalleryBlock, {
            images: [],
            layout: GalleryLayout.Carousel,
          } as GalleryBlockData);
        },
      },
      {
        label: t('web.videoBlock.title'),
        key: 'video',
        icon: <VideoIcon />,
        group: SlashMenuGroupKey.Media,
        keywords: ['video', 'youtube', 'embed'],
        onClick: () => {
          turnInto(BlockType.VideoBlock, {
            url: '',
            align: AlignType.Center,
          } as VideoBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.audio', { defaultValue: 'Audio' }),
        key: 'audio',
        icon: <AudioIcon />,
        group: SlashMenuGroupKey.Media,
        keywords: ['audio', 'music', 'sound', 'media'],
        onClick: () => {
          turnInto(BlockType.AudioBlock, {
            url: '',
            url_type: AudioUrlType.Network,
          } as AudioBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.pdf', { defaultValue: 'PDF Embed' }),
        key: 'pdf',
        icon: <PDFIcon />,
        group: SlashMenuGroupKey.Media,
        keywords: ['pdf', 'file', 'document', 'embed'],
        onClick: () => {
          turnInto(BlockType.PDFBlock, {});
        },
      },
      {
        label: t('document.slashMenu.name.googleDrive', { defaultValue: 'Google Drive' }),
        key: 'googleDrive',
        icon: <GoogleIcon />,
        group: SlashMenuGroupKey.Media,
        keywords: ['drive', 'google drive', 'google', 'docs', 'sheets', 'slides'],
        onClick: () => {
          turnInto(BlockType.GoogleDriveBlock, {
            url: '',
            uploaded_at: Date.now(),
            width_factor: 1,
            height_factor: 1,
          } as GoogleDriveBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.bookmark', { defaultValue: 'Web bookmark' }),
        key: 'bookmark',
        icon: <BookmarkIcon />,
        group: SlashMenuGroupKey.Media,
        keywords: ['bookmark', 'web bookmark', 'link card', 'url card', 'link', 'bm'],
        onClick: () => {
          turnInto(BlockType.LinkPreview, {
            url: '',
            preview_type: LinkPreviewType.Bookmark,
          } as LinkPreviewBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.bulletedList'),
        key: 'bulletedList',
        icon: <BulletedListIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['bulleted', 'list', 'unordered', 'ul', 'bl'],
        shortcut: '-',
        onClick: () => {
          turnInto(BlockType.BulletedListBlock, {});
        },
      },
      {
        label: t('document.slashMenu.name.numberedList'),
        key: 'numberedList',
        icon: <NumberedListIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['numbered', 'list', 'ordered', 'ol', 'nl'],
        shortcut: '1.',
        onClick: () => {
          turnInto(BlockType.NumberedListBlock, {});
        },
      },
      {
        label: t('document.slashMenu.name.todoList'),
        key: 'todoList',
        icon: <TodoListIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['todo', 'to-do', 'list', 'checkbox', 'task'],
        shortcut: '[]',
        onClick: () => {
          turnInto(BlockType.TodoListBlock, {});
        },
      },
      {
        label: t('document.slashMenu.name.divider'),
        key: 'divider',
        icon: <DividerIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['divider', 'line', 'separator', 'break', 'horizontal line', 'hr'],
        shortcut: '---',
        onClick: () => {
          const dividerId = turnInto(BlockType.DividerBlock, {});

          if (dividerId) CustomEditor.addBelowBlock(editor, dividerId, BlockType.Paragraph, {});
        },
      },
      {
        label: t('document.slashMenu.name.quote'),
        key: 'quote',
        icon: <QuoteIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['quote', 'refer', 'blockquote', 'citation'],
        shortcut: '"',
        onClick: () => {
          turnInto(BlockType.QuoteBlock, {});
        },
      },
      {
        label: t('document.slashMenu.name.linkedDoc'),
        key: 'linkedDoc',
        icon: <RefDocumentIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['linked', 'doc', 'page', 'document', 'reference'],
        aliases: ['link to page', 'link to doc', 'referenced page', 'referenced document', 'ltp', 'ltd', 'rp', 'rd'],
        onClick: () => {
          const rect = getRangeRect();

          if (!rect) return;
          openPanel(PanelType.PageReference, { top: rect.top, left: rect.left });
        },
      },
      {
        label: t('document.slashMenu.subPage.name'),
        key: 'document',
        icon: <DocumentIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['subpage', 'sub page', 'document', 'doc', 'page', 'child page', 'new page', 'create page'],
        onClick: async () => {
          try {
            await createSubpage(editor, editorContext);
          } catch (error) {
            notify.error(t('document.plugins.subPage.errors.failedCreatePage'));
          }
        },
      },
      {
        label: t('document.slashMenu.name.grid'),
        key: 'grid',
        icon: <GridIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['grid', 'table', 'database', 'data table'],
        onClick: async () => {
          if (!documentId || !addPage) return;

          let scrollContainer: HTMLElement | null = null;

          try {
            const domNode = ReactEditor.toDOMNode(editor, editor);

            scrollContainer = domNode.closest('.appflowy-scroll-container');
          } catch (e) {
            // Ignore
          }

          if (!scrollContainer) {
            scrollContainer = document.querySelector('.appflowy-scroll-container');
          }

          const savedScrollTop = scrollContainer?.scrollTop;

          try {
            const response = await addPage(documentId, {
              layout: ViewLayout.Grid,
              name: t('document.plugins.database.newDatabase'),
            });

            Log.debug('[SlashPanel] {} created grid', {
              documentId,
              databaseViewId: response.view_id,
            });

            turnInto(
              BlockType.GridBlock,
              createDatabaseNodeData({
                parentId: documentId,
                viewIds: [response.view_id],
                databaseId: response.database_id,
              })
            );

            openPageModal?.(response.view_id);

            if (savedScrollTop !== undefined) {
              const restoreScroll = () => {
                let currentContainer: HTMLElement | null = null;

                if (scrollContainer?.isConnected) {
                  currentContainer = scrollContainer;
                } else {
                  try {
                    const domNode = ReactEditor.toDOMNode(editor, editor);

                    currentContainer = domNode.closest('.appflowy-scroll-container');
                  } catch {
                    currentContainer = document.querySelector('.appflowy-scroll-container');
                  }
                }

                if (!currentContainer) return;
                if (Math.abs(currentContainer.scrollTop - savedScrollTop) <= 5) return;

                currentContainer.scrollTop = savedScrollTop;
              };

              requestAnimationFrame(restoreScroll);
              setTimeout(restoreScroll, 50);
              setTimeout(restoreScroll, 250);
              setTimeout(restoreScroll, 600);
              setTimeout(restoreScroll, 1200);
              setTimeout(restoreScroll, 1800);
            }
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } catch (e: any) {
            notify.error(e.message);
          }
        },
      },
      {
        label: t('document.slashMenu.name.linkedGrid'),
        key: 'linkedGrid',
        icon: <GridIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['linked', 'grid', 'table', 'database', 'data table'],
        aliases: ['link to grid', 'link to database', 'referenced grid', 'ltg'],
        onClick: () => {
          void handleOpenLinkedDatabasePicker(ViewLayout.Grid);
        },
      },
      {
        label: t('document.slashMenu.name.kanban'),
        key: 'board',
        icon: <BoardIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['board', 'kanban', 'database'],
        onClick: async () => {
          if (!documentId || !addPage) return;

          let scrollContainer: HTMLElement | null = null;

          try {
            const domNode = ReactEditor.toDOMNode(editor, editor);

            scrollContainer = domNode.closest('.appflowy-scroll-container');
          } catch (e) {
            // Ignore
          }

          if (!scrollContainer) {
            scrollContainer = document.querySelector('.appflowy-scroll-container');
          }

          const savedScrollTop = scrollContainer?.scrollTop;

          try {
            const response = await addPage(documentId, {
              layout: ViewLayout.Board,
              name: t('document.plugins.database.newDatabase'),
            });

            Log.debug('[SlashPanel] {} created kanban', {
              documentId,
              databaseViewId: response.view_id,
            });

            turnInto(
              BlockType.BoardBlock,
              createDatabaseNodeData({
                parentId: documentId,
                viewIds: [response.view_id],
                databaseId: response.database_id,
              })
            );

            openPageModal?.(response.view_id);

            if (savedScrollTop !== undefined) {
              const restoreScroll = () => {
                let currentContainer: HTMLElement | null = null;

                if (scrollContainer?.isConnected) {
                  currentContainer = scrollContainer;
                } else {
                  try {
                    const domNode = ReactEditor.toDOMNode(editor, editor);

                    currentContainer = domNode.closest('.appflowy-scroll-container');
                  } catch {
                    currentContainer = document.querySelector('.appflowy-scroll-container');
                  }
                }

                if (!currentContainer) return;
                if (Math.abs(currentContainer.scrollTop - savedScrollTop) <= 5) return;

                currentContainer.scrollTop = savedScrollTop;
              };

              requestAnimationFrame(restoreScroll);
              setTimeout(restoreScroll, 50);
              setTimeout(restoreScroll, 250);
              setTimeout(restoreScroll, 600);
              setTimeout(restoreScroll, 1200);
              setTimeout(restoreScroll, 1800);
            }
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } catch (e: any) {
            notify.error(e.message);
          }
        },
      },
      {
        label: t('document.slashMenu.name.linkedKanban'),
        key: 'linkedKanban',
        icon: <BoardIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['linked', 'kanban', 'board', 'database'],
        aliases: ['link to board', 'link to kanban', 'referenced board', 'ltb'],
        onClick: () => {
          void handleOpenLinkedDatabasePicker(ViewLayout.Board);
        },
      },
      {
        label: t('document.slashMenu.name.calendar'),
        key: 'calendar',
        icon: <CalendarIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['calendar', 'date', 'database'],
        onClick: async () => {
          if (!documentId || !addPage) return;

          let scrollContainer: HTMLElement | null = null;

          try {
            const domNode = ReactEditor.toDOMNode(editor, editor);

            scrollContainer = domNode.closest('.appflowy-scroll-container');
          } catch (e) {
            // Ignore
          }

          if (!scrollContainer) {
            scrollContainer = document.querySelector('.appflowy-scroll-container');
          }

          const savedScrollTop = scrollContainer?.scrollTop;

          try {
            const response = await addPage(documentId, {
              layout: ViewLayout.Calendar,
              name: t('document.plugins.database.newDatabase'),
            });

            Log.debug('[SlashPanel] {} created calendar', {
              documentId,
              databaseViewId: response.view_id,
            });

            turnInto(
              BlockType.CalendarBlock,
              createDatabaseNodeData({
                parentId: documentId,
                viewIds: [response.view_id],
                databaseId: response.database_id,
              })
            );

            openPageModal?.(response.view_id);

            if (savedScrollTop !== undefined) {
              const restoreScroll = () => {
                let currentContainer: HTMLElement | null = null;

                if (scrollContainer?.isConnected) {
                  currentContainer = scrollContainer;
                } else {
                  try {
                    const domNode = ReactEditor.toDOMNode(editor, editor);

                    currentContainer = domNode.closest('.appflowy-scroll-container');
                  } catch {
                    currentContainer = document.querySelector('.appflowy-scroll-container');
                  }
                }

                if (!currentContainer) return;
                if (Math.abs(currentContainer.scrollTop - savedScrollTop) <= 5) return;

                currentContainer.scrollTop = savedScrollTop;
              };

              requestAnimationFrame(restoreScroll);
              setTimeout(restoreScroll, 50);
              setTimeout(restoreScroll, 250);
              setTimeout(restoreScroll, 600);
              setTimeout(restoreScroll, 1200);
              setTimeout(restoreScroll, 1800);
            }
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } catch (e: any) {
            notify.error(e.message);
          }
        },
      },
      {
        label: t('document.slashMenu.name.linkedCalendar'),
        key: 'linkedCalendar',
        icon: <CalendarIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['linked', 'calendar', 'date', 'database'],
        aliases: ['link to calendar', 'referenced calendar', 'ltc'],
        onClick: () => {
          void handleOpenLinkedDatabasePicker(ViewLayout.Calendar);
        },
      },
      {
        label: t('document.slashMenu.name.timeline', { defaultValue: 'Timeline' }),
        key: 'timeline',
        creationLayout: ViewLayout.Timeline,
        icon: <TimelineIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['timeline', 'gantt', 'date', 'database', 'schedule'],
        aliases: ['timeline view', 'gantt'],
        onClick: () => {
          void createInlineDatabase(ViewLayout.Timeline);
        },
      },
      {
        label: t('document.slashMenu.name.linkedTimeline', { defaultValue: 'Linked Timeline' }),
        key: 'linkedTimeline',
        creationLayout: ViewLayout.Timeline,
        icon: <TimelineIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['linked', 'timeline', 'gantt', 'date', 'database'],
        aliases: ['link to timeline', 'referenced timeline', 'ltt'],
        onClick: () => {
          void handleOpenLinkedDatabasePicker(ViewLayout.Timeline);
        },
      },
      {
        label: t('document.slashMenu.name.dashboard', { defaultValue: 'Dashboard' }),
        key: 'dashboard',
        creationLayout: ViewLayout.Dashboard,
        disabled: !canCreateDashboard,
        icon: <DashboardIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['dashboard', 'dash', 'widgets', 'overview', 'kpi', 'database'],
        aliases: ['dashboard view', 'dash'],
        onClick: () => {
          void createInlineDatabase(ViewLayout.Dashboard);
        },
      },
      {
        label: `${t('document.slashMenu.name.dashboard', { defaultValue: 'Dashboard' })} – ${t('grid.openPagesIn.fullPage', { defaultValue: 'Full page' })}`,
        key: 'fullPageDashboard',
        creationLayout: ViewLayout.Dashboard,
        disabled: !canCreateDashboard,
        icon: <DashboardIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['dashboard', 'full page', 'dashboard full page', 'fpd', 'database'],
        onClick: async () => {
          try {
            await createSubpage(editor, editorContext, {
              layout: ViewLayout.Dashboard,
              name: t('document.plugins.database.newDatabase'),
            });
          } catch (error) {
            notify.error((error as Error).message);
          }
        },
      },
      {
        label: t('document.slashMenu.name.linkedDashboard', { defaultValue: 'Linked Dashboard' }),
        key: 'linkedDashboard',
        creationLayout: ViewLayout.Dashboard,
        disabled: !canCreateDashboard,
        icon: <DashboardIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['linked', 'dashboard', 'widgets', 'overview', 'database'],
        aliases: ['link to dashboard', 'referenced dashboard'],
        onClick: () => {
          void handleOpenLinkedDatabasePicker(ViewLayout.Dashboard);
        },
      },
      {
        label: t('list.menuName'),
        key: 'list',
        icon: <ListIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['list', 'database', 'rows'],
        onClick: () => {
          void createInlineDatabase(ViewLayout.List);
        },
      },
      {
        label: t('document.slashMenu.name.linkedList', { defaultValue: 'Linked List' }),
        key: 'linkedList',
        icon: <ListIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['linked', 'list', 'database', 'rows'],
        aliases: ['link to list', 'referenced list'],
        onClick: () => {
          void handleOpenLinkedDatabasePicker(ViewLayout.List);
        },
      },
      {
        label: t('gallery.menuName'),
        key: 'databaseGallery',
        icon: <GalleryIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['gallery', 'database', 'cards'],
        aliases: ['gallery database'],
        onClick: () => {
          void createInlineDatabase(ViewLayout.Gallery);
        },
      },
      {
        label: t('document.slashMenu.name.linkedGallery', { defaultValue: 'Linked Gallery' }),
        key: 'linkedGallery',
        icon: <GalleryIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['linked', 'gallery', 'database', 'cards'],
        aliases: ['link to gallery', 'referenced gallery'],
        onClick: () => {
          void handleOpenLinkedDatabasePicker(ViewLayout.Gallery);
        },
      },
      {
        label: t('feed.menuName'),
        key: 'feed',
        icon: <FeedIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['feed', 'database', 'posts'],
        aliases: ['feed database'],
        onClick: () => {
          void createInlineDatabase(ViewLayout.Feed);
        },
      },
      {
        label: t('document.slashMenu.name.linkedFeed', { defaultValue: 'Linked Feed' }),
        key: 'linkedFeed',
        icon: <FeedIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['linked', 'feed', 'database', 'posts'],
        aliases: ['link to feed', 'referenced feed', 'lf'],
        onClick: () => {
          void handleOpenLinkedDatabasePicker(ViewLayout.Feed);
        },
      },
      {
        label: t('document.slashMenu.name.chart', { defaultValue: 'Chart' }),
        key: 'chart',
        creationLayout: ViewLayout.Chart,
        icon: <ChartIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['chart', 'database', 'visualization'],
        onClick: async () => {
          if (!documentId || !addPage) return;

          let scrollContainer: HTMLElement | null = null;

          try {
            const domNode = ReactEditor.toDOMNode(editor, editor);

            scrollContainer = domNode.closest('.appflowy-scroll-container');
          } catch (e) {
            // Ignore
          }

          if (!scrollContainer) {
            scrollContainer = document.querySelector('.appflowy-scroll-container');
          }

          const savedScrollTop = scrollContainer?.scrollTop;

          try {
            const response = await addPage(documentId, {
              layout: ViewLayout.Chart,
              name: t('document.plugins.database.newDatabase'),
            });

            Log.debug('[SlashPanel] {} created chart', {
              documentId,
              databaseViewId: response.view_id,
            });

            turnInto(
              BlockType.ChartBlock,
              createDatabaseNodeData({
                parentId: documentId,
                viewIds: [response.view_id],
                databaseId: response.database_id,
              })
            );

            openPageModal?.(response.view_id);

            if (savedScrollTop !== undefined) {
              const restoreScroll = () => {
                let currentContainer: HTMLElement | null = null;

                if (scrollContainer?.isConnected) {
                  currentContainer = scrollContainer;
                } else {
                  try {
                    const domNode = ReactEditor.toDOMNode(editor, editor);

                    currentContainer = domNode.closest('.appflowy-scroll-container');
                  } catch {
                    currentContainer = document.querySelector('.appflowy-scroll-container');
                  }
                }

                if (!currentContainer) return;
                if (Math.abs(currentContainer.scrollTop - savedScrollTop) <= 5) return;

                currentContainer.scrollTop = savedScrollTop;
              };

              requestAnimationFrame(restoreScroll);
              setTimeout(restoreScroll, 50);
              setTimeout(restoreScroll, 250);
              setTimeout(restoreScroll, 600);
              setTimeout(restoreScroll, 1200);
              setTimeout(restoreScroll, 1800);
            }
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
          } catch (e: any) {
            notify.error(e.message);
          }
        },
      },
      {
        label: t('document.slashMenu.name.linkedChart', { defaultValue: 'Linked Chart' }),
        key: 'linkedChart',
        creationLayout: ViewLayout.Chart,
        icon: <ChartIcon />,
        group: SlashMenuGroupKey.Database,
        keywords: ['linked', 'chart', 'database', 'visualization'],
        aliases: ['link to chart', 'referenced chart'],
        onClick: () => {
          void handleOpenLinkedDatabasePicker(ViewLayout.Chart);
        },
      },
      {
        label: t('document.slashMenu.name.table'),
        key: 'simpleTable',
        icon: <SimpleTableIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['table', 'simple table', 'rows', 'columns', 'data'],
        aliases: ['st'],
        onClick: () => {
          const block = getBlockEntry(editor);

          if (!block) return;

          const blockId = block[0].blockId as string;
          const isEmpty = !CustomEditor.getBlockTextContent(block[0], 2);

          // Find the parent block and insertion index BEFORE deleting
          const sharedRoot = editor.sharedRoot;
          const parentBlock = getParent(blockId, sharedRoot);

          if (!parentBlock) return;

          const parentBlockId = parentBlock.get(YjsEditorKey.block_id);
          const blockIndex = getBlockIndex(blockId, sharedRoot);

          if (isEmpty) {
            CustomEditor.deleteBlock(editor, blockId);
          }

          const insertIndex = isEmpty ? blockIndex : blockIndex + 1;
          const tableId = CustomEditor.createSimpleTable(editor, parentBlockId, 2, 2, insertIndex);

          if (tableId) {
            const selectTableStart = () => {
              try {
                const entry = findSlateEntryByBlockId(editor, tableId);

                if (!entry) return false;

                const point = Editor.start(editor, entry[1]);

                Transforms.select(editor, point);
                ReactEditor.focus(editor);
                return true;
              } catch {
                return false;
              }
            };

            if (!selectTableStart()) {
              requestAnimationFrame(() => {
                if (!selectTableStart()) {
                  setTimeout(selectTableStart, 50);
                }
              });
            }
          }
        },
      },
      {
        label: t('document.slashMenu.name.callout'),
        key: 'callout',
        icon: <CalloutIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['callout', 'note', 'tip'],
        onClick: () => {
          turnInto(BlockType.CalloutBlock, DEFAULT_CALLOUT_DATA);
        },
      },
      {
        label: t('document.slashMenu.name.outline'),
        key: 'outline',
        icon: <OutlineIcon />,
        group: SlashMenuGroupKey.AdvancedBlocks,
        keywords: ['outline', 'table', 'contents', 'table of contents', 'toc', 'tableofcontents'],
        onClick: () => {
          turnInto(BlockType.OutlineBlock, {});
        },
      },
      {
        label: t('document.slashMenu.name.breadcrumb'),
        key: 'breadcrumb',
        icon: <BreadcrumbIcon />,
        group: SlashMenuGroupKey.AdvancedBlocks,
        keywords: ['breadcrumb', 'navigation', 'path', 'hierarchy'],
        onClick: () => turnInto(BlockType.BreadcrumbBlock, {}),
      },
      {
        label: t('document.plugins.mathEquation.inline'),
        key: 'inlineMath', icon: <FormulaIcon />, group: SlashMenuGroupKey.Inline,
        keywords: ['inline', 'math', 'equation', 'formula', 'tex', 'latex'], shortcut: '$...$',
        aliases: ['eqn'],
        onClick: () => {
          if (!editor.selection) return;
          const rect = ReactEditor.toDOMRange(editor, editor.selection).getBoundingClientRect();

          setInlineEquation({ range: Editor.rangeRef(editor, editor.selection), position: { top: rect.bottom, left: rect.left } });
          // Slate can ignore the native blur while removing the slash command.
          // Hand focus to the popover explicitly so cancellation can restore it.
          ReactEditor.blur(editor);
        },
      },
      {
        label: t('document.slashMenu.name.mathEquation'),
        key: 'math',
        icon: <FormulaIcon />,
        group: SlashMenuGroupKey.AdvancedBlocks,
        keywords: ['math', 'equation', 'formula', 'tex', 'latex', 'katex'],
        aliases: ['math equation', 'me', 'blk', 'be', 'eqn'],
        shortcut: '$$',
        onClick: () => {
          turnInto(BlockType.EquationBlock, {});
        },
      },
      {
        label: t('document.slashMenu.name.code'),
        key: 'code',
        icon: <CodeIcon />,
        group: SlashMenuGroupKey.AdvancedBlocks,
        keywords: ['code', 'block', 'codeblock', 'cb'],
        shortcut: '```',
        onClick: () => {
          turnInto(BlockType.CodeBlock, {});
        },
      },
      {
        label: t('document.slashMenu.name.mermaid', { defaultValue: 'Mermaid' }),
        key: 'mermaid',
        icon: <CodeIcon />,
        group: SlashMenuGroupKey.AdvancedBlocks,
        keywords: ['mermaid', 'diagram', 'chart'],
        onClick: () => {
          const blockId = turnInto(BlockType.CodeBlock, {
            language: 'mermaid',
          } as CodeBlockData);

          if (!blockId) return;
          const entry = findSlateEntryByBlockId(editor, blockId);

          if (!entry) return;
          const path = entry[1].concat(0);

          Transforms.insertText(editor, DEFAULT_MERMAID_CODE, { at: Editor.range(editor, path) });
          Transforms.select(editor, Editor.range(editor, path));
        },
      },
      {
        label: t('document.slashMenu.name.toggleList'),
        key: 'toggleList',
        icon: <ToggleListIcon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['toggle', 'list', 'collapsed list', 'dropdown', 'cl', 'tl'],
        shortcut: '>',
        onClick: () => {
          turnInto(BlockType.ToggleListBlock, {
            collapsed: false,
          } as ToggleListBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.toggleHeading1'),
        key: 'toggleHeading1',
        icon: <ToggleHeading1Icon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['toggle', 'heading1', 'h1', 'heading', 'heading 1'],
        onClick: () => {
          turnInto(BlockType.ToggleListBlock, {
            collapsed: false,
            level: 1,
          } as ToggleListBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.toggleHeading2'),
        key: 'toggleHeading2',
        icon: <ToggleHeading2Icon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['toggle', 'heading2', 'h2', 'subheading', 'heading', 'heading 2'],
        onClick: () => {
          turnInto(BlockType.ToggleListBlock, {
            collapsed: false,
            level: 2,
          } as ToggleListBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.toggleHeading3'),
        key: 'toggleHeading3',
        icon: <ToggleHeading3Icon />,
        group: SlashMenuGroupKey.BasicBlocks,
        keywords: ['toggle', 'heading3', 'h3', 'subheading', 'heading', 'heading 3'],
        onClick: () => {
          turnInto(BlockType.ToggleListBlock, {
            collapsed: false,
            level: 3,
          } as ToggleListBlockData);
        },
      },
      {
        label: t('document.slashMenu.name.emoji'),
        key: 'emoji',
        icon: <EmojiIcon />,
        group: SlashMenuGroupKey.Inline,
        keywords: ['emoji', 'reaction'],
        onClick: () => {
          setTimeout(() => {
            const rect = getRangeRect();

            if (!rect) return;
            setEmojiPosition({
              top: rect.top,
              left: rect.left,
            });
          }, 50);
        },
      },
      {
        label: t('document.slashMenu.name.dateOrReminder'),
        key: 'dateOrReminder',
        icon: <DateIcon />,
        group: SlashMenuGroupKey.Inline,
        keywords: ['date', 'reminder', 'time', 'schedule'],
        onClick: () => {
          const rect = getRangeRect();

          if (!rect) return;
          openPanel(PanelType.Mention, { top: rect.top, left: rect.left });
        },
      },
      {
        label: t('document.slashMenu.name.file'),
        key: 'file',
        icon: <FileIcon />,
        group: SlashMenuGroupKey.Media,
        keywords: ['file', 'upload', 'attachment', 'pdf', 'video', 'audio', 'zip', 'archive'],
        onClick: () => {
          turnInto(BlockType.FileBlock, {});
        },
      },
    ];

    return filterSlashMenuOptions(allOptions, {
      searchText,
      isInsideSimpleTableCell,
      isInsideAIMeeting,
      isTemplateDocument: Boolean(templateDraft),
    });
  }, [
    t,
    chars,
    getBeforeContent,
    aiEnabled,
    meetingEnabled,
    askAIAnything,
    continueWriting,
    turnInto,
    editorContext,
    openPanel,
    documentId,
    addPage,
    openPageModal,
    setEmojiPosition,
    searchText,
    handleOpenLinkedDatabasePicker,
    createInlineDatabase,
    editor,
    getIsInsideAIMeeting,
    getIsInsideSimpleTableCell,
    templateDraft,
    canCreateDashboard,
  ]);

  const optionGroups = useMemo(() => groupSlashMenuOptions(options), [options]);
  const orderedOptions = useMemo(() => optionGroups.flatMap(({ options }) => options), [optionGroups]);
  const showsLimitedOption = open && options.some((option) => isLimitedDatabaseViewLayout(option.creationLayout));
  // Once a limited option appears, keep checking for the rest of this slash session;
  // otherwise typing back and forth across a match would refetch the quota each time.
  const [creationCheckLatched, setCreationCheckLatched] = useState(false);

  if (showsLimitedOption && !creationCheckLatched) setCreationCheckLatched(true);
  if (!open && creationCheckLatched) setCreationCheckLatched(false);

  const { getAction, checkCreation } = useDatabaseViewCreation({
    workspaceId,
    getSubscriptions: editorContext.getSubscriptions,
    enabled: showsLimitedOption || creationCheckLatched || isLimitedDatabaseViewLayout(linkedPicker?.layout),
  });
  const linkedAction = linkedPicker ? getAction(linkedPicker.layout) : undefined;

  // Updating availability must not reattach the editor's keyboard listener.
  useLayoutEffect(() => {
    checkCreationRef.current = checkCreation;
  }, [checkCreation]);

  useEffect(() => {
    selectedOptionRef.current = selectedOption;
    if (!selectedOption) return;
    const el = menu?.querySelector(`[data-option-key="${selectedOption}"]`) as HTMLButtonElement | null;

    // Scroll the option into view within the menu only, without affecting parent scroll containers
    if (el && menu) {
      const elOffsetTop = el.offsetTop;
      const elHeight = el.offsetHeight;
      const menuScrollTop = menu.scrollTop;
      const menuHeight = menu.clientHeight;

      // Scroll the menu container (not the entire page) to show the selected option
      if (elOffsetTop < menuScrollTop) {
        // Element is above visible area
        menu.scrollTop = elOffsetTop;
      } else if (elOffsetTop + elHeight > menuScrollTop + menuHeight) {
        // Element is below visible area
        menu.scrollTop = elOffsetTop + elHeight - menuHeight;
      }
    }
  }, [menu, selectedOption]);

  useEffect(() => {
    if (!open) return;

    setSelectedOption((current) => {
      if (orderedOptions.length === 0) return null;
      if (current && orderedOptions.some((option) => option.key === current)) return current;
      return orderedOptions[0].key;
    });
  }, [open, orderedOptions]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!open) return;
      const { key } = e;

      switch (key) {
        case 'Enter':
        case 'NumpadEnter': {
          e.stopPropagation();
          e.preventDefault();
          if (orderedOptions.length === 0) return;

          const item = orderedOptions.find((option) => option.key === selectedOptionRef.current) ?? orderedOptions[0];

          void executeOption(item);

          break;
        }

        case 'ArrowUp':
        case 'ArrowDown':
        case 'Tab': {
          e.stopPropagation();
          e.preventDefault();
          if (orderedOptions.length === 0) return;

          const index = orderedOptions.findIndex((option) => option.key === selectedOptionRef.current);
          const currentIndex = index >= 0 ? index : 0;
          const moveToPrevious = key === 'ArrowUp' || (key === 'Tab' && e.shiftKey);
          const nextIndex = moveToPrevious
            ? (currentIndex - 1 + orderedOptions.length) % orderedOptions.length
            : (currentIndex + 1) % orderedOptions.length;

          setSelectedOption(orderedOptions[nextIndex].key);
          break;
        }

        default:
          break;
      }
    };

    const slateDom = ReactEditor.toDOMNode(editor, editor);

    slateDom.addEventListener('keydown', handleKeyDown);

    return () => {
      slateDom.removeEventListener('keydown', handleKeyDown);
    };
  }, [editor, open, orderedOptions, executeOption]);

  useEffect(() => {
    if (!linkedPicker) return;
    const origins = calculateOptimalOrigins(linkedPicker.position, 360, 360, undefined, 16);

    setLinkedTransformOrigin(origins.transformOrigin);
  }, [linkedPicker]);

  useEffect(() => {
    if (!linkedPicker) {
      setDatabaseSearch('');
    }
  }, [linkedPicker]);

  return (
    <>
      {inlineEquation && <FormulaPopover open defaultValue='' anchorPosition={inlineEquation.position} onClose={closeInlineEquation}
        onDone={(formula) => {
          const range = inlineEquation.range.unref();

          setInlineEquation(undefined);
          if (range) insertInlineEquation(editor, formula, range);
          ReactEditor.focus(editor);
        }} />}
      <Popover
        adjustOrigins={false}
        data-testid={'slash-panel'}
        open={open}
        onClose={closePanel}
        // Release the backdrop immediately when a command opens another dialog.
        TransitionProps={{ exit: false }}
        anchorReference={'anchorPosition'}
        anchorPosition={placement?.position ?? origin}
        disableAutoFocus={true}
        disableRestoreFocus={true}
        disableEnforceFocus={true}
        transformOrigin={placement?.transformOrigin}
        onMouseDown={(e) => e.preventDefault()}
      >
        <div
          ref={setMenu}
          style={{ maxHeight: placement?.maxHeight }}
          className='appflowy-scroller flex w-[320px] flex-col gap-2 overflow-y-auto overflow-x-hidden p-2'
        >
          {optionGroups.length > 0 ? (
            optionGroups.map(({ group, options: groupOptions }) => (
              <div key={group} className={'flex flex-col gap-1'}>
                <div className={'px-2 py-1 text-xs font-medium text-text-secondary'}>{groupLabels[group]}</div>
                {groupOptions.map((option) => {
                  const action = getAction(option.creationLayout);
                  const disabled = Boolean(option.disabledReason) || action.type === 'disabled';

                  return (
                    <DatabaseViewCreationHint
                      key={option.key}
                      enabled={option.key === 'aiTranscript' || option.key === 'aiMeetingNote' || isLimitedDatabaseViewLayout(option.creationLayout)}
                      reason={option.disabledReason ?? action.reason}
                    >
                      <Button
                        size='small'
                        color='inherit'
                        startIcon={option.icon}
                        data-testid={`slash-menu-${option.key}`}
                        data-option-key={option.key}
                        aria-disabled={disabled}
                        onClick={(event) => void executeOption(option, event.currentTarget)}
                        className={`w-full scroll-m-2 justify-start hover:bg-fill-content-hover ${
                          selectedOption === option.key ? 'bg-fill-content-hover' : ''
                        } ${disabled ? 'opacity-50' : ''}`}
                      >
                        {option.label}
                        {action.requiresPro && <DatabaseViewProBadge />}
                      </Button>
                    </DatabaseViewCreationHint>
                  );
                })}
              </div>
            ))
          ) : (
            <div className={'flex items-center justify-center py-4 text-sm text-text-secondary'}>
              {t('findAndReplace.noResult')}
            </div>
          )}
        </div>
      </Popover>

      <Popover
        adjustOrigins={false}
        open={!!linkedPicker}
        onClose={() => setLinkedPicker(null)}
        anchorReference={'anchorPosition'}
        anchorPosition={linkedPicker?.position}
        disableAutoFocus={true}
        disableRestoreFocus={true}
        disableEnforceFocus={true}
        transformOrigin={linkedTransformOrigin}
        onMouseDown={(e) => e.preventDefault()}
      >
        <div className={'flex h-fit max-h-[360px] min-h-[200px] w-[360px] flex-col'}>
          <Label className={'px-2 pt-2 font-normal'}>
            {t('document.slashMenu.linkedDatabase.title', { defaultValue: 'Link to an existing database' })}
          </Label>
          {linkedAction?.reason && (
            <div role='status' className='px-2 py-1 text-xs text-text-secondary'>
              {linkedAction.reason}
            </div>
          )}
          <SearchInput value={databaseSearch} onChange={setDatabaseSearch} className='m-2' />
          <Separator />
          <div className={'appflowy-scrollbar flex-1 overflow-y-auto overflow-x-hidden p-2'}>
            {databaseLoading ? (
              <div className={'flex h-full w-full items-center justify-center py-10 opacity-60'}>
                {t('common.loading', { defaultValue: 'Loading...' })}
              </div>
            ) : databaseError ? (
              <div className={'flex h-full w-full items-center justify-center py-10 text-destructive'}>
                {databaseError}
              </div>
            ) : filteredDatabaseTree.length > 0 ? (
              filteredDatabaseTree.map((view) => (
                <DatabaseTreeItem
                  key={view.view_id}
                  view={view}
                  allowedIds={allowedDatabaseIds}
                  onSelect={(selectedView) => {
                    void handleSelectDatabase(selectedView.view_id);
                  }}
                  fallbackTitle={t('document.view.placeholder', { defaultValue: 'Untitled' })}
                  isSearching={!!databaseSearch}
                  // A database's existing dashboards are shown, so they can be copied.
                  defaultExpanded={linkedPicker?.layout === ViewLayout.Dashboard}
                />
              ))
            ) : (
              <div className={'flex h-full w-full items-center justify-center py-10 opacity-60'}>
                {t('document.slashMenu.linkedDatabase.empty', { defaultValue: 'No databases found' })}
              </div>
            )}
          </div>
        </div>
      </Popover>
    </>
  );
}

export default SlashPanel;
