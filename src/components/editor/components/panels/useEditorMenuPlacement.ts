import { autoUpdate } from '@floating-ui/react';
import isEqual from 'lodash-es/isEqual';
import { useLayoutEffect, useState } from 'react';
import { ReactEditor } from 'slate-react';

import { calculateOptimalOrigins } from '@/components/_shared/popover';
import { getRangeRect } from '@/components/editor/components/toolbar/selection-toolbar/utils';

import type { PopoverOrigin } from '@mui/material/Popover/Popover';

type Position = { top: number; left: number };

// MUI shifts an oversized popover back over the caret. Fit its scroll area on one side of the line.
export function editorMenuPlacement(position: Position, width: number, height: number, lineHeight = 0) {
  const margin = 16;
  const gap = 4;
  const lineOffset = Math.max(30, Math.ceil(lineHeight) + gap);
  const above = position.top - gap - margin;
  const below = window.innerHeight - position.top - lineOffset - margin;
  const openAbove = below < height && above > below;
  const { transformOrigin } = calculateOptimalOrigins(position, width, height, undefined, margin);

  return {
    position: openAbove ? { ...position, top: position.top - gap } : position,
    transformOrigin: { ...transformOrigin, vertical: openAbove ? 'bottom' : -lineOffset } as PopoverOrigin,
    maxHeight: Math.max(0, Math.floor(Math.min(height, openAbove ? above : below))),
  };
}

export function useEditorMenuPlacement({
  editor, menu, origin, open, fromCaret, width, height,
}: {
  editor: ReactEditor;
  menu: HTMLDivElement | null;
  origin?: Position;
  open: boolean;
  fromCaret: boolean;
  width: number;
  height: number;
}) {
  const [placement, setPlacement] = useState<ReturnType<typeof editorMenuPlacement>>();

  useLayoutEffect(() => {
    if (!open) return;
    if (!menu || !origin) {
      setPlacement(origin ? editorMenuPlacement(origin, width, height) : undefined);
      return;
    }

    // Typing the trigger can remove a template prompt. Measure the new line once, then
    // follow block movement from scrolling or banners without following each keystroke.
    const root = ReactEditor.toDOMNode(editor, editor);
    const block = root.ownerDocument.getSelection()?.anchorNode?.parentElement?.closest('[data-block-type]');
    const reference = block && root.contains(block) ? block : root;
    const initial = reference.getBoundingClientRect();
    const line = fromCaret && reference !== root ? getRangeRect() : null;

    return autoUpdate(reference, menu, () => {
      const rect = reference.getBoundingClientRect();
      const top = (line?.top ?? origin.top) + rect.top - initial.top;
      const left = origin.left + rect.left - initial.left;
      const next = editorMenuPlacement({ top, left }, width, height, line?.height);

      setPlacement((prev) => (isEqual(prev, next) ? prev : next));
    });
  }, [editor, fromCaret, height, menu, open, origin, width]);

  return placement;
}
