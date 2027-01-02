import { createContext, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BaseRange, Editor, Element, Point, Text } from 'slate';
import { TextInsertTextOptions } from 'slate/dist/interfaces/transforms/text';
import { ReactEditor } from 'slate-react';

import { SOFT_BREAK_TYPES } from '@/application/slate-yjs/command/const';
import { BlockType } from '@/application/types';
import { isCodeSelection } from '@/components/editor/components/blocks/code/code-keyboard';
import { PASTE_AS_MENU_EVENT } from '@/components/editor/components/panels/paste-as-panel/constants';
import type { PasteAsMenuPayload } from '@/components/editor/components/panels/paste-as-panel/constants';
import { getRangeRect } from '@/components/editor/components/toolbar/selection-toolbar/utils';

export enum PanelType {
  Slash = 'slash',
  Mention = 'mention',
  PageReference = 'pageReference',
  PasteAs = 'pasteAs',
}

/** What the user typed to open a panel. */
export type PanelTrigger = '/' | '@' | '+' | '[[';

type PanelTriggerCharacter = Exclude<PanelTrigger, '[['>;

export interface PanelContextType {
  activePanel?: PanelType;
  /** What the user typed to open the active panel. Absent when a menu opened it. */
  activeTrigger?: PanelTrigger;
  /** `performance.now()` when the active panel opened. */
  panelOpenedAt?: number;
  panelPosition?: { top: number; left: number };
  setActivePanel: (panel: PanelType) => void;
  closePanel: () => void;
  openPanel: (panel: PanelType, position: { top: number; left: number }) => void;
  isPanelOpen: (panel: PanelType) => boolean;
  searchText?: string;
  removeContent: () => void;
  getPasteAsPayload: () => PasteAsMenuPayload | undefined;
}

export const PanelContext = createContext<PanelContextType | undefined>(undefined);

const panelTypeByTrigger: Record<PanelTriggerCharacter, PanelType> = {
  '/': PanelType.Slash,
  '+': PanelType.PageReference,
  '@': PanelType.Mention,
};

function isPanelTriggerCharacter(value: string): value is PanelTriggerCharacter {
  return Object.prototype.hasOwnProperty.call(panelTypeByTrigger, value);
}

function getPanelPosition(editor: ReactEditor, selection: BaseRange) {
  const rect = getRangeRect();

  if (rect) return { top: rect.top, left: rect.left };

  try {
    const domRange = ReactEditor.toDOMRange(editor, selection);
    const domRect = domRange.getBoundingClientRect();

    return { top: domRect.top, left: domRect.left };
  } catch {
    const editorRect = ReactEditor.toDOMNode(editor, editor).getBoundingClientRect();

    return { top: editorRect.top, left: editorRect.left };
  }
}

