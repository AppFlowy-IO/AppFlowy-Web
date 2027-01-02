import isEqual from 'lodash-es/isEqual';
import { Editor, Element, Path } from 'slate';
import { Array as YArray, YArrayEvent, YEvent, YMapEvent, YTextEvent } from 'yjs';

import { YjsEditor } from '@/application/slate-yjs';
import { BlockJson } from '@/application/slate-yjs/types';
import { applyTextYEvent } from '@/application/slate-yjs/utils/applyTextToSlate';
import { blockTextToSlateNode, blockToSlateNode, webBlock } from '@/application/slate-yjs/utils/convert';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { splitKey } from '@/application/slate-yjs/utils/moved-text';
import { LEGACY_TEXT_PROMOTION } from '@/application/slate-yjs/utils/promoteLegacyText';
import { containsMeeting, dataStringTOJson, getBlock, getChildrenArray, getPageId, getTextMap } from '@/application/slate-yjs/utils/yjs';
import { BlockData, BlockType, YBlock, YjsEditorKey } from '@/application/types';
import { Log } from '@/utils/log';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BlockMapEvent = YMapEvent<any>;

interface YBlockChange {
  action: string;
  oldValue: unknown;
}

/**
 * Translates Yjs events to Slate editor operations
 * This function processes different types of Yjs events and applies corresponding changes to the Slate editor
 *
 * @param editor - The YjsEditor instance
 * @param events - Array of Yjs events to process
 */
export function translateYEvents(editor: YjsEditor, events: Array<YEvent>) {
  Log.debug('=== Translating Yjs events to Slate operations ===', {
    eventCount: events.length,
    eventTypes: events.map((e) => e.path.join('.')),
    timestamp: new Date().toISOString(),
  });

  const relocated = new Set<string>();

  events.forEach((event, index) => {
    const path = event.path;

    Log.debug(`Processing event ${index + 1}/${events.length}:`, {
      path: event.path,
      type: event.constructor.name,
    });

    // Handle block-level changes (document.blocks)
    if (path.length === 2 && path[0] === 'document' && path[1] === 'blocks') {
      Log.debug('→ Applying block map changes');
      applyBlocksYEvent(editor, event as BlockMapEvent);
    }

    // Handle individual block updates (document.blocks[blockId])
    if (path.length === 3 && path[0] === 'document' && path[1] === 'blocks') {
      const blockId = path[2] as string;

      Log.debug(`→ Applying block update for blockId: ${blockId}`);
      applyUpdateBlockYEvent(editor, blockId, event as YMapEvent<unknown>);
      if (event instanceof YMapEvent && event.keysChanged.has(YjsEditorKey.block_parent)) relocated.add(blockId);
    }

    if (path.length === 4 && path[2] === YjsEditorKey.children_map && event instanceof YArrayEvent) {
      if (event.changes.deleted.size) {
        for (const part of event.changes.delta) {
          if (Array.isArray(part.insert)) part.insert.forEach((id) => relocated.add(id));
        }
      }

      applyTableMove(editor, event);
      applySplitOrder(editor, event);
    }

    // Handle text content changes (document.meta.text_map[textId])
    if (path.length === 4 && path[0] === 'document' && path[1] === 'meta' && path[2] === 'text_map') {
      const textId = path[3] as string;

      Log.debug(`→ Applying text content changes for textId: ${textId}`);
      applyTextYEvent(editor, textId, event as YTextEvent);
    }
  });

  // A move retained the Y.Map, so there was no block add/delete event.
  relocated.forEach((id) => applyMeetingMove(editor, id));
  Log.debug('=== Yjs events translation completed ===');
}

/**
 * Applies block data updates to the Slate editor
 * Updates the data property of a block node when its Yjs data changes
 *
 * @param editor - The YjsEditor instance
 * @param blockId - The ID of the block to update
 * @param event - The Yjs map event containing the changes
 */
