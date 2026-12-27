import { Editor, Transforms } from 'slate';
import * as Y from 'yjs';

import { YjsEditor } from '@/application/slate-yjs';
import { YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { addBlock, findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import {
  createBlock,
  deleteBlock,
  executeOperations,
  getBlock,
  getBlockIndex,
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
  /** Removes what was made, when the document has no place for its block. It reports its own failure. */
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
  /** The kind of database block it is. */
  type: BlockType;
  /** Where it was put: the block that holds it, and its place among the blocks held there. */
  parentId: string;
  index: number;
  /** Throws when the editor can no longer write to the document the block was put into. */
  assertEditable: () => void;
  /** Throws when the loading block is gone, or the editor can no longer be written to. */
  assertShown: () => void;
  /** The block the loading block was put below. None when it took the place of the target. */
  aboveBlockId?: string;
  /** The loading block in the shared document, as it was put in: what its steps of the undo history hold. */
  item: Y.Item | null;
  /** The shared document the block was put into. */
  doc: Y.Doc | null;
}

const pendingByEditor = new WeakMap<YjsEditor, Set<LoadingBlock>>();

/** A disconnected editor may no longer write. Roll back its outstanding placeholders while it still owns the page. */
export function cancelPendingDatabaseBlocks(editor: YjsEditor) {
  const pending = pendingByEditor.get(editor);

  if (!pending) return;
  pendingByEditor.delete(editor);
  for (const loading of pending) {
    const node = findSlateEntryByBlockId(editor, loading.blockId)?.[0];

    // A peer may have replaced the placeholder while the request was in flight.
    if (node?.type === loading.type && (node.data as DatabaseNodeData)?.is_loading) {
      removeLoadingBlock(editor, loading);
    }
  }

  pending.clear();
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
 * taken out, and the document and its history are as they were.
 *
 * A loading block that is gone when `create` ends (undone, or deleted) does not
 * stop its database block: that block is put where the loading block was, as
 * Desktop does, and nothing is reported. What `create` made is discarded only
 * when the document has no place for the block: that place is gone too, or the
 * editor can no longer be written to, which is the one case that throws.
 */
export async function insertDatabaseBlockWithLoading(editor: YjsEditor, options: DatabaseBlockWithLoading) {
  const loading = insertLoadingBlock(editor, options);
  const pending = pendingByEditor.get(editor) ?? new Set<LoadingBlock>();

  pendingByEditor.set(editor, pending);
  pending.add(loading);
  let created: CreatedDatabaseBlock;

  try {
    created = await options.create();
  } catch (error) {
    if (pending.delete(loading)) removeLoadingBlock(editor, loading);
    throw error;
  }

  let shown = false;

  try {
    // An editor can reconnect before an earlier request returns.
    if (pending.delete(loading)) shown = showDatabase(editor, loading, created.data);
  } finally {
    // No block shows the new database: remove it rather than leave it behind.
    if (!shown) await created.discard();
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

  const block = getBlock(blockId, editor.sharedRoot);

  return {
    blockId,
    type: block.get(YjsEditorKey.block_type),
    parentId: block.get(YjsEditorKey.block_parent),
    index: getBlockIndex(blockId, editor.sharedRoot),
    assertEditable: target.assertEditable,
    assertShown: target.assertCurrent,
    aboveBlockId: findSlateEntryByBlockId(editor, targetBlockId) ? targetBlockId : undefined,
    item: block._item,
    doc: editor.sharedRoot.doc,
  };
}

/**
 * Shows the database: in the loading block, or where that block was when it is
 * gone. False when that place is gone too. Throws when the editor can no longer
 * be written to.
 */
function showDatabase(editor: YjsEditor, loading: LoadingBlock, data: DatabaseNodeData): boolean {
  try {
    loading.assertEditable();
  } catch (error) {
    forgetRemovedLoadingBlock(editor, loading);
    throw error;
  }

  if (fillPlaceholderBlock(editor, loading.blockId, data)) return true;
  forgetRemovedLoadingBlock(editor, loading);
  return putWhereLoadingBlockWas(editor, loading, data);
}

/**
 * The loading block is gone: undone, or deleted. Its database block is put
 * where the loading block was, the place it was asked for, as Desktop does. It
 * is a step of the undo history, of its own. False when the block that held the
 * loading block is gone too.
 */
function putWhereLoadingBlockWas(editor: YjsEditor, loading: LoadingBlock, data: DatabaseNodeData): boolean {
  const parent = getBlock(loading.parentId, editor.sharedRoot);

  if (!parent) return false;
  const history = historyOf(editor);

  editor.flushLocalChanges();
  history?.stopCapturing();
  try {
    if (!addBlock(editor, { ty: loading.type, data }, parent, loading.index)) return false;
  } finally {
    history?.stopCapturing();
  }

  showDatabaseWhenPutBack(editor, loading, data);
  return true;
}

/**
 * An undo of the deletion of the loading block puts that block back as it was
 * deleted: loading. It then gets its database, as on Desktop, and is no loading
 * block that nothing ends.
 */
function showDatabaseWhenPutBack(editor: YjsEditor, loading: LoadingBlock, data: DatabaseNodeData) {
  const history = historyOf(editor);
  const items = itemsOf(loading);

  if (!history?.undoStack.some((step) => holdsAny(step.deletions, items))) return;
  const show = () => {
    if (fillPlaceholderBlock(editor, loading.blockId, data)) history.off('stack-item-popped', show);
  };

  history.on('stack-item-popped', show);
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
