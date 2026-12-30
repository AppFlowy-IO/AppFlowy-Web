import { useCallback, useEffect, useLayoutEffect, useMemo } from 'react';
import { Editor, Node, Path, Range } from 'slate';
import { ReactEditor, useSlateSelector, useSlateStatic } from 'slate-react';

import { coversEntireTable, mergedTextRanges, tableRange } from '@/application/slate-yjs/utils/simple-table-range';
import { SimpleTableCellBlockNode, SimpleTableNode } from '@/components/editor/editor.type';
import { createHotkey, HOT_KEY_NAME, isNativeCharacterSelection } from '@/utils/hotkeys';

import { isSimpleTableCellNode } from './simple-table.utils';
import {
  handleArrowDown,
  handleArrowLeft,
  handleArrowRight,
  handleArrowUp,
  handleShiftTab,
  handleTab,
  isBelowFirstLine,
  resetTableEntry,
} from './SimpleTable.keyboard';
import { isBlankTableCell, mergedTableCells } from './SimpleTable.merge';

type TableSelection = {
  range: Range;
  table: SimpleTableNode;
  merged: boolean;
  entireTable: boolean;
  partOfCell: boolean;
} | 'intersection' | null;

// Moving within a leaf only changes highlights when all text of the table or of a merged cell gets selected.
function sameTableSelection(a: TableSelection, b: TableSelection) {
  if (!a || !b || a === 'intersection' || b === 'intersection') return a === b;
  // Editable writes the browser selection whenever the page is rendered, also for an edit outside the table.
  // The correction for merged cells must follow each time.
  if (a.merged && b.merged) return false;
  return (
    a.table === b.table &&
    a.entireTable === b.entireTable &&
    a.partOfCell === b.partOfCell &&
    Path.equals(a.range.anchor.path, b.range.anchor.path) &&
    Path.equals(a.range.focus.path, b.range.focus.path)
  );
}

