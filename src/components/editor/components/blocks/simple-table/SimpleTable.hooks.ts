import { useEffect, useMemo } from 'react';
import { Editor, Path, Range } from 'slate';
import { ReactEditor, useSlateSelection, useSlateStatic } from 'slate-react';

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

export function useSimpleTable(node: SimpleTableNode) {
  const editor = useSlateStatic();
  const selection = useSlateSelection();
  const { inCurrentTable, isIntersection, highlights } = useMemo(() => {
    const cells = new Map<string, string>();
    const outside = { inCurrentTable: false, isIntersection: false, highlights: cells };

    if (!selection) return outside;
    const path = ReactEditor.findPath(editor, node);

    if (!Path.isAncestor(path, selection.anchor.path) || !Path.isAncestor(path, selection.focus.path)) {
      return { ...outside, isIntersection: !!Range.intersection(selection, Editor.range(editor, path)) };
    }

    const rows = tableRange(editor, selection, true) ?? [];
    const multi = rows.length > 1 || rows[0]?.length > 1;

    rows.forEach((row, r) =>
      row.forEach(({ node: cell }, c) => {
        if (!cell.blockId) return;
        cells.set(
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

    return { inCurrentTable: true, isIntersection: false, highlights: cells };
  }, [editor, node, selection]);

  useEffect(() => {
    const editorDom = ReactEditor.toDOMNode(editor, editor);

    const handleKeydown = (event: KeyboardEvent) => {
      if (!inCurrentTable) return;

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
  }, [editor, inCurrentTable]);

  return { isIntersection, highlights };
}
