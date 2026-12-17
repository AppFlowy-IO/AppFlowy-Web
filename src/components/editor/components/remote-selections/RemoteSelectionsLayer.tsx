import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Editor, Range, Text } from 'slate';
import { ReactEditor } from 'slate-react';

import { useRemoteSelectionsSelector } from '@/application/awareness/selector';
import { useEditorContext } from '@/components/editor/EditorContext';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { renderColor } from '@/utils/color';

interface SelectionRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface RemoteSelectionPosition {
  uid: number;
  deviceId: string;
  name: string;
  cursorColor: string;
  selectionColor: string;
  isCollapsed: boolean;
  selectionRects: SelectionRect[];
  anchorPosition: { x: number; y: number; height: number };
}

interface RemoteSelectionsLayerProps {
  editor: Editor;
}

export const RemoteSelectionsLayer: React.FC<RemoteSelectionsLayerProps> = ({ editor }) => {
  const { awareness } = useEditorContext();
  const remoteSelections = useRemoteSelectionsSelector(awareness);

  const [selectionPositions, setSelectionPositions] = useState<RemoteSelectionPosition[]>([]);
  const hasRemoteSelections = remoteSelections.some((selection) => selection.baseRange);
  const scheduleMeasurementRef = useRef<() => void>();

  const calculateSelectionPositions = useCallback((): RemoteSelectionPosition[] => {
    if (!editor) {
      return [];
    }

    const positions: RemoteSelectionPosition[] = [];

    for (const selection of remoteSelections) {
      if (!selection.baseRange?.anchor || !selection.baseRange?.focus) {
        continue;
      }

      try {
        const { anchor, focus } = selection.baseRange;

        // Validate if the path exists
        if (!Editor.hasPath(editor, anchor.path) || !Editor.hasPath(editor, focus.path)) {
          console.warn(`Invalid path for selection ${selection.name}:`, { anchor: anchor.path, focus: focus.path });
          continue;
        }

        // Validate if the offset is valid
        const [anchorNode] = editor.node(anchor.path);
        const [focusNode] = editor.node(focus.path);

        const anchorNodeText = Text.isText(anchorNode) ? anchorNode.text : editor.string(anchor.path);
        const focusNodeText = Text.isText(focusNode) ? focusNode.text : editor.string(focus.path);

        if (anchor.offset > anchorNodeText.length || focus.offset > focusNodeText.length) {
          console.warn(`Invalid offset for selection ${selection.name}:`, {
            anchor: { offset: anchor.offset, maxLength: anchorNodeText.length },
            focus: { offset: focus.offset, maxLength: focusNodeText.length },
          });
          continue;
        }

        // Determine if it's a collapsed selection (cursor)
        const isCollapsed = Range.isCollapsed(selection.baseRange);

        // Calculate the starting position of the selection (anchor)
        const anchorDomPoint = ReactEditor.toDOMPoint(editor, anchor);
        const anchorRange = document.createRange();

        anchorRange.setStart(anchorDomPoint[0], anchorDomPoint[1]);
        anchorRange.collapse(true);

        const anchorRect = anchorRange.getBoundingClientRect();
        const editorElement = ReactEditor.toDOMNode(editor, editor);
        const editorRect = editorElement.getBoundingClientRect();

        const anchorPosition = {
          x: anchorRect.left - editorRect.left,
          y: anchorRect.top - editorRect.top,
          height: anchorRect.height,
        };

        // Check if cursor is inside a scroll container (e.g., table) and
        // skip if it's scrolled out of the visible area
        const anchorDomNode = anchorDomPoint[0].parentElement;
        const scrollParent = anchorDomNode?.closest('.simple-table-scroll-container');

        if (scrollParent) {
          const scrollRect = scrollParent.getBoundingClientRect();

          // If the cursor is outside the scroll container's visible bounds, skip it
          if (
            anchorRect.left < scrollRect.left - 10 ||
            anchorRect.right > scrollRect.right + 10 ||
            anchorRect.top < scrollRect.top - 10 ||
            anchorRect.bottom > scrollRect.bottom + 10
          ) {
            continue;
          }
        }

        // Get the background rectangles of the selection (only needed when not collapsed)
        let selectionRects: SelectionRect[] = [];

        if (!isCollapsed) {
          const slateRange = { anchor, focus };
          const domRange = ReactEditor.toDOMRange(editor, slateRange);
          // filter out single line selections (we need to show the actual text range, not the full line width)
          const clientRects = Array.from(domRange.getClientRects()).filter((rect) => rect.height !== 24);

          selectionRects = clientRects.map((rect) => ({
            x: rect.left - editorRect.left,
            y: rect.top - editorRect.top,
            width: rect.width,
            height: rect.height,
          }));
        }

        // Check if it's within the viewport
        const isInViewport = anchorPosition.y > -100 && anchorPosition.y < editorRect.height + 100;

        if (isInViewport) {
          positions.push({
            uid: selection.uid,
            name: selection.name,
            deviceId: selection.deviceId,
            cursorColor: selection.cursorColor,
            selectionColor: selection.selectionColor,
            isCollapsed,
            selectionRects,
            anchorPosition,
          });
        }
      } catch (error) {
        console.warn(`Failed to calculate position for selection ${selection.name}:`, error);
        continue;
      }
    }

    return positions;
  }, [remoteSelections, editor]);

  const calculateRef = useRef(calculateSelectionPositions);

  useLayoutEffect(() => {
    calculateRef.current = calculateSelectionPositions;
    scheduleMeasurementRef.current?.();
  }, [calculateSelectionPositions]);

  useEffect(() => {
    if (!hasRemoteSelections) {
      setSelectionPositions((previous) => (previous.length ? [] : previous));
      return;
    }

    const element = ReactEditor.toDOMNode(editor, editor);
    let frame: number | undefined;
    let disposed = false;
    const schedule = () => {
      if (disposed || frame !== undefined) return;
      frame = requestAnimationFrame(() => {
        frame = undefined;
        setSelectionPositions(calculateRef.current());
      });
    };

    // Remote awareness can stay unchanged while local content, images or a
    // narrower viewport move the corresponding DOM ranges. Observe only while
    // there are peer ranges, and share one measurement frame across signals.
    scheduleMeasurementRef.current = schedule;
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    const mutationObserver = new MutationObserver(schedule);

    resizeObserver?.observe(element);
    mutationObserver.observe(element, { childList: true, characterData: true, subtree: true });
    element.addEventListener('load', schedule, true);
    element.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      disposed = true;
      scheduleMeasurementRef.current = undefined;
      if (frame !== undefined) cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      mutationObserver.disconnect();
      element.removeEventListener('load', schedule, true);
      element.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [editor, hasRemoteSelections]);

  return (
    <>
      {selectionPositions.map((selection) => (
        <RemoteSelectionRenderer key={`${selection.uid}-${selection.deviceId}`} {...selection} />
      ))}
    </>
  );
};

const RemoteSelectionRenderer: React.FC<RemoteSelectionPosition> = ({
  uid,
  name,
  cursorColor,
  selectionColor,
  isCollapsed,
  selectionRects,
  anchorPosition,
}) => {
  return (
    <>
      {/* Range */}
      {!isCollapsed &&
        selectionRects.map((rect, index) => (
          <div
            key={`selection-${uid}-${index}`}
            style={{
              position: 'absolute',
              left: rect.x,
              top: rect.y,
              width: rect.width,
              height: rect.height,
              backgroundColor: renderColor(selectionColor),
            }}
          />
        ))}

      {/* Cursor */}
      {isCollapsed && (
        <div
          className='animate-blink'
          style={{
            position: 'absolute',
            left: anchorPosition.x - 1,
            top: anchorPosition.y,
            width: '2px',
            height: anchorPosition.height,
            backgroundColor: renderColor(cursorColor),
            borderRadius: '1px',
            zIndex: 3,
          }}
        />
      )}

      {/* Only the cap receives pointer events so clicking the text still places the local caret. */}
      {name && (
        <Tooltip delayDuration={350} disableHoverableContent>
          <TooltipTrigger asChild>
            <span
              role='img'
              aria-label={name}
              tabIndex={0}
              onMouseDown={(event) => event.preventDefault()}
              className='pointer-events-auto absolute z-[3] h-2 w-2 -translate-x-1/2 -translate-y-full rounded-full'
              style={{ left: anchorPosition.x, top: anchorPosition.y, backgroundColor: renderColor(cursorColor) }}
            />
          </TooltipTrigger>
          <TooltipContent
            side='top'
            align='start'
            alignOffset={4}
            collisionPadding={8}
            className='pointer-events-none max-w-[calc(100vw-1rem)] text-text-primary'
            style={{
              backgroundColor: renderColor(cursorColor),
              borderRadius: 4,
              boxShadow: 'none',
              fontSize: 12,
              fontWeight: 500,
              lineHeight: '18px',
              padding: '3px 8px',
            }}
          >
            {name}
          </TooltipContent>
        </Tooltip>
      )}
    </>
  );
};