function applyUpdateBlockYEvent(editor: YjsEditor, blockId: string, event: YMapEvent<unknown>) {
  const { target } = event;
  const block = target as YBlock;
  const { type: newType, data: newData } = webBlock(
    block.get(YjsEditorKey.block_type),
    dataStringTOJson(block.get(YjsEditorKey.block_data)) as BlockData
  );
  const entry = findSlateEntryByBlockId(editor, blockId);

  if (!entry) {
    console.error(`❌ Block node not found in Slate editor: ${blockId}`, {
      availableBlocks: Array.from(editor.nodes({ at: [] }))
        .filter(([node]) => !Editor.isEditor(node) && Element.isElement(node) && node.blockId)
        .map(([node]) => (node as Element).blockId),
    });
    return [];
  }

  const [node, path] = entry;
  const oldType = node.type;
  const oldData = (node.data ?? {}) as Record<string, unknown>;
  const newProperties: Partial<Element> = {};
  const oldProperties: Partial<Element> = {};

  if (oldType !== newType) {
    newProperties.type = newType;
    oldProperties.type = oldType;
  }

  if (!isEqual(oldData, newData)) {
    newProperties.data = newData;
    oldProperties.data = oldData;
  }

  // Promotion of a legacy delta creates the Y.Text in this transaction. Yjs
  // does not emit a per-character event for newly created or restored text.
  if ((oldData.delta || newData?.delta) && !isEqual(oldData.delta, newData?.delta)) {
    const externalId = block.get(YjsEditorKey.block_external_id);
    const textMap = getTextMap(editor.sharedRoot);

    // An existing external text sends its own character events. Only project a
    // complete row when reading the legacy delta or switching text storage.
    const storageChanged = Array.from(event.transaction.changed).some(
      ([type, keys]) => Object.is(type, textMap) && keys.has(externalId)
    );

    // The local edit may already have split a leaf for a mark. Rebuilding
    // the row here would invalidate its pending Slate paths.
    if (event.transaction.origin !== LEGACY_TEXT_PROMOTION && (!textMap.has(externalId) || storageChanged)) {
      const textRow = blockTextToSlateNode({ ...node, type: newType, data: newData }, externalId, editor.sharedRoot);
      const previous = node.children[0];

      if (textRow && !isEqual(textRow, previous)) {
        const textPath = [...path, 0];

        if (Element.isElement(previous) && previous.type === YjsEditorKey.text) {
          editor.apply({ type: 'remove_node', path: textPath, node: previous });
        }

        editor.apply({ type: 'insert_node', path: textPath, node: textRow });
      }
    }
  }

  if (Object.keys(newProperties).length === 0) {
    return [];
  }

  Log.debug(`✅ Updating block for blockId: ${blockId}`, {
    path,
    oldType,
    newType,
    oldDataKeys: Object.keys(oldData),
    newDataKeys: Object.keys(newData),
  });

  editor.apply({
    type: 'set_node',
    path,
    newProperties,
    properties: oldProperties,
  });
}