export function useSimpleTable(node: SimpleTableNode, readOnly: boolean, selectedRange?: string[][]) {
  const editor = useSlateStatic();
  const selection = useSlateSelector(
    useCallback((): TableSelection => {
      const range = editor.selection;

      if (!range) return null;
      // A change above the table moves it, and its rendered path is old until the page is rendered again.
      const path =
        Path.levels(range.anchor.path).find(
          (level) => Node.has(editor, level) && (Node.get(editor, level) as SimpleTableNode).blockId === node.blockId
        ) ?? ReactEditor.findPath(editor, node);
      const [start, end] = Range.edges(range);

      if (Path.compare(end.path, path) < 0 || Path.compare(start.path, path) > 0) return null;
      if (!Path.isAncestor(path, start.path) || !Path.isAncestor(path, end.path)) return 'intersection';
      const merged = !Path.equals(start.path, end.path) && mergedTableCells(node).size > 0;

      return {
        range,
        table: node,
        merged,
        entireTable: merged && coversEntireTable(editor, path, start, end),
        partOfCell: merged && !!mergedTextRanges(editor, range),
      };
    }, [editor, node]),
    sameTableSelection
  );
  const active = !readOnly && !!selection && selection !== 'intersection';

  useLayoutEffect(() => {
    if (!active || !mergedTableCells(node).size || !ReactEditor.isFocused(editor)) return;
    const range = editor.selection;

    if (!range || Path.equals(range.anchor.path, range.focus.path) || !ReactEditor.hasRange(editor, range)) return;
    // A member below the anchor can precede the next cell in the DOM but
    // follow it in Slate. Building a DOM Range in Slate order would collapse
    // that drag. Set both endpoints directly before Editable synchronizes it.
    try {
      const [anchor, start] = ReactEditor.toDOMPoint(editor, range.anchor);
      const [focus, end] = ReactEditor.toDOMPoint(editor, range.focus);

      if (!anchor.isConnected || !focus.isConnected) return;
      const backward = Boolean(anchor.compareDocumentPosition(focus) & window.Node.DOCUMENT_POSITION_PRECEDING);

      if (backward !== Range.isBackward(range)) {
        anchor.ownerDocument?.getSelection()?.setBaseAndExtent(anchor, start, focus, end);
      }
    } catch {
      // A remote edit can remove a portal before Slate updates the selection.
    }
  }, [active, editor, node, selection]);
  const activeBlankMember = useMemo(() => {
    if (!active || !Range.isCollapsed(selection.range) || !mergedTableCells(node).size) return;
    const point = selection.range.anchor;

    if (!Node.has(editor, point.path)) return;
    const cell = Editor.above<SimpleTableCellBlockNode>(editor, { at: point, match: isSimpleTableCellNode })?.[0];

    return cell && isBlankTableCell(cell) ? cell.blockId : undefined;
  }, [active, selection, editor, node]);
  const highlights = useMemo(() => {
    const classesByCellId = new Map<string, string>();

    // Cell actions releases Slate's text selection but still owns the merge rectangle.
    const rows = selectedRange ?? (selection && selection !== 'intersection'
      ? tableRange(editor, selection.range, true)?.map(row => row.map(({ node }) => node.blockId))
      : undefined);

    if (!rows) return classesByCellId;
    const multi = rows.length > 1 || rows[0]?.length > 1;
    const spans = mergedTableCells(node);

    rows.forEach((row, r) =>
      row.forEach((id, c) => {
        if (!id) return;
        const span = spans.get(id);

        // Only the anchor paints the far edges of a merged cell.
        const anchor = span?.anchor === id ? span : undefined;

        classesByCellId.set(
          id,
          [
            'simple-table-cell-selected',
            multi && 'range-cell',
            r === 0 && 'sel-top',
            r + (anchor?.rows ?? 1) >= rows.length && 'sel-bottom',
            c === 0 && 'sel-left',
            c + (anchor?.columns ?? 1) >= row.length && 'sel-right',
          ]
            .filter(Boolean)
            .join(' ')
        );
      })
    );

    return classesByCellId;
  }, [editor, node, selection, selectedRange]);

  useEffect(() => {
    if (!active) return;
    const editorDom = ReactEditor.toDOMNode(editor, editor);

    const handleKeydown = (event: KeyboardEvent) => {
      if (event.isComposing || ReactEditor.isComposing(editor) || isNativeCharacterSelection(event)) return;
      // This native listener runs before React's shortcut handler. Home/End
      // can have moved the browser caret before Slate sees selectionchange.
      const isArrow = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key);
      const dom = isArrow ? editorDom.ownerDocument.getSelection() : null;
      const range = dom?.isCollapsed && dom.anchorNode && editorDom.contains(dom.anchorNode)
        ? ReactEditor.toSlateRange(editor, dom, { exactMatch: false, suppressThrow: true })
        : null;

      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        if (range && editor.selection && Range.isCollapsed(editor.selection) &&
            Path.equals(range.anchor.path, editor.selection.anchor.path) && !Range.equals(range, editor.selection)) {
          editor.select(range);
        }
      }

      switch (true) {
        case createHotkey(HOT_KEY_NAME.UP)(event): {
          if (handleArrowUp(editor, range?.anchor)) {
            event.stopPropagation();
            event.preventDefault();
          } else if (isBelowFirstLine(editor, range?.anchor)) {
            event.stopPropagation();
          }

          break;
        }

        case createHotkey(HOT_KEY_NAME.DOWN)(event): {
          if (handleArrowDown(editor, range?.anchor)) {
            event.stopPropagation();
            event.preventDefault();
          }

          break;
        }

        case createHotkey(HOT_KEY_NAME.LEFT)(event): {
          if (handleArrowLeft(editor)) {
            event.stopPropagation();
            event.preventDefault();
          }

          break;
        }

        case createHotkey(HOT_KEY_NAME.RIGHT)(event): {
          if (handleArrowRight(editor)) {
            event.stopPropagation();
            event.preventDefault();
          }

          break;
        }

        case createHotkey(HOT_KEY_NAME.INDENT_BLOCK)(event): {
          if (handleTab(editor)) {
            event.stopPropagation();
            event.preventDefault();
          }

          break;
        }

        case createHotkey(HOT_KEY_NAME.OUTDENT_BLOCK)(event): {
          if (handleShiftTab(editor)) {
            event.stopPropagation();
            event.preventDefault();
          }

          break;
        }
      }
    };

    const resetEntry = (event: PointerEvent) => resetTableEntry(editor, event.target);

    editorDom.addEventListener('pointerdown', resetEntry, true);
    editorDom.addEventListener('keydown', handleKeydown);

    return () => {
      resetTableEntry(editor);
      editorDom.removeEventListener('pointerdown', resetEntry, true);
      editorDom.removeEventListener('keydown', handleKeydown);
    };
  }, [editor, active]);

  return { isIntersection: selection === 'intersection', highlights, activeBlankMember };
}
