import { Editor, Element, Node, Range, Text } from 'slate';
import { ReactEditor } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { isEmbedBlockTypes, TEXT_BLOCK_TYPES } from '@/application/slate-yjs/command/const';
import { getBlockEntry } from '@/application/slate-yjs/utils/editor';
import { fragmentOfCell } from '@/application/slate-yjs/utils/simple-table-range';
import { BlockType, YjsEditorKey } from '@/application/types';
import { stripInlineCommentIds } from '@/components/editor/clipboard/inline-comment-metadata';
import { mathFragmentText } from '@/components/editor/clipboard/math-equation';
import { extractTSVFromTableFragment } from '@/components/editor/clipboard/table-fragment';
import { isSimpleTableCellNode } from '@/components/editor/components/blocks/simple-table/simple-table.utils';
import { markSubpageClipboard } from '@/components/editor/subpage/subpage-operations';

export const clipboardFormatKey = 'x-appflowy-fragment';

function setCopiedFragmentData(
  editor: ReactEditor,
  setFragmentData: ReactEditor['setFragmentData'],
  data: Pick<DataTransfer, 'getData' | 'setData'>,
  fragment: Node[]
) {
  const getFragment = editor.getFragment;

  // Slate reads this fragment for both the custom MIME data and its HTML attribute.
  editor.getFragment = () => fragment;
  try {
    setFragmentData(data as DataTransfer);
  } finally {
    editor.getFragment = getFragment;
  }
}

function unwrapUnselectedTextBlockAncestors(nodes: Node[]): Node[] {
  return nodes.flatMap((node) => {
    if (!Element.isElement(node)) return [node];

    const children = unwrapUnselectedTextBlockAncestors(node.children);
    const hasOwnText = node.children.some(
      (child) => Text.isText(child) || (Element.isElement(child) && child.type === YjsEditorKey.text)
    );

    // Slate keeps ancestors of selected descendants, but removes their unselected
    // text wrappers. Unwrap those ancestors before paste can turn them into empty
    // headings/lists. A selected empty wrapper still counts as content. Table
    // cells intentionally have no text wrapper and must retain their structure.
    if (
      TEXT_BLOCK_TYPES.includes(node.type as BlockType) &&
      node.type !== BlockType.SimpleTableCellBlock &&
      !hasOwnText
    ) {
      return children;
    }

    return [{ ...node, children }];
  });
}

/** What is selected in one table cell is copied like the content of a page. Only several cells are a table. */
function getSelectedFragment(editor: ReactEditor, selection: Range): Node[] {
  const cell = Editor.above<Element>(editor, { at: selection, match: isSimpleTableCellNode });

  return cell ? fragmentOfCell(cell, selection) : editor.getFragment();
}

export const withCopy = (editor: ReactEditor) => {
  const { setFragmentData } = editor;

  editor.setFragmentData = (data: Pick<DataTransfer, 'getData' | 'setData'>, origin) => {
    const { selection } = editor;

    if (!selection) {
      return;
    }

    if (Range.isCollapsed(selection)) {
      const entry = getBlockEntry(editor as YjsEditor);

      if (!entry) return;

      const [node] = entry;

      if (node && isEmbedBlockTypes(node.type as BlockType)) {
        const fragment = markSubpageClipboard(
          stripInlineCommentIds(getSelectedFragment(editor, selection)),
          origin === 'cut'
        );
        const string = JSON.stringify(fragment);
        const encoded = window.btoa(encodeURIComponent(string));

        data.setData(`application/${clipboardFormatKey}`, encoded);
        const mathText = mathFragmentText(fragment);

        if (mathText !== null) data.setData('text/plain', mathText);
      }

      return;
    }

    const fragment = markSubpageClipboard(
      stripInlineCommentIds(unwrapUnselectedTextBlockAncestors(getSelectedFragment(editor, selection))),
      origin === 'cut'
    );
    const tsvText = fragmentToTSV(fragment);

    setCopiedFragmentData(editor, setFragmentData, data, fragment);

    if (tsvText !== null) {
      // Override the plain text with tab-separated values
      data.setData('text/plain', tsvText);
    } else {
      const mathText = mathFragmentText(fragment);

      if (mathText !== null) data.setData('text/plain', mathText);
    }
  };

  return editor;
};

/**
 * If a fragment contains table cell content, convert to TSV format.
 * Returns null if the fragment doesn't contain table cells.
 *
 * Handles these cases:
 * 1. Fragment is [SimpleTableCellBlock, SimpleTableCellBlock, ...] — cells from same row
 * 2. Fragment is [SimpleTableRowBlock, ...] — full rows
 * 3. Fragment contains text nodes from different cells
 */
function fragmentToTSV(fragment: Node[]): string | null {
  if (fragment.length === 0) return null;

  // Case 1: Fragment contains SimpleTableCellBlock nodes directly
  const allCells = fragment.every((n) => Element.isElement(n) && n.type === BlockType.SimpleTableCellBlock);

  if (allCells && fragment.length > 1) {
    const texts = fragment.map((n) => Node.string(n));

    return texts.join('\t');
  }

  // Rows and whole tables in mixed selections use the same projection as
  // a paste into an existing grid.
  const tableTypes: string[] = [
    BlockType.SimpleTableBlock,
    BlockType.SimpleTableRowBlock,
    BlockType.SimpleTableCellBlock,
  ];
  const hasTableContent = fragment.some((n) => Element.isElement(n) && tableTypes.includes(n.type as string));

  return hasTableContent ? extractTSVFromTableFragment(fragment) : null;
}
