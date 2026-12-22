import { useCallback, useRef } from 'react';
import { Range, type Text } from 'slate';
import { ReactEditor } from 'slate-react';

import { useHoverCard } from '@/components/_shared/hooks/useHoverCard';

const openLinkMenus = new WeakMap<HTMLElement, () => void>();

// Tab indents a block in the document. The standard context-menu shortcut
// opens the link under the editing caret without changing that behavior.
export function openLinkPreviewAtCaret(editor: ReactEditor): boolean {
  if (!editor.selection || !Range.isCollapsed(editor.selection) || !ReactEditor.hasRange(editor, editor.selection)) return false;
  const [text] = editor.leaf(editor.selection.anchor);

  if (!text.href && !text.mention?.url) return false;
  return openLinkPreviewForText(editor, text);
}

export function openLinkPreviewForText(editor: ReactEditor, text: Text): boolean {
  const trigger = ReactEditor.toDOMNode(editor, text).querySelector<HTMLElement>('[aria-haspopup="dialog"]');
  const open = trigger && openLinkMenus.get(trigger);

  if (!open) return false;
  open();
  return true;
}

/**
 * The hover card of a link in a document. Besides opening on hover and from the keyboard while the
 * link has the focus (`useHoverCard`), it opens from the editing caret (`openLinkPreviewAtCaret`):
 * `triggerRef` goes on the link, which is how the caret finds the card to open.
 */
export function useLinkPreviewPopover(showDelay: number, hideDelay: number) {
  const card = useHoverCard(showDelay, hideDelay);
  const trigger = useRef<HTMLSpanElement | null>(null);
  const { openFromKeyboard } = card;

  const triggerRef = useCallback((element: HTMLSpanElement | null) => {
    if (trigger.current) openLinkMenus.delete(trigger.current);
    trigger.current = element;
    if (element) openLinkMenus.set(element, openFromKeyboard);
  }, [openFromKeyboard]);

  return { ...card, trigger, triggerRef };
}
