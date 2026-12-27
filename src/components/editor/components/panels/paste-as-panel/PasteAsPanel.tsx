import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Editor, Element, Range, Transforms } from 'slate';
import { ReactEditor, useSlateStatic } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { Mention, MentionType } from '@/application/types';
import { calculateOptimalOrigins, Popover } from '@/components/_shared/popover';
import { LinkFormatIcon } from '@/components/editor/components/blocks/link-preview/LinkFormatIcon';
import { inlineLinkBlock, replaceInlineLinkWithBlock } from '@/components/editor/components/blocks/link-preview/inline-link-block';
import { usePanelContext } from '@/components/editor/components/panels/Panels.hooks';
import { PanelType } from '@/components/editor/components/panels/PanelsContext';
import { useEditorContext } from '@/components/editor/EditorContext';
import { parseAppFlowyPageLink, processUrl } from '@/utils/url';

import { PasteAsMenuType } from './constants';
import { resolveDatabaseRowPageMention } from './databaseRowMention';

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

  return editor.string(range) === url;
}

export function PasteAsPanel() {
  const { closePanel, getPasteAsPayload, isPanelOpen, panelPosition } = usePanelContext();
  const editor = useSlateStatic() as YjsEditor;
  const { loadView, workspaceId } = useEditorContext();
  const { t } = useTranslation();
  const open = isPanelOpen(PanelType.PasteAs);
  const [selectedType, setSelectedType] = useState<PasteAsMenuType>(PasteAsMenuType.Url);
  const selectedTypeRef = useRef<PasteAsMenuType>(PasteAsMenuType.Url);
  const pasteOperationRef = useRef(0);
  const mountedRef = useRef(true);

  const handleSelect = useCallback(
    async (type: PasteAsMenuType) => {
      const operationId = ++pasteOperationRef.current;
      const payload = getPasteAsPayload();

      closePanel();

      if (!payload || editor.readOnly || !isValidPasteRange(editor, payload)) return;
      const block = editor.above<Element>({
        at: payload.range.anchor,
        match: (node) => Element.isElement(node) && !!node.blockId,
      })?.[0];

      if (!block || editor.isElementReadOnly(block)) return;
      ReactEditor.focus(editor);
      Transforms.select(editor, payload.range);

      if (type === PasteAsMenuType.Url) {
        Transforms.collapse(editor, { edge: 'end' });
        return;
      }

      const url = processUrl(payload.url) || payload.url;

      if (type === PasteAsMenuType.Mention) {
        // Keep following the pasted URL while the row metadata resolves. A
        // plain Range becomes stale when local or remote edits happen before
        // the URL during the request.
        const pasteRangeRef = Editor.rangeRef(editor, payload.range, { affinity: 'inward' });
        let mention: Mention = {
          type: MentionType.externalLink,
          url,
        };
        const appFlowyLink = parseAppFlowyPageLink(url, window.location.hostname);

        if (loadView && appFlowyLink?.rowId && appFlowyLink.workspaceId.toLowerCase() === workspaceId.toLowerCase()) {
          try {
            mention = (await resolveDatabaseRowPageMention(workspaceId, appFlowyLink, loadView)) ?? mention;
          } catch {
            // Preserve the existing external-link mention fallback when the
            // database or row cannot be resolved with the current permission.
          }
        }

        const pasteRange = pasteRangeRef.unref();

        if (editor.readOnly || !mountedRef.current || operationId !== pasteOperationRef.current || !pasteRange) return;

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

        const currentBlock = editor.above<Element>({
          at: pasteRange.anchor,
          match: (node) => Element.isElement(node) && !!node.blockId,
        })?.[0];

        if (!currentBlock || currentBlock.blockId !== block.blockId || editor.isElementReadOnly(currentBlock)) return;
        if (YHistoryEditor.isYHistoryEditor(editor)) {
          editor.flushLocalChanges();
          editor.undoManager.stopCapturing();
        }

        const shouldSelectMention = Boolean(editor.selection && Range.equals(editor.selection, pasteRange));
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
    [closePanel, editor, getPasteAsPayload, loadView, workspaceId]
  );

  const options = useMemo(
    () => [PasteAsMenuType.Url, PasteAsMenuType.Mention, PasteAsMenuType.Bookmark, PasteAsMenuType.Embed].map(type => ({
      type,
      label: t(`document.plugins.urlPreview.pasteAs.${type}`),
    })),
    [t]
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
      selectOption(PasteAsMenuType.Url);
    }
  }, [open]);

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
          closePanel();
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
  }, [closePanel, editor, handleSelect, open, options]);

  return (
    <Popover
      PaperProps={{ className: 'rounded-xl border border-border-primary bg-surface-primary shadow-md' }}
      adjustOrigins={false}
      anchorPosition={panelPosition}
      anchorReference={'anchorPosition'}
      data-testid={'paste-as-panel'}
      disableAutoFocus={true}
      disableEnforceFocus={true}
      disableRestoreFocus={true}
      onClose={closePanel}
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