/**
 * Applies block map changes to the Slate editor
 * Handles block additions, deletions, and updates based on Yjs map events
 *
 * @param editor - The YjsEditor instance
 * @param event - The Yjs map event containing block changes
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyBlocksYEvent(editor: YjsEditor, event: BlockMapEvent) {
  const { changes, keysChanged } = event;
  const { keys } = changes;

  Log.debug('🔄 Processing block map changes:', {
    keysChangedCount: keysChanged?.size ?? 0,
    keysChanged: Array.from(keysChanged ?? []),
    changes: Array.from(keys.entries()).map(([key, value]) => ({
      key,
      action: value.action,
      oldValue: value.oldValue,
    })),
  });

  const keyPath: Record<string, number[]> = {};
  const updates: { key: string; action: string; value: YBlockChange }[] = [];
  const documentPaths = new Map<string, number[]>([[getPageId(editor.sharedRoot), []]]);
  const childIndexes = new Map<string, Map<string, number>>();
  const documentPath = (key: string): number[] => {
    const cached = documentPaths.get(key);

    if (cached) return cached;
    const block = getBlock(key, editor.sharedRoot);
    const parentId = block?.get(YjsEditorKey.block_parent);
    const parent = parentId && getBlock(parentId, editor.sharedRoot);

    if (!parent) return [];
    let indexes = childIndexes.get(parentId);

    if (!indexes) {
      const children = getChildrenArray(parent.get(YjsEditorKey.block_children), editor.sharedRoot);

      indexes = new Map(children.toArray().map((id, index) => [id, index]));
      childIndexes.set(parentId, indexes);
    }

    const path = [...documentPath(parentId), indexes.get(key) ?? -1];

    documentPaths.set(key, path);
    return path;
  };

  keysChanged?.forEach((key: string) => {
    const value = keys.get(key);

    if (!value) {
      Log.warn(`⚠️ No value found for key: ${key}`);
      return;
    }

    updates.push({ key, action: value.action, value: value as YBlockChange });
  });

  // Undo and remote transactions can add blocks in creation order rather than
  // document order. Insert parents and earlier siblings before their children
  // and later siblings so every destination path already exists in Slate.
  updates.sort((a, b) => {
    if (a.action === 'delete' && b.action !== 'delete') return -1;
    if (a.action !== 'delete' && b.action === 'delete') return 1;
    if (a.action === 'add' && b.action !== 'add') return -1;
    if (a.action !== 'add' && b.action === 'add') return 1;
    if (a.action === 'add' && b.action === 'add') {
      const aPath = documentPath(a.key);
      const bPath = documentPath(b.key);

      return Path.compare(aPath, bPath) || aPath.length - bPath.length;
    }

    return 0;
  });

  updates.forEach(({ key, action, value }, index) => {
    Log.debug(`📋 Processing block change ${index + 1}/${updates.length}:`, {
      key,
      action,
      oldValue: value.oldValue,
    });

    if (action === 'add') {
      Log.debug(`➕ Adding new block: ${key}`);
      handleNewBlock(editor, key, keyPath);
    } else if (action === 'delete') {
      Log.debug(`🗑️ Deleting block: ${key}`);
      handleDeleteNode(editor, key);
    } else if (action === 'update') {
      Log.debug(`🔄 Updating block: ${key}`);
      // TODO: Implement block update logic
    }
  });
}

/**
 * Handles the creation of new blocks in the Slate editor
 * Creates a new block node and inserts it at the appropriate position
 *
 * @param editor - The YjsEditor instance
 * @param key - The block ID
 * @param keyPath - Record to track block paths for nested operations
 */
