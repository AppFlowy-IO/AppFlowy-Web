import { debounce } from 'lodash-es';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Range } from 'slate';
import { ReactEditor } from 'slate-react';

const openLinkMenus = new WeakMap<HTMLElement, () => void>();

// Tab indents a block in the document. The standard context-menu shortcut
// opens the link under the editing caret without changing that behavior.
export function openLinkPreviewAtCaret(editor: ReactEditor): boolean {
  if (!editor.selection || !Range.isCollapsed(editor.selection) || !ReactEditor.hasRange(editor, editor.selection)) return false;
  const [text] = editor.leaf(editor.selection.anchor);

  if (!text.href && !text.mention?.url) return false;
  const trigger = ReactEditor.toDOMNode(editor, text).querySelector<HTMLElement>('[aria-haspopup="dialog"]');
  const open = trigger && openLinkMenus.get(trigger);

  if (!open) return false;
  open();
  return true;
}

export function useLinkPreviewPopover(showDelay: number, hideDelay: number) {
  const [mode, setMode] = useState<'hover' | 'keyboard'>();
  const pendingKeyboardFocus = useRef(false);
  const trigger = useRef<HTMLSpanElement | null>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const show = useMemo(() => debounce(() => setMode((current) => current ?? 'hover'), showDelay), [showDelay]);
  const hide = useMemo(
    () => debounce(() => setMode((current) => current === 'hover' ? undefined : current), hideDelay),
    [hideDelay]
  );

  useEffect(() => () => {
    show.cancel();
    hide.cancel();
  }, [show, hide]);

  useLayoutEffect(() => {
    if (mode || !restoreFocus.current) return;
    restoreFocus.current.focus({ preventScroll: true });
    restoreFocus.current = null;
  }, [mode]);

  const panelRef = useCallback((panel: HTMLElement | null) => {
    if (panel && mode === 'keyboard' && pendingKeyboardFocus.current) {
      pendingKeyboardFocus.current = false;
      (panel.querySelector<HTMLElement>('button, summary') ?? panel).focus({ preventScroll: true });
    }
  }, [mode]);

  const openFromKeyboard = useCallback(() => {
    show.cancel();
    hide.cancel();
    pendingKeyboardFocus.current = true;
    setMode('keyboard');
  }, [hide, show]);

  const triggerRef = useCallback((element: HTMLSpanElement | null) => {
    if (trigger.current) openLinkMenus.delete(trigger.current);
    trigger.current = element;
    if (element) openLinkMenus.set(element, openFromKeyboard);
  }, [openFromKeyboard]);

  const close = (trigger?: HTMLElement | null) => {
    show.cancel();
    hide.cancel();
    pendingKeyboardFocus.current = false;
    restoreFocus.current = trigger ?? null;
    setMode(undefined);
  };

  return {
    open: !!mode,
    keyboard: mode === 'keyboard',
    show, hide, openFromKeyboard, close,
    panelRef, trigger, triggerRef,
  };
}
