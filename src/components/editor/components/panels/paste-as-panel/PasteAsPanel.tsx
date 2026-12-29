import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Editor, Element, Point, Range, Text, Transforms } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { MentionType } from '@/application/types';
import { calculateOptimalOrigins, Popover } from '@/components/_shared/popover';
import { inlineLinkBlock, replaceInlineLinkWithBlock } from '@/components/editor/components/blocks/link-preview/inline-link-block';
import { LinkFormatIcon } from '@/components/editor/components/blocks/link-preview/LinkFormatIcon';
import { usePanelContext } from '@/components/editor/components/panels/Panels.hooks';
import { PanelType } from '@/components/editor/components/panels/PanelsContext';
import { useEditorContext } from '@/components/editor/EditorContext';
import { parseAppFlowyPageRoute, processUrl } from '@/utils/url';

import { PasteAsMenuType } from './constants';
import { resolvePageLinkMention } from './pageLinkMention';

import type { PasteAsMenuPayload } from './constants';

const PASTE_AS_PANEL_WIDTH = 240;
const PASTE_AS_PANEL_VERTICAL_PADDING = 16;
const PASTE_AS_PANEL_HEADER_HEIGHT = 30;
const PASTE_AS_PANEL_OPTION_HEIGHT = 32;

const PASTE_AS_PANEL_EDGE_OFFSET = 16;

function getPasteAsPanelHeight(optionCount: number) {
  return (
    PASTE_AS_PANEL_VERTICAL_PADDING +
    PASTE_AS_PANEL_HEADER_HEIGHT +
    optionCount * PASTE_AS_PANEL_OPTION_HEIGHT
  );
}

function isValidPasteRange(editor: YjsEditor, payload: PasteAsMenuPayload) {
  const { range, url } = payload;

  if (!Editor.hasPath(editor, range.anchor.path) || !Editor.hasPath(editor, range.focus.path)) {
    return false;
  }

  if (payload.insertedPage) {
    const [leaf] = Editor.node(editor, range.anchor.path);

    return Text.isText(leaf) && leaf.mention?.type === MentionType.PageRef &&
      leaf.mention.page_id === payload.insertedPage.pageId && leaf.mention.block_id === payload.insertedPage.blockId &&
      !leaf.mention.row_id && !leaf.mention.database_row_id && editor.string(range) === '@';
  }

  return editor.string(range) === url;
}

