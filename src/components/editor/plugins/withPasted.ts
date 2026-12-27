import { BasePoint, Editor, Path, Range, Text, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';

import { ERROR_CODE } from '@/application/constants';
import { YjsEditor } from '@/application/slate-yjs';
import { SOFT_BREAK_TYPES } from '@/application/slate-yjs/command/const';
import { EditorMarkFormat } from '@/application/slate-yjs/types';
import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import {
  getBlockEntry,
  getSharedRoot,
  getParentSimpleTableCellBlockId,
  isInsideSimpleTableCell,
} from '@/application/slate-yjs/utils/editor';
import { pasteTableCells } from '@/application/slate-yjs/utils/simple-table-operations';
import { mergedTextRanges, tableRange } from '@/application/slate-yjs/utils/simple-table-range';
import { assertDocExists, getBlock, getChildrenArray } from '@/application/slate-yjs/utils/yjs';
import { BlockType, MentionType, YjsEditorKey } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { extractAppFlowyClipboardFragment } from '@/components/editor/clipboard/appflowy-fragment';
import { stripInlineCommentIds } from '@/components/editor/clipboard/inline-comment-metadata';
import { tableTextRuns } from '@/components/editor/clipboard/table-fragment';
import { visibleTableCells } from '@/components/editor/components/blocks/simple-table/SimpleTable.merge';
import { PASTE_AS_MENU_EVENT } from '@/components/editor/components/panels/paste-as-panel/constants';
import type { PasteAsMenuPayload } from '@/components/editor/components/panels/paste-as-panel/constants';
import { getRangeRect } from '@/components/editor/components/toolbar/selection-toolbar/utils';
import { parseHTML } from '@/components/editor/parsers/html-parser';
import { parseMarkdown } from '@/components/editor/parsers/markdown-parser';
import { parsedBlockToSlateElement, parsedBlockToTextNodes } from '@/components/editor/parsers/parsed-block-to-slate';
import { parsePlainTextFragments } from '@/components/editor/parsers/paste-fragment-detectors';
import { parseTSVTable } from '@/components/editor/parsers/table-parser';
import { ParsedBlock } from '@/components/editor/parsers/types';
import { insertBlocksAtCaret } from '@/components/editor/utils/insert-blocks-at-caret';
import { detectMarkdown, detectTSV } from '@/components/editor/utils/markdown-detector';
import { getErrorMessage } from '@/utils/errors';
import { getServerInfoSnapshot } from '@/utils/server-info';
import { isSingleURLText, parseAppFlowyPageLink, processUrl, workspaceIdFromAppPathname } from '@/utils/url';

/**
 * Enhances Slate editor with improved paste handling
 * Features:
 * - AST-based HTML parsing (reliable, secure)
 * - Markdown detection and parsing
 * - Smart merge logic (context-aware)
 * - URL detection (links, videos, page refs)
 * - Table support
 */
export const withPasted = (editor: ReactEditor) => {
  /**
   * Main paste handler - processes clipboard data
   */
  editor.insertTextData = (data: DataTransfer) => {
    // Code blocks (and other soft-break types) accept only plain text.
    // Insert directly so the content goes inside the block, not below it.
    const entry = getBlockEntry(editor as YjsEditor);

    if (entry) {
      const [node] = entry;

      if (SOFT_BREAK_TYPES.includes(node.type as BlockType)) {
        const text = data.getData('text/plain');

        if (text) {
          editor.insertText(text);
          return true;
        }
      }
    }

    const html = data.getData('text/html');
    const text = data.getData('text/plain');

    // Priority 0: If pasting tabular content (TSV/multi-cell) inside a table cell,
    // fill adjacent cells instead of inserting as blocks
    if (entry) {
      const blockId = (entry[0] as { blockId?: string }).blockId;

      if (blockId && isInsideSimpleTableCell(editor as YjsEditor, blockId)) {
        const plainText = text?.trim();

        const fragment = extractAppFlowyClipboardFragment(data)?.fragment;
        const richRows = fragment && tableTextRuns(stripInlineCommentIds(fragment));
        const rows: (string | Text[])[][] | null = richRows ?? (/<(table|tr)\b/i.test(html) ? extractTableCells(html) : []);

        if (!rows) return true;
        if (!rows.length && text.includes('\t')) {
          // Ignore only a spreadsheet's final record separator. Blank rows, edge
          // cells and whitespace inside a value all have positional meaning.
          for (const line of text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')) rows.push(line.split('\t'));
        }

        if (rows.length) {
          const range = tableRange(editor);
          const anchor = range?.[0][0];
          const cellId = anchor?.node.blockId ?? getParentSimpleTableCellBlockId(editor as YjsEditor, blockId);

          if (!cellId) return false;
          const handled = pasteTableCells(editor as YjsEditor, cellId, rows, !!anchor);

          if (handled === 'too-large') {
            notify.error(getErrorMessage({ code: ERROR_CODE.PAYLOAD_TOO_LARGE }));
            return true;
          }

          if (handled && range) {
            const first = visibleTableCells(editor, range)[0];

            if (first) Transforms.select(editor, Editor.end(editor, first.path));
          }

          return handled;
        }

        if (plainText && isSingleURLText(plainText)) {
          return handleURLPaste(editor, plainText);
        }
      }
    }

    // Priority 1: HTML (if available)
    if (html && html.trim().length > 0) {
      console.log('[AppFlowy] Handling HTML paste', html);
      return handleHTMLPaste(editor, html, text);
    }

    // Priority 2: Plain text
    if (text && text.trim().length > 0) {
      console.log('[AppFlowy] Handling Plain Text paste', text);
      return handlePlainTextPaste(editor, text);
    }

    return false;
  };

  return editor;
};

// A rejected grid must consume the paste, including any lossy TSV fallback.
function parseClipboardHTML(html: string, preserveBlockStructure = false) {
  let rejected = false;
  const blocks = parseHTML(html, { preserveBlockStructure, onTableLimit: () => { rejected = true; } });

  if (!rejected) return blocks;
  notify.error(getErrorMessage({ code: ERROR_CODE.PAYLOAD_TOO_LARGE }));
  return null;
}

// Use the same sanitized HTML and inline marks as a paste outside a table.
// Keep empty cells in place so later values land in their original columns.
function extractTableCells(html: string): Text[][][] | null {
  const blocks = parseClipboardHTML(html, true);

  if (!blocks) return null;
  return blocks
    .filter((block) => block.type === BlockType.SimpleTableBlock)
    .flatMap((table) => table.children.map((row) =>
      row.children.map((cell) => cell.children.flatMap(parsedBlockToTextNodes))
    ));
}

/**
 * Handles HTML paste using AST-based parsing
 */
function handleHTMLPaste(editor: ReactEditor, html: string, fallbackText?: string): boolean {
  try {
    // Parse HTML to structured blocks
    const blocks = parseClipboardHTML(html);

    if (!blocks) return true;

    console.log('[AppFlowy] Parsed HTML blocks:', JSON.stringify(blocks, null, 2));

    if (blocks.length === 0) {
      // If HTML parsing fails, fallback to plain text
      if (fallbackText) {
        return handlePlainTextPaste(editor, fallbackText);
      }

      return false;
    }

    // Insert blocks through YJS
    return insertParsedBlocks(editor, blocks);
  } catch (error) {
    console.error('Error handling HTML paste:', error);
    return false;
  }
}

/**
 * Handles plain text paste with URL detection and Markdown support
 */
function handlePlainTextPaste(editor: ReactEditor, text: string): boolean {
  const lines = text.split(/\r\n|\r|\n/);
  const lineLength = lines.filter(Boolean).length;

  // Special case: Single line
  if (lineLength === 1) {
    const pastedText = text.trim();
    const isUrl = !!processUrl(pastedText);

    if (isUrl) {
      return handleURLPaste(editor, pastedText);
    }

    // Check if it's Markdown (even for single line)
    if (detectMarkdown(text)) {
      return handleMarkdownPaste(editor, text);
    }

    if (!editor.selection) return false;

    const { anchor, focus } = editor.selection;

    if (!Path.equals(Path.parent(anchor.path), Path.parent(focus.path))) {
      // Slate tracks the end of a replacement range, but merging blocks deletes
      // that endpoint. Stay before the appended suffix, or use the surviving
      // paragraph selected by the whole-paragraph deletion handler.
      const start = Editor.pointRef(editor, Range.start(editor.selection), { affinity: 'backward' });

      try {
        Transforms.delete(editor);
        if (start.current) Transforms.select(editor, start.current);
      } finally {
        start.unref();
      }

      if (!editor.selection) return false;
    }

    Transforms.insertNodes(editor, { text }, { at: editor.selection, select: true, voids: false });
    return true;
  }

  const fragmentBlocks = parsePlainTextFragments(text);

  if (fragmentBlocks) {
    return insertParsedBlocks(editor, fragmentBlocks);
  }

  // Multi-line text: Check if it's Markdown
  if (detectMarkdown(text)) {
    return handleMarkdownPaste(editor, text);
  }

  // Check for TSV
  if (detectTSV(text)) {
    return handleTSVPaste(editor, text);
  }

  // Plain multi-line text: Create paragraphs
  return handleMultiLinePlainText(editor, lines);
}

/**
 * Handles TSV paste
 */
function handleTSVPaste(editor: ReactEditor, tsv: string): boolean {
  try {
    const block = parseTSVTable(tsv);

    if (!block) {
      return false;
    }

    return insertParsedBlocks(editor, [block]);
  } catch (error) {
    console.error('Error handling TSV paste:', error);
    return false;
  }
}

/**
 * Handles Markdown paste
 */
function handleMarkdownPaste(editor: ReactEditor, markdown: string): boolean {
  try {
    // Parse Markdown to structured blocks
    const blocks = parseMarkdown(markdown);

    if (blocks.length === 0) {
      return false;
    }

    // Insert blocks directly
    return insertParsedBlocks(editor, blocks);
  } catch (error) {
    console.error('Error handling Markdown paste:', error);
    return false;
  }
}

/**
 * Handles URL paste.
 *
 * Page links into the current workspace are inserted as page-reference
 * mentions so they retain the exact view identity and follow live metadata
 * updates. Every other URL — external sites, other workspaces (whose views a
 * mention could not resolve here), or database-row links that need their row
 * title resolved — is pasted as an inline link and the "Paste as" menu
 * (Mention / URL / Bookmark / Embed) is shown so the user can choose how to
 * render it.
 */
function handleURLPaste(editor: ReactEditor, url: string): boolean {
  const appFlowyPageLink = parseAppFlowyPageLink(url, window.location.hostname);
  const currentWorkspaceId = workspaceIdFromAppPathname(window.location.pathname);

  if (
    appFlowyPageLink &&
    !appFlowyPageLink.rowId &&
    currentWorkspaceId &&
    appFlowyPageLink.workspaceId.toLowerCase() === currentWorkspaceId.toLowerCase()
  ) {
    if (mergedTextRanges(editor)) Transforms.delete(editor);
    const point = editor.selection?.anchor as BasePoint;

    if (point) {
      Transforms.insertNodes(
        editor,
        {
          text: '@',
          mention: {
            type: MentionType.PageRef,
            page_id: appFlowyPageLink.viewId,
            ...(appFlowyPageLink.blockId ? { block_id: appFlowyPageLink.blockId } : {}),
          },
        },
        { at: point, select: true, voids: false }
      );

      return true;
    }
  }

  // Insert the URL as an inline link and show the "Paste as" menu so the user
  // can convert it to a Mention / Bookmark / Embed (matches desktop behavior).
  return insertLinkedURLTextAndShowPasteAsMenu(editor, url);
}

function cloneRange(range: Range): Range {
  return {
    anchor: {
      path: [...range.anchor.path],
      offset: range.anchor.offset,
    },
    focus: {
      path: [...range.focus.path],
      offset: range.focus.offset,
    },
  };
}

function getInsertedURLRange(editor: ReactEditor, url: string, insertionPoint: BasePoint): Range | undefined {
  const selection = editor.selection;

  if (selection && editor.string(selection) === url) {
    return cloneRange(selection);
  }

  const end = selection
    ? Range.end(selection)
    : { path: insertionPoint.path, offset: insertionPoint.offset + url.length };
  const start = {
    path: [...end.path],
    offset: Math.max(0, end.offset - url.length),
  };
  const fallbackRange: Range = {
    anchor: start,
    focus: {
      path: [...end.path],
      offset: end.offset,
    },
  };

  if (Editor.hasPath(editor, start.path) && editor.string(fallbackRange) === url) {
    return fallbackRange;
  }

  return undefined;
}

function dispatchPasteAsMenuEvent(editor: ReactEditor, payload: Omit<PasteAsMenuPayload, 'position'>) {
  window.setTimeout(() => {
    try {
      const rect = getRangeRect();
      const position = rect
        ? {
            top: rect.bottom + 4,
            left: rect.left,
          }
        : undefined;
      const editorDom = ReactEditor.toDOMNode(editor, editor);

      editorDom.dispatchEvent(
        new CustomEvent<PasteAsMenuPayload>(PASTE_AS_MENU_EVENT, {
          detail: {
            ...payload,
            position,
          },
        })
      );
    } catch (error) {
      console.error('Error showing paste-as menu:', error);
    }
  });
}

function insertLinkedURLTextAndShowPasteAsMenu(editor: ReactEditor, url: string): boolean {
  const href = processUrl(url) || url;

  if (!editor.selection) return false;

  if (Range.isExpanded(editor.selection)) {
    Transforms.delete(editor);
  }

  const point = editor.selection?.anchor as BasePoint | undefined;

  if (!point) return false;

  editor.insertText(url);

  const insertedRange = getInsertedURLRange(editor, url, point);

  if (insertedRange) {
    // Adding the href mark splits a URL pasted after existing text into a new
    // Slate leaf. Track the range through that split so Paste as actions still
    // target the URL instead of silently failing validation against a stale
    // path.
    const insertedRangeRef = Editor.rangeRef(editor, insertedRange, { affinity: 'inward' });

    Transforms.select(editor, insertedRange);
    editor.addMark(EditorMarkFormat.Href, href);
    const linkedRange = insertedRangeRef.unref();

    if (linkedRange) {
      Transforms.select(editor, linkedRange);
      Transforms.collapse(editor, { edge: 'end' });
      dispatchPasteAsMenuEvent(editor, { url, range: linkedRange });
    }
  }

  return true;
}

// A paragraph creates a Y.Map. Its field names alone give a lower bound on
// the bytes in the uncompressed Yjs update, without allocating all the blocks.
const paragraphKeyBytes = [
  YjsEditorKey.block_id,
  YjsEditorKey.block_type,
  YjsEditorKey.block_data,
  YjsEditorKey.block_children,
  YjsEditorKey.block_external_id,
  YjsEditorKey.block_external_type,
].join('').length;

function exceedsParagraphPasteLimit(lines: string[]): boolean {
  const info = getServerInfoSnapshot().info;

  if (!info?.max_update_bytes) return false;

  // The first paragraph can merge into the current block. All remaining
  // paragraphs share one transaction, which can also use HTTP slow sync.
  const limit = Math.max(info.max_update_bytes, info.max_slow_sync_update_bytes ?? 0);
  const remaining = limit - (lines.length - 1) * paragraphKeyBytes;
  const units = lines.reduce((total, line) => total + line.length, 0);

  if (units > remaining) return true;
  if (units * 3 <= remaining) return false;

  return new TextEncoder().encode(lines.join('')).byteLength > remaining;
}

function handleMultiLinePlainText(editor: ReactEditor, lines: string[]): boolean {
  const paragraphs = lines.map((line) => line.replace(/\uFEFF/g, '')).filter((line) => line.trim().length > 0);

  if (exceedsParagraphPasteLimit(paragraphs)) {
    notify.error(getErrorMessage({ code: ERROR_CODE.PAYLOAD_TOO_LARGE }));
    return true;
  }

  const blocks = paragraphs.map((line) => ({
    type: BlockType.Paragraph,
    data: {},
    text: line,
    formats: [],
    children: [],
  }));

  return insertParsedBlocks(editor, blocks);
}

/**
 * Inserts parsed blocks into the editor using YJS
 */
/**
 * Block types that should not be nested inside table cells.
 * When pasting these inside a cell, they are inserted after the parent table instead.
 */
const TABLE_BLOCK_TYPES = [BlockType.SimpleTableBlock, BlockType.SimpleTableRowBlock, BlockType.SimpleTableCellBlock];

/**
 * A first pasted paragraph merges inline at the caret. Headings, lists,
 * quotes, etc. keep their block identity and insert as new blocks, so
 * pasting "# Title" markdown or an HTML heading never degrades to plain text.
 */
function shouldMergeFirstParsedBlockInline(block: ParsedBlock): boolean {
  return block.type === BlockType.Paragraph && block.children.length === 0 && block.text.length > 0;
}

function insertParsedBlocks(editor: ReactEditor, blocks: ParsedBlock[]): boolean {
  if (blocks.length === 0) return false;

  try {
    const point = editor.selection?.anchor;

    if (!point) return false;

    const entry = getBlockEntry(editor as YjsEditor, point);

    if (!entry) return false;

    const [node] = entry;
    const blockId = (node as { blockId?: string }).blockId;

    if (!blockId) return false;

    // Check if we're pasting inside a table cell
    const insideTable = isInsideSimpleTableCell(editor as YjsEditor, blockId);

    if (insideTable) {
      const sharedRoot = getSharedRoot(editor as YjsEditor);
      // The text can take the place of the selected block, but the cell stays.
      const cellId = getParentSimpleTableCellBlockId(editor as YjsEditor, blockId);

      // Split blocks: text-like blocks go inside the cell, table blocks go after the parent table
      const cellBlocks = blocks.filter((b) => !TABLE_BLOCK_TYPES.includes(b.type));
      const tableBlocks = blocks.filter((b) => TABLE_BLOCK_TYPES.includes(b.type));

      // Insert text blocks inside the cell
      if (cellBlocks.length > 0) {
        insertBlocksAtCaret(editor as YjsEditor, cellBlocks.map(parsedBlockToSlateElement), {
          mergeFirstBlockInline: shouldMergeFirstParsedBlockInline(cellBlocks[0]),
        });
      }

      // Insert table blocks after the parent SimpleTable
      if (tableBlocks.length > 0) {
        // Walk up to find the SimpleTableBlock ancestor
        let currentId: string | undefined = cellId;
        let tableAncestorId: string | undefined;

        while (currentId) {
          const currentBlock = getBlock(currentId, sharedRoot);

          if (!currentBlock) break;

          if (currentBlock.get(YjsEditorKey.block_type) === BlockType.SimpleTableBlock) {
            tableAncestorId = currentId;
            break;
          }

          currentId = currentBlock.get(YjsEditorKey.block_parent);
        }

        if (tableAncestorId) {
          const tableBlock = getBlock(tableAncestorId, sharedRoot);
          const tableParent = getBlock(tableBlock.get(YjsEditorKey.block_parent), sharedRoot);
          const tableParentChildren = getChildrenArray(tableParent.get(YjsEditorKey.block_children), sharedRoot);
          const tableIndex = tableParentChildren.toArray().findIndex((id) => id === tableAncestorId);
          const doc = assertDocExists(sharedRoot);
          const slateNodes = tableBlocks.map(parsedBlockToSlateElement);

          doc.transact(() => {
            slateContentInsertToYData(tableBlock.get(YjsEditorKey.block_parent), tableIndex + 1, slateNodes, doc);
          });
        }
      }

      return true;
    }

    // Normal paste (not inside table cell): insert relative to the caret —
    // a leading paragraph merges inline at the cursor, everything else lands
    // as sibling blocks below.
    return insertBlocksAtCaret(editor as YjsEditor, blocks.map(parsedBlockToSlateElement), {
      mergeFirstBlockInline: shouldMergeFirstParsedBlockInline(blocks[0]),
    });
  } catch (error) {
    console.error('Error inserting parsed blocks:', error);
    return false;
  }
}
