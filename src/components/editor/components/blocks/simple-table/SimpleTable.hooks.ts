import { useCallback, useEffect, useMemo } from 'react';
import { Path, Range } from 'slate';
import { ReactEditor, useSlateSelector, useSlateStatic } from 'slate-react';

import { tableRange } from '@/application/slate-yjs/utils/simple-table-range';
import { SimpleTableNode } from '@/components/editor/editor.type';
import { createHotkey, HOT_KEY_NAME } from '@/utils/hotkeys';

import {
  handleArrowDown,
  handleArrowLeft,
  handleArrowRight,
  handleArrowUp,
  handleShiftTab,
  handleTab,
} from './SimpleTable.keyboard';

type TableSelection = { range: Range; table: SimpleTableNode } | 'intersection' | null;

// Highlights depend on the endpoint paths, never the caret offsets inside a text leaf.
function sameTableSelection(a: TableSelection, b: TableSelection) {
  if (!a || !b || a === 'intersection' || b === 'intersection') return a === b;
  return (
    a.table === b.table &&
    Path.equals(a.range.anchor.path, b.range.anchor.path) &&
    Path.equals(a.range.focus.path, b.range.focus.path)
  );
}

export function useSimpleTable(node: SimpleTableNode, readOnly: boolean) {
  const editor = useSlateStatic();
  const selection = useSlateSelector(
    useCallback((): TableSelection => {
      const range = editor.selection;

      if (!range) return null;
      const path = ReactEditor.findPath(editor, node);
      const [start, end] = Range.edges(range);

      if (Path.compare(end.path, path) < 0 || Path.compare(start.path, path) > 0) return null;
      return Path.isAncestor(path, start.path) && Path.isAncestor(path, end.path)
        ? { range, table: node }
        : 'intersection';
    }, [editor, node]),
    sameTableSelection
  );
  const active = !readOnly && !!selection && selection !== 'intersection';
  const highlights = useMemo(() => {
    const classesByCellId = new Map<string, string>();

    if (!selection || selection === 'intersection') return classesByCellId;
    const rows = tableRange(editor, selection.range, true) ?? [];
    const multi = rows.length > 1 || rows[0]?.length > 1;

    rows.forEach((row, r) =>
      row.forEach(({ node: cell }, c) => {
        if (!cell.blockId) return;
        classesByCellId.set(
          cell.blockId,
          [
            'simple-table-cell-selected',
            multi && 'range-cell',
            r === 0 && 'sel-top',
            r === rows.length - 1 && 'sel-bottom',
            c === 0 && 'sel-left',
            c === row.length - 1 && 'sel-right',
          ]
            .filter(Boolean)
            .join(' ')
        );
      })
    );

    return classesByCellId;
  }, [editor, selection]);

  useEffect(() => {
    if (!active) return;
    const editorDom = ReactEditor.toDOMNode(editor, editor);

    const handleKeydown = (event: KeyboardEvent) => {
      switch (true) {
        case createHotkey(HOT_KEY_NAME.UP)(event): {
          if (handleArrowUp(editor)) {
            event.stopPropagation();
            event.preventDefault();
          }

          break;
        }

        case createHotkey(HOT_KEY_NAME.DOWN)(event): {
          if (handleArrowDown(editor)) {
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

    editorDom.addEventListener('keydown', handleKeydown);

    return () => {
      editorDom.removeEventListener('keydown', handleKeydown);
    };
  }, [editor, active]);

  return { isIntersection: selection === 'intersection', highlights };
}