export const PanelProvider = ({
  children,
  editor,
  triggers,
  triggerAtWordStart = false,
  transientMentionSearch = false,
  inlineEquations = true,
}: {
  children: ReactNode;
  editor: ReactEditor;
  /** Panels typing may open; defaults to all. A host that renders only some panels lists those. */
  triggers?: PanelType[];
  /**
   * Open `@`/`+` panels only at the start of a word, so text like an email
   * address or "C++" stays text. `[[` always opens.
   */
  triggerAtWordStart?: boolean;
  /** In database headings, Escape discards a search and a space immediately after @ makes it literal. */
  transientMentionSearch?: boolean;
  /**
   * Whether the host turns `$…$` into an equation, so that a trigger typed after an open `$` is
   * TeX and opens no panel. A plain-text host has no equations: there a `$` is a price, and a
   * trigger typed after it on the same line still opens its panel.
   */
  inlineEquations?: boolean;
}) => {
  const [activePanel, setActivePanel] = useState<PanelType | undefined>(undefined);
  const [activeTrigger, setActiveTrigger] = useState<PanelTrigger | undefined>(undefined);
  const [panelOpenedAt, setPanelOpenedAt] = useState<number | undefined>(undefined);
  const [panelPosition, setPanelPosition] = useState<{ top: number; left: number } | undefined>(undefined);
  const startSelection = useRef<BaseRange | null>(null);
  const endSelection = useRef<BaseRange | null>(null);
  const [searchText, setSearchText] = useState('');
  const openRef = useRef(false);
  const activePanelRef = useRef<PanelType | undefined>(undefined);
  const pasteAsPayloadRef = useRef<PasteAsMenuPayload | undefined>(undefined);
  const triggersKey = triggers?.join(',');
  const isTriggerEnabled = useCallback(
    (panel: PanelType) => !triggersKey || triggersKey.split(',').includes(panel),
    [triggersKey]
  );

  useEffect(() => {
    openRef.current = activePanel !== undefined;
    activePanelRef.current = activePanel;
  }, [activePanel]);

  const closePanel = useCallback(() => {
    openRef.current = false;
    activePanelRef.current = undefined;
    setActivePanel(undefined);
    setActiveTrigger(undefined);
    setPanelOpenedAt(undefined);
    startSelection.current = null;
    endSelection.current = null;
    pasteAsPayloadRef.current = undefined;
  }, []);

  const removeContent = useCallback(() => {
    const { selection } = editor;

    if (!selection) return;

    const start = startSelection.current?.anchor;
    const end = endSelection.current?.focus;

    if (!start || !end) return;
    const length = end.offset - start.offset;

    if (length === 0) return;
    editor.delete({
      at: {
        anchor: start,
        focus: end,
      },
    });
  }, [editor]);

  const showPanel = useCallback(
    (panel: PanelType, position: { top: number; left: number }, trigger?: PanelTrigger) => {
      openRef.current = true;
      activePanelRef.current = panel;
      // Keep the previous results stable during the popover exit animation.
      setSearchText('');
      setActivePanel(panel);
      setActiveTrigger(trigger);
      setPanelOpenedAt(performance.now());
      setPanelPosition(position);
      pasteAsPayloadRef.current = undefined;
      const { selection } = editor;

      if (!selection) return;
      startSelection.current = editor.selection;
      endSelection.current = editor.selection;
    },
    [editor]
  );

  // Opens a panel from a menu, such as the slash menu's "Link to page": no trigger was typed.
  const openPanel = useCallback(
    (panel: PanelType, position: { top: number; left: number }) => showPanel(panel, position),
    [showPanel]
  );

  const isSlashPanelBlocked = useCallback(
    (selection: BaseRange) => {
      const inNonPanelBlock = Editor.above(editor, {
        at: selection,
        match: (n) =>
          !Editor.isEditor(n) &&
          Element.isElement(n) &&
          (SOFT_BREAK_TYPES.includes(n.type as BlockType) ||
            n.type === BlockType.AIMeetingTranscriptionBlock ||
            n.type === BlockType.AIMeetingSpeakerBlock),
      });

      return Boolean(inNonPanelBlock) || isCodeSelection(editor);
    },
    [editor]
  );

  const openTriggerPanel = useCallback(
    (panelType: PanelType, trigger: PanelTrigger) => {
      const { selection } = editor;
      const triggerLength = trigger.length;

      if (!selection || isCodeSelection(editor)) return;
      if (!isTriggerEnabled(panelType)) return;
      // Trigger characters in typed URLs and unfinished equations belong to the text.
      // Opening a picker here intercepts Enter even after Markdown converts the link.
      if (Editor.hasPath(editor, selection.anchor.path)) {
        const [leaf] = Editor.node(editor, selection.anchor.path);

        if (Text.isText(leaf)) {
          const before = leaf.text.slice(0, selection.anchor.offset);

          if (/\bhttps?:\/\S*$/i.test(before)) return;
          if (inlineEquations && (leaf.formula !== undefined || /(?:^|[^\\$])\${1,2}[^$\n]*$/.test(before))) return;
        }
      }

      if (triggerAtWordStart && triggerLength === 1) {
        // The character before the trigger, which may sit in the previous
        // text run (e.g. right after bold text).
        const triggerStart = Editor.before(editor, selection.anchor, { unit: 'character' });
        const previous = triggerStart && Editor.before(editor, triggerStart, { unit: 'character' });
        const before = previous ? editor.string({ anchor: previous, focus: triggerStart }) : '';

        if (before && !/\s/.test(before)) return;
      }

      if (panelType === PanelType.Slash && isSlashPanelBlocked(selection)) return;

      const position = getPanelPosition(editor, selection);

      if (!position) return;

      showPanel(panelType, position, trigger);
      startSelection.current = {
        anchor: {
          path: selection.anchor.path,
          offset: Math.max(0, selection.anchor.offset - triggerLength),
        },
        focus: selection.focus,
      };
      endSelection.current = editor.selection;
    },
    [editor, inlineEquations, isSlashPanelBlocked, isTriggerEnabled, showPanel, triggerAtWordStart]
  );

  useEffect(() => {
    const slateDom = ReactEditor.toDOMNode(editor, editor);
    const handlePasteAsMenu = (event: Event) => {
      const detail = (event as CustomEvent<PasteAsMenuPayload>).detail;

      if (!detail) return;

      const rect = detail.position ?? getRangeRect();

      if (!rect) return;

      pasteAsPayloadRef.current = detail;
      setActivePanel(PanelType.PasteAs);
      setActiveTrigger(undefined);
      setPanelOpenedAt(performance.now());
      setPanelPosition({ top: rect.top, left: rect.left });
      setSearchText('');
      startSelection.current = detail.range;
      endSelection.current = detail.range;
    };

    slateDom.addEventListener(PASTE_AS_MENU_EVENT, handlePasteAsMenu);

    return () => {
      slateDom.removeEventListener(PASTE_AS_MENU_EVENT, handlePasteAsMenu);
    };
  }, [editor]);

  const isPanelOpen = useCallback(
    (panel: PanelType) => {
      return activePanel === panel;
    },
    [activePanel]
  );

  const getPasteAsPayload = useCallback(() => {
    return pasteAsPayloadRef.current;
  }, []);

  useEffect(() => {
    const { insertText } = editor;

    // iPad Safari can deliver keydown before text input. Anchor the search after Slate inserts the trigger.
    editor.insertText = (text: string, options?: TextInsertTextOptions) => {
      insertText(text, options);
      const { selection } = editor;

      if (!selection) return;
      if (openRef.current) return;

      if (isPanelTriggerCharacter(text)) {
        openTriggerPanel(panelTypeByTrigger[text], text);
        return;
      }

      const rangeText = editor.string({
        anchor: {
          path: selection.anchor.path,
          offset: selection.anchor.offset - 2,
        },
        focus: selection.focus,
      });

      if (rangeText === '[[') {
        openTriggerPanel(PanelType.PageReference, '[[');
      }
    };

    return () => {
      editor.insertText = insertText;
    };
  }, [editor, openTriggerPanel]);

  useEffect(() => {
    const { onChange } = editor;

    editor.onChange = () => {
      onChange();
      if (!openRef.current) return;
      if (activePanelRef.current === PanelType.PasteAs) return;
      const { selection } = editor;
      let start = startSelection.current?.focus;

      if (!selection) return;

      if (!start) {
        startSelection.current = selection;
        start = selection.anchor;
      }

      const text = editor.string({
        anchor: start,
        focus: selection.focus,
      });

      if (transientMentionSearch && activePanelRef.current === PanelType.Mention) {
        // Never extend the range Escape will delete into pre-existing text
        // when a user moves the caret past the query.
        const moved =
          editor.operations.every((op) => op.type === 'set_selection') &&
          endSelection.current &&
          !Point.equals(selection.focus, endSelection.current.focus);

        if (moved || /^\s/.test(text)) {
          closePanel();
          return;
        }
      }

      if (Point.isBefore(selection.anchor, start)) {
        closePanel();
        return;
      }

      endSelection.current = selection;

      setSearchText(text.trim());
    };

    return () => {
      editor.onChange = onChange;
    };
  }, [editor, closePanel, transientMentionSearch]);

  useEffect(() => {
    const slateDom = ReactEditor.toDOMNode(editor, editor);
    const handleKeyDown = (e: KeyboardEvent) => {
      const { key } = e;
      const target = e.target;

      if (!openRef.current || !(target instanceof Node) || !ReactEditor.hasEditableTarget(editor, target)) return;

      switch (key) {
        case 'Escape':
          if (activePanelRef.current === PanelType.PasteAs) return;
          e.stopPropagation();
          closePanel();
          break;
        case 'Backspace': {
          const { selection } = editor;

          if (!selection || !startSelection.current) return;
          const text = editor.string({
            anchor: startSelection.current.focus,
            focus: selection?.focus,
          });

          if (text === '') {
            closePanel();
          }

          break;
        }

        default:
          break;
      }
    };

    slateDom.addEventListener('keydown', handleKeyDown, true);

    return () => {
      slateDom.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [closePanel, editor]);

  useEffect(() => {
    const handleDocumentKeyDown = (e: KeyboardEvent) => {
      // Paste as applies the default format on dismissal.
      if (e.key !== 'Escape' || !openRef.current || activePanelRef.current === PanelType.PasteAs) return;

      e.stopPropagation();
      e.preventDefault();
      if (transientMentionSearch && activePanelRef.current === PanelType.Mention && !e.isComposing) {
        removeContent();
      }

      closePanel();
    };

    document.addEventListener('keydown', handleDocumentKeyDown, true);

    return () => {
      document.removeEventListener('keydown', handleDocumentKeyDown, true);
    };
  }, [closePanel, removeContent, transientMentionSearch]);

  const contextValue = useMemo(
    () => ({
      activePanel,
      activeTrigger,
      panelOpenedAt,
      setActivePanel,
      closePanel,
      openPanel,
      isPanelOpen,
      panelPosition,
      searchText,
      removeContent,
      getPasteAsPayload,
    }),
    [
      activePanel,
      activeTrigger,
      panelOpenedAt,
      closePanel,
      openPanel,
      isPanelOpen,
      panelPosition,
      searchText,
      removeContent,
      getPasteAsPayload,
    ]
  );

  return (
    <PanelContext.Provider value={contextValue}>
      {children}
    </PanelContext.Provider>
  );
};