export function PasteAsPanel() {
  const { closePanel, getPasteAsPayload, isPanelOpen, panelPosition } = usePanelContext();
  const editor = useSlateStatic() as YjsEditor;
  const { loadView, loadViewMeta, workspaceId } = useEditorContext();
  const { t } = useTranslation();
  const open = isPanelOpen(PanelType.PasteAs);
  const activePaste = open ? getPasteAsPayload() : undefined;
  const route = useMemo(
    () => activePaste && parseAppFlowyPageRoute(activePaste.url, window.location.hostname),
    [activePaste]
  );
  const mentionFirst = Boolean(activePaste?.insertedPage || (route && route.workspaceId === workspaceId.toLowerCase()));
  const [selectedType, setSelectedType] = useState<PasteAsMenuType>(PasteAsMenuType.Url);
  const selectedTypeRef = useRef<PasteAsMenuType>(PasteAsMenuType.Url);
  const pasteOperationRef = useRef(0);
  const mountedRef = useRef(true);

  const handleSelect = useCallback(
    async (type: PasteAsMenuType, dismissed = false) => {
      const payload = getPasteAsPayload();

      if (!payload) return;
      const operationId = ++pasteOperationRef.current;

      closePanel();

      if (editor.readOnly || !isValidPasteRange(editor, payload)) return;
      const block = editor.above<Element>({
        at: payload.range.anchor,
        match: (node) => Element.isElement(node) && !!node.blockId,
      })?.[0];

      if (!block || editor.isElementReadOnly(block)) return;
      if (!dismissed) {
        ReactEditor.focus(editor);
        Transforms.select(editor, payload.range);
      }

      if (payload.insertedPage && type === PasteAsMenuType.Mention) {
        Transforms.collapse(editor, { edge: 'end' });
        return;
      }

      if (type === PasteAsMenuType.Url) {
        if (payload.insertedPage) {
          editor.flushLocalChanges();
          if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
          Editor.withoutNormalizing(editor, () => {
            Transforms.delete(editor);
            Transforms.insertNodes(editor, { text: payload.url, href: payload.url }, { select: true });
          });
          editor.flushLocalChanges();
          if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
        }

        Transforms.collapse(editor, { edge: 'end' });
        return;
      }

      const url = processUrl(payload.url) || payload.url;

      if (type === PasteAsMenuType.Mention) {
        // Keep following the pasted URL while the row metadata resolves. A
        // plain Range becomes stale when local or remote edits happen before
        // the URL during the request.
        const pasteRangeRef = Editor.rangeRef(editor, payload.range, { affinity: 'inward' });
        const resolved = await resolvePageLinkMention(url, { workspaceId, loadView, loadViewMeta });
        const pasteRange = pasteRangeRef.unref();

        // Dismissing an unverified tab or row must keep the complete URL.
        if (dismissed && !resolved) return;
        if (editor.readOnly || !mountedRef.current || operationId !== pasteOperationRef.current || !pasteRange) return;
        const mention = resolved ?? { type: MentionType.externalLink, url };

        // Resolution is asynchronous. Confirm the original pasted URL still
        // occupies the tracked range before replacing any user content. Do not
        // re-focus or re-select it here: the user may have continued editing
        // elsewhere while the request was pending.
        if (
          !Editor.hasPath(editor, pasteRange.anchor.path) ||
          !Editor.hasPath(editor, pasteRange.focus.path) ||
          editor.string(pasteRange) !== payload.url
        ) {
          return;
        }

        // Removing the hyperlink can leave the visible text unchanged.
        if (dismissed) {
          for (const [leaf] of Editor.nodes<Text>(editor, { at: pasteRange, match: Text.isText })) {
            if (leaf.href !== url) return;
          }
        }

        const currentBlock = editor.above<Element>({
          at: pasteRange.anchor,
          match: (node) => Element.isElement(node) && !!node.blockId,
        })?.[0];

        if (!currentBlock || currentBlock.blockId !== block.blockId || editor.isElementReadOnly(currentBlock)) return;
        if (YHistoryEditor.isYHistoryEditor(editor)) {
          editor.flushLocalChanges();
          editor.undoManager.stopCapturing();
        }

        const shouldSelectMention =
          editor.selection &&
          (Range.equals(editor.selection, pasteRange) ||
            (Range.isCollapsed(editor.selection) && Point.equals(editor.selection.focus, Range.end(pasteRange))));
        const liveSelectionRef =
          !shouldSelectMention && editor.selection
            ? Editor.rangeRef(editor, editor.selection, { affinity: 'forward' })
            : null;

        // An auto-linked URL can occupy a leaf that disappears when deleted.
        // Use Slate's transformed selection as the insertion point, then put a
        // user who moved elsewhere back at their tracked selection. The whole
        // swap is synchronous and never moves DOM focus.
        Editor.withoutNormalizing(editor, () => {
          Transforms.select(editor, pasteRange);
          Transforms.delete(editor);
          Transforms.insertNodes(
            editor,
            {
              text: '@',
              mention,
            },
            { select: true, voids: false }
          );
          Transforms.collapse(editor, { edge: 'end' });

          if (!shouldSelectMention) {
            const liveSelection = liveSelectionRef?.unref();

            if (liveSelection) {
              Transforms.select(editor, liveSelection);
            } else {
              Transforms.deselect(editor);
            }
          }
        });
        if (YHistoryEditor.isYHistoryEditor(editor)) {
          editor.flushLocalChanges();
          editor.undoManager.stopCapturing();
        }

        return;
      }

      if (!block.blockId) return;
      editor.flushLocalChanges();
      if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
      const target = inlineLinkBlock(url, type === PasteAsMenuType.Embed ? 'embed' : 'bookmark');

      replaceInlineLinkWithBlock(editor, block.blockId, payload.range, target);
      if (YHistoryEditor.isYHistoryEditor(editor)) editor.undoManager.stopCapturing();
    },
    [closePanel, editor, getPasteAsPayload, loadView, loadViewMeta, workspaceId]
  );

  const dismiss = useCallback(() => {
    // Ordinary pages are already mentions. Rows and tabs start as links
    // because a native mention needs their verified database target.
    if (mentionFirst && !activePaste?.insertedPage && !route?.ambiguous) {
      void handleSelect(PasteAsMenuType.Mention, true);
    } else {
      closePanel();
    }
  }, [activePaste, closePanel, handleSelect, mentionFirst, route]);

  const options = useMemo(
    () => [
      ...(mentionFirst ? [PasteAsMenuType.Mention, PasteAsMenuType.Url] : [PasteAsMenuType.Url, PasteAsMenuType.Mention]),
      PasteAsMenuType.Bookmark,
      PasteAsMenuType.Embed,
    ].map(type => ({
      type,
      label: t(`document.plugins.urlPreview.pasteAs.${type}`),
    })),
    [mentionFirst, t]
  );

  const selectOption = (type: PasteAsMenuType) => {
    selectedTypeRef.current = type;
    setSelectedType(type);
  };

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      pasteOperationRef.current += 1;
    };
  }, []);

  useLayoutEffect(() => {
    if (open) {
      // Reopening the panel means a newer URL was pasted. Invalidate any row
      // lookup still running for the previous paste operation.
      pasteOperationRef.current += 1;
      selectOption(mentionFirst ? PasteAsMenuType.Mention : PasteAsMenuType.Url);
    }
  }, [open, activePaste, mentionFirst]);

  const transformOrigin = useMemo(() => {
    if (!open || !panelPosition) return;

    return calculateOptimalOrigins(
      panelPosition,
      PASTE_AS_PANEL_WIDTH,
      getPasteAsPanelHeight(options.length),
      undefined,
      PASTE_AS_PANEL_EDGE_OFFSET
    ).transformOrigin;
  }, [open, options.length, panelPosition]);

  useLayoutEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const index = options.findIndex((option) => option.type === selectedTypeRef.current);

      switch (e.key) {
        case 'Escape':
          e.preventDefault();
          e.stopPropagation();
          dismiss();
          break;
        case 'Enter':
          e.preventDefault();
          e.stopPropagation();
          void handleSelect(selectedTypeRef.current);
          break;
        case 'ArrowUp':
        case 'ArrowDown': {
          e.preventDefault();
          e.stopPropagation();

          const nextIndex =
            e.key === 'ArrowDown' ? (index + 1) % options.length : (index - 1 + options.length) % options.length;

          selectOption(options[nextIndex].type);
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
  }, [dismiss, editor, handleSelect, open, options]);

  return (
    <Popover
      PaperProps={{ className: 'rounded-xl bg-surface-primary shadow-md ring-1 ring-inset ring-border-primary' }}
      adjustOrigins={false}
      anchorPosition={panelPosition}
      anchorReference={'anchorPosition'}
      data-testid={'paste-as-panel'}
      disableAutoFocus={true}
      disableEnforceFocus={true}
      disableRestoreFocus={true}
      onClose={dismiss}
      onMouseDown={(e) => e.preventDefault()}
      open={open}
      transformOrigin={transformOrigin}
    >
      <div className={'flex max-w-[calc(100vw-32px)] flex-col p-2'} style={{ width: PASTE_AS_PANEL_WIDTH }}>
        <div className={'px-2 py-1.5 text-xs font-medium leading-[18px] text-text-tertiary'}>
          {t('document.plugins.urlPreview.pasteAs.title', { defaultValue: 'Paste as' })}
        </div>
        {options.map((option) => (
          <button
            type='button'
            data-testid={`paste-as-${option.type}`}
            key={option.type}
            onClick={() => void handleSelect(option.type)}
            aria-current={selectedType === option.type}
            onMouseMove={() => selectOption(option.type)}
            className={`flex h-8 shrink-0 items-center gap-2 rounded-lg px-2 text-sm font-normal text-text-primary ${selectedType === option.type ? 'bg-fill-content-hover' : ''}`}
          >
            <LinkFormatIcon format={option.type} />
            {option.label}
          </button>
        ))}
      </div>
    </Popover>
  );
}

export default PasteAsPanel;