function handleNewBlock(editor: YjsEditor, key: string, keyPath: Record<string, number[]>) {
  const block = getBlock(key, editor.sharedRoot);
  const parentId = block.get(YjsEditorKey.block_parent);
  const pageId = getPageId(editor.sharedRoot);
  const parent = getBlock(parentId, editor.sharedRoot);

  Log.debug(`🏗️ Creating new block: ${key}`, {
    parentId,
    pageId,
    parentFound: !!parent,
  });

  if (!parent) {
    Log.error(`❌ Parent block not found: ${parentId}`, {
      blockData: block.toJSON(),
      availableBlocks: Array.from(editor.nodes({ at: [] }))
        .filter(([node]) => !Editor.isEditor(node) && Element.isElement(node) && node.blockId)
        .map(([node]) => (node as Element).blockId),
    });
    return;
  }

  const parentChildren = getChildrenArray(parent.get(YjsEditorKey.block_children), editor.sharedRoot);
  const index = parentChildren.toArray().findIndex((child) => child === key);

  const slateNode = blockToSlateNode(block.toJSON() as BlockJson);
  const textNode = blockTextToSlateNode(slateNode, block.get(YjsEditorKey.block_external_id), editor.sharedRoot);

  let path = [index];

  if (parentId !== pageId) {
    const [parentEntry] = editor.nodes({
      match: (n) => !Editor.isEditor(n) && Element.isElement(n) && n.blockId === parentId,
      mode: 'all',
      at: [],
    });

    if (!parentEntry) {
      if (keyPath[parentId]) {
        path = [...keyPath[parentId], index + 1];
        Log.debug(`📍 Using cached path for nested block:`, { parentId, path });
      } else {
        Log.error(`❌ Parent block not found in Slate editor: ${parentId}`, {
          keyPath,
          availableBlocks: Array.from(editor.nodes({ at: [] }))
            .filter(([node]) => !Editor.isEditor(node) && Element.isElement(node) && node.blockId)
            .map(([node]) => (node as Element).blockId),
        });
        return [];
      }
    } else {
      const silblings = (parentEntry[0] as Element).children;
      const childrenLength = silblings.length;

      const parentHasTextNode =
        childrenLength === 0 ? true : Element.isElement(silblings[0]) && silblings[0].type === YjsEditorKey.text;

      path = [...parentEntry[1], Math.min(index + (parentHasTextNode ? 1 : 0), childrenLength)];
      Log.debug(`📍 Calculated path for nested block:`, {
        parentPath: parentEntry[1],
        childrenLength,
        finalPath: path,
      });
    }
  } else {
    Log.debug(`📍 Using root-level path:`, { path });
  }

  Log.debug(`✅ Inserting new block at path:`, {
    key,
    path,
    hasTextNode: !!textNode,
    childrenCount: textNode ? 1 : 0,
  });

  editor.apply({
    type: 'insert_node',
    path,
    node: {
      ...slateNode,
      children: textNode ? [textNode] : [],
    },
  });

  // A late speaker label replaces a provisional paragraph at this index and
  // adopts it in Yjs. Only the speaker is new, so Slate gets no child insert.
  if (
    slateNode.type === BlockType.AIMeetingSpeakerBlock &&
    parent.get(YjsEditorKey.block_type) === BlockType.AIMeetingTranscriptionBlock
  ) {
    const children = getChildrenArray(block.get(YjsEditorKey.block_children), editor.sharedRoot);
    const next = Path.next(path);
    const sibling = Editor.hasPath(editor, next) && Editor.node(editor, next)[0];

    if (
      sibling &&
      Element.isElement(sibling) &&
      sibling.type === BlockType.Paragraph &&
      children?.length === 1 &&
      children.get(0) === sibling.blockId &&
      getBlock(sibling.blockId, editor.sharedRoot)?.get(YjsEditorKey.block_parent) === key
    ) {
      editor.apply({ type: 'move_node', path: next, newPath: [...path, 0] });
    }
  }

  keyPath[key] = path;
  Log.debug(`💾 Cached path for block ${key}:`, keyPath[key]);
}

/**
 * Handles the deletion of blocks from the Slate editor
 * Removes a block node from the editor when it's deleted in Yjs
 *
 * @param editor - The YjsEditor instance
 * @param key - The block ID to delete
 */
function handleDeleteNode(editor: YjsEditor, key: string) {
  const [entry] = editor.nodes({
    at: [],
    match: (n) => !Editor.isEditor(n) && Element.isElement(n) && n.blockId === key,
  });

  if (!entry) {
    Log.error(`❌ Block not found for deletion: ${key}`, {
      availableBlocks: Array.from(editor.nodes({ at: [] }))
        .filter(([node]) => !Editor.isEditor(node) && Element.isElement(node) && node.blockId)
        .map(([node]) => (node as Element).blockId),
    });
    return [];
  }

  const [node, path] = entry;

  Log.debug(`🗑️ Deleting block: ${key}`, {
    path,
    nodeType: (node as Element).type,
    childrenCount: (node as Element).children.length,
  });

  editor.apply({
    type: 'remove_node',
    path,
    node,
  });

  Log.debug(`✅ Block deleted successfully: ${key}`);
}

