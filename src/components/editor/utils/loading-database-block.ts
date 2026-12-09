import { Editor, Transforms } from 'slate';
import * as Y from 'yjs';

import { YjsEditor } from '@/application/slate-yjs';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import {
  createBlock,
  deleteBlock,
  executeOperations,
  getBlock,
  getChildrenArray,
  updateBlockParent,
} from '@/application/slate-yjs/utils/yjs';
import { BlockType, DatabaseNodeData, YjsEditorKey, YSharedRoot } from '@/application/types';

import { captureBlockCreationTarget } from './block-creation-target';
import { fillPlaceholderBlock, PLACEHOLDER_SETTLED } from './placeholder-block';

/** What was made for a database block. */
export interface CreatedDatabaseBlock {
  /** The data the block shows its database with. */
  data: DatabaseNodeData;
  /** Removes what was made, when no block is left to show it. It reports its own failure. */
  discard: () => Promise<void>;
}

export interface DatabaseBlockWithLoading {
  /** The block the database block was asked for in: the one `/` was typed in. */
  targetBlockId: string;
  /** Puts the loading block in the place of the target, or below it, and returns the id of the new block. */
  insertLoading: (targetBlockId: string) => string | undefined;
  /** Makes the database. */
  create: () => Promise<CreatedDatabaseBlock>;
}

interface LoadingBlock {
  blockId: string;
  /** Throws when the loading block is gone, or the editor can no longer be written to. */
  assertShown: () => void;
  /** The block the loading block was put below. None when it took the place of the target. */
  aboveBlockId?: string;
  /** The loading block in the shared document, as it was put in: what its steps of the undo history hold. */
  item: Y.Item | null;
  /** The shared document the block was put into. */
  doc: Y.Doc | null;
}

/**
 * Puts a database block into the document: a loading block at once, which shows
 * its database when `create` has made it.
 *
 * A linked copy of a dashboard exists only once it has its own copies of the
 * views its widgets own: a request to the server per view. The loading block
 * tells the user that the block is on its way.
 *
 * The loading block is one step of the undo history. Getting its database is no
 * step, so an undo removes the block and a redo brings it back with its
 * database, never as a loading block. When `create` fails, the loading block is
 * taken out, and the document and its history are as they were. When the
 * loading block is gone by the time `create` ends (undone, deleted, or the
 * editor closed), what `create` made is discarded.
 */
export async function insertDatabaseBlockWithLoading(editor: YjsEditor, options: DatabaseBlockWithLoading) {
  const loading = insertLoadingBlock(editor, options);
  let created: CreatedDatabaseBlock;

  try {
    created = await options.create();
  } catch (error) {
    removeLoadingBlock(editor, loading);
    throw error;
  }

  try {
    showDatabase(editor, loading, created.data);
  } catch (error) {
    // No block shows the new database: remove it rather than leave it behind.
    await created.discard();
    throw error;
  }
}

function historyOf(editor: YjsEditor) {
  return YHistoryEditor.isYHistoryEditor(editor) ? editor.undoManager : undefined;
}

function insertLoadingBlock(
  editor: YjsEditor,
  { targetBlockId, insertLoading }: DatabaseBlockWithLoading
): LoadingBlock {
  const target = captureBlockCreationTarget(editor, targetBlockId);
  const history = historyOf(editor);
  let blockId = '';

  // A step of its own: not one with the edit before it, such as the removal of
  // the text typed into the menu, nor with an edit after it.
  history?.stopCapturing();
  try {
    target.replace((id) => {
      blockId = insertLoading(id) ?? '';
      return blockId || undefined;
    });
  } finally {
    history?.stopCapturing();
  }

  return {
    blockId,
    assertShown: target.assertCurrent,
    aboveBlockId: findSlateEntryByBlockId(editor, targetBlockId) ? targetBlockId : undefined,
    item: getBlock(blockId, editor.sharedRoot)._item,
    doc: editor.sharedRoot.doc,
  };
}

/** Gives the loading block the data of its database. Throws when no block is left to show it. */
function showDatabase(editor: YjsEditor, loading: LoadingBlock, data: DatabaseNodeData) {
  try {
    loading.assertShown();
  } catch (error) {
    forgetRemovedLoadingBlock(editor, loading);
    throw error;
  }

  if (!fillPlaceholderBlock(editor, loading.blockId, data)) {
    throw new Error('The Database insertion block is unavailable');
  }
}

/**
 * Takes the loading block out after its database could not be made. The
 * document is as it was before the block, and so is its undo history: the
 * removal is no step, and the insertion is no step any more.
 */
function removeLoadingBlock(editor: YjsEditor, loading: LoadingBlock) {
  try {
    loading.assertShown();
  } catch {
    forgetRemovedLoadingBlock(editor, loading);
    return;
  }

  editor.flushLocalChanges();
  const sharedRoot = editor.sharedRoot;
  const history = historyOf(editor);
  const items = itemsOf(loading);
  let caretBlockId = loading.aboveBlockId;

  executeOperations(
    sharedRoot,
    [
      () => {
        if (!loading.aboveBlockId) caretBlockId = putParagraphInPlaceOf(sharedRoot, loading.blockId);
        deleteBlock(sharedRoot, loading.blockId);
      },
    ],
    'removeLoadingDatabaseBlock',
    PLACEHOLDER_SETTLED
  );
  // Left in the history, the insertion would put back the paragraph it took the place of.
  if (history) history.undoStack = history.undoStack.filter((step) => !holdsAny(step.insertions, items));
  restoreCaret(editor, caretBlockId);
}

/**
 * A loading block that an undo took out would come back with a redo, with
 * nothing left to give it a database. That redo is forgotten.
 */
function forgetRemovedLoadingBlock(editor: YjsEditor, loading: LoadingBlock) {
  const history = historyOf(editor);

  // An editor that was given another document has another history.
  if (!history || history.doc !== loading.doc) return;
  const items = itemsOf(loading);

  history.redoStack = history.redoStack.filter((step) => !holdsAny(step.deletions, items));
}

/** The items that held the loading block: a redo puts a block back as a new item. */
function itemsOf(loading: LoadingBlock): Y.Item[] {
  const items: Y.Item[] = [];
  const store = loading.doc?.store;
  let item = loading.item;

  while (item && store) {
    items.push(item);
    item = item.redone ? Y.getItem(store, item.redone) : null;
  }

  return items;
}

function holdsAny(structs: Y.UndoManager['undoStack'][number]['insertions'], items: Y.Item[]) {
  return items.some((item) => Y.isDeleted(structs, item.id));
}

/** Puts an empty paragraph where the block is: the one a loading block took the place of. */
function putParagraphInPlaceOf(sharedRoot: YSharedRoot, blockId: string): string | undefined {
  const parent = getBlock(getBlock(blockId, sharedRoot).get(YjsEditorKey.block_parent), sharedRoot);

  if (!parent) return undefined;
  const siblings = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);
  const paragraph = createBlock(sharedRoot, { ty: BlockType.Paragraph, data: {} });

  updateBlockParent(sharedRoot, paragraph, parent, siblings.toArray().indexOf(blockId));
  return paragraph.get(YjsEditorKey.block_id);
}

/** Puts the cursor back in the text of the block, unless the user has placed it since. */
function restoreCaret(editor: YjsEditor, blockId: string | undefined) {
  if (editor.selection || !blockId) return;
  const entry = findSlateEntryByBlockId(editor, blockId);
  const textPath = entry && [...entry[1], 0];

  if (textPath && Editor.hasPath(editor, textPath)) Transforms.select(editor, Editor.end(editor, textPath));
}