function applyMeetingMove(editor: YjsEditor, id: string) {
  const { sharedRoot } = editor;
  const block = getBlock(id, sharedRoot);

  if (!block || !containsMeeting(sharedRoot, block)) return;
  const current = findSlateEntryByBlockId(editor, id);
  const parentId = block.get(YjsEditorKey.block_parent);
  const parent = getBlock(parentId, sharedRoot);
  const index = parent && getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot)?.toArray().indexOf(id);

  if (!current || index === undefined || index < 0) return;
  let newPath = [index];

  if (parentId !== getPageId(sharedRoot)) {
    const entry = findSlateEntryByBlockId(editor, parentId);

    if (!entry) return;
    const first = entry[0].children[0];
    const offset = Element.isElement(first) && first.type === YjsEditorKey.text ? 1 : 0;

    newPath = [...entry[1], index + offset];
  }

  const path = current[1];

  if (!Path.equals(path, newPath) && !Path.isAncestor(path, newPath)) {
    editor.apply({ type: 'move_node', path, newPath });
  }
}

// Reordering preserves block identities, so there is no block add/delete event.
// Project the changed child order for local, remote and history transactions.
function applyTableMove(editor: YjsEditor, event: YArrayEvent<string>) {
  if (!event.changes.added.size || !event.changes.deleted.size) return;
  const order = (event.target as YArray<string>).toArray();
  const first = order[0] && getBlock(order[0], editor.sharedRoot);

  if (!first) return;
  const type = first.get(YjsEditorKey.block_type);

  if (type !== BlockType.SimpleTableRowBlock && type !== BlockType.SimpleTableCellBlock) return;
  const parent = findSlateEntryByBlockId(editor, first.get(YjsEditorKey.block_parent));

  if (!parent) return;
  const children = parent[0].children.flatMap((child, index) =>
    Element.isElement(child) && child.type === type ? [{ id: child.blockId, index }] : []
  );
  const ids = children.map((child) => child.id);
  const members = new Set(ids);

  if (
    ids.length !== order.length ||
    members.size !== order.length ||
    new Set(order).size !== order.length ||
    !order.every((id) => members.has(id))
  )
    return;
  // A single drag can cross hundreds of rows. Move the reinserted ID once,
  // instead of shifting each intervening sibling in its own Slate operation.
  const inserted = event.changes.delta.flatMap((part) => (Array.isArray(part.insert) ? part.insert : []));

  if (inserted.length === 1) {
    const from = ids.indexOf(inserted[0]);
    const to = order.indexOf(inserted[0]);

    if (from >= 0 && to >= 0 && from !== to) {
      editor.apply({
        type: 'move_node',
        path: [...parent[1], children[from].index],
        newPath: [...parent[1], children[to].index],
      });
      ids.splice(to, 0, ...ids.splice(from, 1));
    }
  }

  for (const [i, id] of order.entries()) {
    if (ids[i] === id) continue;
    const from = ids.indexOf(id, i);

    if (from < 0) return;
    editor.apply({
      type: 'move_node',
      path: [...parent[1], children[from].index],
      newPath: [...parent[1], children[i].index],
    });
    ids.splice(i, 0, ...ids.splice(from, 1));
  }
}

// Two concurrent breaks can put the later half first in the children array.
// Reordering those adjacent IDs does not generate a block map event.
function applySplitOrder(editor: YjsEditor, event: YArrayEvent<string>) {
  if (event.changes.added.size !== 1 || event.changes.deleted.size !== 1) return;

  const [added] = event.changes.added;
  const [removed] = event.changes.deleted;
  const id = added.content.getContent()[0] as string;

  if (!id || removed.content.getContent()[0] !== id) return;
  const block = getBlock(id, editor.sharedRoot);
  const text = block && getTextMap(editor.sharedRoot)?.get(block.get(YjsEditorKey.block_external_id));

  if (!text?.getAttribute(splitKey)) return;
  const ids = (event.target as YArray<string>).toArray();
  const prior = ids[ids.indexOf(id) - 1];

  if (!prior) return;
  const previous = findSlateEntryByBlockId(editor, prior);
  const current = findSlateEntryByBlockId(editor, id);

  if (current && previous && Path.equals(Path.next(current[1]), previous[1])) {
    editor.apply({ type: 'move_node', path: current[1], newPath: previous[1] });
  }
}
