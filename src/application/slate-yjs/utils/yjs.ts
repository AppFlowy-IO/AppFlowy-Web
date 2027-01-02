import { nanoid } from 'nanoid';
import Delta, { Op } from 'quill-delta';
import { v5 as uuidv5, validate as uuidValidate } from 'uuid';
import * as Y from 'yjs';

import {
  CONTAINER_BLOCK_TYPES,
  isEmbedBlockTypes,
  LIST_BLOCK_TYPES,
  TOGGLE_BLOCK_TYPES,
} from '@/application/slate-yjs/command/const';
import { INLINE_COMMENT_IDS_KEY } from '@/application/slate-yjs/types';
import {
  type AIMeetingBlockData,
  BlockData,
  BlockType,
  CollabOrigin,
  ToggleListBlockData,
  YBlock,
  YBlocks,
  YChildrenMap,
  YDoc,
  YjsEditorKey,
  YMeta,
  YSharedRoot,
  YTextMap,
} from '@/application/types';
import { Log } from '@/utils/log';

import { recordMove } from './moved-text';
import { serializeBlockData, sharedVideoBlock } from './serialize-block-data';

const RUST_NANOID_SAFE_ALPHABET = '_-0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DEFAULT_ID_LEN = 10;
// UUID namespace OID (same as Rust's Uuid::NAMESPACE_OID)
// Note: 6ba7b812 (not 6ba7b810 which is NAMESPACE_DNS)
const UUID_NAMESPACE_OID = '6ba7b812-9dad-11d1-80b4-00c04fd430c8';

/**
 * Generate a deterministic page_id from document_id.
 * This matches the algorithm used by the server in AppFlowy-Collab:
 *
 * ```rust
 * pub fn page_id_from_document_id(document_id: &str) -> Option<String> {
 *   let doc_id = document_id_from_any_string(document_id);
 *   Some(Uuid::new_v5(&doc_id, PAGE.as_bytes()).to_string())
 * }
 * ```
 *
 * @param documentId - The document ID (UUID string)
 * @returns The page_id as a UUID string
 */
export function pageIdFromDocumentId(documentId: string): string {
  // If documentId is a valid UUID, use it directly as the namespace
  // Otherwise, generate a deterministic UUID from the string (same as document_id_from_any_string)
  const docUuid = uuidValidate(documentId) ? documentId : uuidv5(documentId, UUID_NAMESPACE_OID);

  // Generate page_id as UUID v5 with document_id as namespace and "page" as name
  const pageId = uuidv5('page', docUuid);

  Log.debug('[pageIdFromDocumentId]', {
    documentId,
    isValidUuid: uuidValidate(documentId),
    docUuid,
    pageId,
  });

  return pageId;
}

function idFromDocumentId(documentId: string, role: string): string {
  const docUuid = uuidValidate(documentId) ? documentId : uuidv5(documentId, UUID_NAMESPACE_OID);

  return uuidv5(role, docUuid);
}

function nanoidFromDocumentId(documentId: string, role: string): string {
  const uuid = idFromDocumentId(documentId, role).replace(/-/g, '');
  let id = '';

  for (let i = 0; i < DEFAULT_ID_LEN; i += 1) {
    const byte = parseInt(uuid.slice(i * 2, i * 2 + 2), 16);

    id += RUST_NANOID_SAFE_ALPHABET[byte & 0x3f];
  }

  return id;
}

export function getTextMap(sharedRoot: YSharedRoot) {
  const document = sharedRoot.get(YjsEditorKey.document);
  const meta = document.get(YjsEditorKey.meta) as YMeta;

  return meta.get(YjsEditorKey.text_map) as YTextMap;
}

export function getText(textId: string, sharedRoot: YSharedRoot) {
  const textMap = getTextMap(sharedRoot);

  return textMap.get(textId);
}

export function getChildrenMap(sharedRoot: YSharedRoot) {
  const document = sharedRoot.get(YjsEditorKey.document);
  const meta = document.get(YjsEditorKey.meta) as YMeta;
  const childrenMap = meta.get(YjsEditorKey.children_map) as YChildrenMap;

  return childrenMap;
}

export function getChildrenArray(childrenId: string, sharedRoot: YSharedRoot) {
  const childrenMap = getChildrenMap(sharedRoot);

  return childrenMap.get(childrenId);
}

export function getDocument(sharedRoot: YSharedRoot) {
  return sharedRoot.get(YjsEditorKey.document);
}

export function getBlock(blockId: string, sharedRoot: YSharedRoot) {
  const document = sharedRoot.get(YjsEditorKey.document);
  const blocks = document.get(YjsEditorKey.blocks) as YBlocks;

  return blocks.get(blockId);
}

/**
 * Ensure a block exists in Y.js by creating it from Slate node data if needed.
 * This handles the edge case where the Slate editor has a block that's not in Y.js.
 */
export function ensureBlockInYjs(
  sharedRoot: YSharedRoot,
  blockId: string,
  blockType: BlockType,
  blockData: BlockData,
  parentId?: string
): YBlock {
  let block = getBlock(blockId, sharedRoot);

  if (block) {
    return block;
  }

  Log.warn('[ensureBlockInYjs] Block not found in Y.js, creating from Slate data', {
    blockId,
    blockType,
    parentId,
  });

  // Create the block in Y.js
  block = new Y.Map() as YBlock;
  block.set(YjsEditorKey.block_id, blockId);
  const shared = blockType === BlockType.VideoBlock ? sharedVideoBlock(blockData) : { type: blockType, data: blockData };

  block.set(YjsEditorKey.block_type, shared.type);
  block.set(YjsEditorKey.block_children, blockId);
  block.set(YjsEditorKey.block_data, serializeBlockData(blockType, shared.data));

  if (parentId) {
    block.set(YjsEditorKey.block_parent, parentId);
  }

  // Add to blocks map
  const document = getDocument(sharedRoot);
  const blocks = document.get(YjsEditorKey.blocks) as YBlocks;

  blocks.set(blockId, block);

  // Create children array
  const childrenMap = getChildrenMap(sharedRoot);

  if (!childrenMap.has(blockId)) {
    childrenMap.set(blockId, new Y.Array());
  }

  // Create text entry if not an embed block
  if (!isEmbedBlockTypes(blockType)) {
    block.set(YjsEditorKey.block_external_id, blockId);
    block.set(YjsEditorKey.block_external_type, YjsEditorKey.text);

    const textMap = getTextMap(sharedRoot);

    if (!textMap.has(blockId)) {
      const yText = new Y.Text();

      // Apply delta from block data if available
      if (blockData.delta) {
        yText.applyDelta(blockData.delta);
      }

      textMap.set(blockId, yText);
    }
  }

  // If parent is specified, add this block to parent's children
  if (parentId) {
    const parentChildren = getChildrenArray(parentId, sharedRoot);

    if (parentChildren && !parentChildren.toArray().includes(blockId)) {
      parentChildren.push([blockId]);
    }
  }

  return block;
}

export function generateBlockId() {
  return nanoid(8);
}

export function createBlock(
  sharedRoot: YSharedRoot,
  {
    ty,
    data,
  }: {
    ty: BlockType;
    data: object;
  }
): YBlock {
  const block = new Y.Map();
  const id = generateBlockId();

  block.set(YjsEditorKey.block_id, id);
  const shared = ty === BlockType.VideoBlock ? sharedVideoBlock(data) : { type: ty, data };

  block.set(YjsEditorKey.block_type, shared.type);
  block.set(YjsEditorKey.block_children, id);
  block.set(YjsEditorKey.block_data, serializeBlockData(ty, shared.data));

  const document = getDocument(sharedRoot);
  const blocks = document.get(YjsEditorKey.blocks) as YBlocks;

  blocks.set(id, block);

  const meta = document.get(YjsEditorKey.meta) as YMeta;
  const childrenMap = meta.get(YjsEditorKey.children_map) as YChildrenMap;

  childrenMap.set(id, new Y.Array());

  if (!isEmbedBlockTypes(ty)) {
    block.set(YjsEditorKey.block_external_id, id);
    block.set(YjsEditorKey.block_external_type, 'text');
    const textMap = meta.get(YjsEditorKey.text_map) as YTextMap;

    textMap.set(id, new Y.Text());
  }

  return block as YBlock;
}

export function assertDocExists(sharedRoot: YSharedRoot): YDoc {
  const doc = sharedRoot.doc;

  if (!doc) {
    throw new Error('Document not found');
  }

  return doc;
}

export function executeOperations(
  sharedRoot: YSharedRoot,
  operations: (() => void)[],
  operationName: string,
  origin: unknown = CollabOrigin.LocalManual
) {
  console.time(operationName);
  const doc = assertDocExists(sharedRoot);

  // These imperative editor commands mutate Yjs directly rather than Slate.
  // Keep them identifiable as local edits without conflating remote hydration
  // (which can use a null origin) with authored content-state changes.
  doc.transact(() => {
    operations.forEach((op) => op());
  }, origin);

  console.timeEnd(operationName);
}

export function updateBlockParent(sharedRoot: YSharedRoot, block: YBlock, parent: YBlock, index: number) {
  block.set(YjsEditorKey.block_parent, parent.get(YjsEditorKey.block_id));
  const parentChildren = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);

  if (index >= parentChildren.length) {
    parentChildren.push([block.get(YjsEditorKey.block_id)]);
    return;
  }

  parentChildren.insert(index, [block.get(YjsEditorKey.block_id)]);
}

export function getPageId(sharedRoot: YSharedRoot) {
  const document = getDocument(sharedRoot);

  if (!document) {
    throw new Error('Document not found');
  }

  const pageId = document.get(YjsEditorKey.page_id) as string;

  return pageId;
}

export function appendFirstEmptyParagraph(sharedRoot: YSharedRoot, defaultText: string) {
  const pageId = getPageId(sharedRoot);
  const page = getBlock(pageId, sharedRoot);

  executeOperations(
    sharedRoot,
    [
      () => {
        const newBlock = createBlock(sharedRoot, {
          ty: BlockType.Paragraph,
          data: {},
        });

        const newBlockText = getText(newBlock.get(YjsEditorKey.block_external_id), sharedRoot);

        newBlockText.insert(0, defaultText);

        updateBlockParent(sharedRoot, newBlock, page, 0);
      },
    ],
    'appendFirstEmptyParagraph'
  );
}

/**
 * Initialize a Y.Doc with the standard AppFlowy document structure.
 *
 * @param doc - The Y.Doc to initialize
 * @param includeInitialParagraph - If true, adds a Paragraph block as child of Page.
 *   This is required for Slate editor to render properly.
 * @param documentId - Optional document ID to use for generating the page_id.
 *   When provided, uses the same deterministic algorithm as the server to ensure
 *   consistency during sync. When not provided, uses nanoid(8) for backwards compatibility.
 */
export function initializeDocumentStructure(doc: YDoc, includeInitialParagraph = false, documentId?: string): void {
  const sharedRoot = doc.getMap(YjsEditorKey.data_section) as YSharedRoot;

  // Skip if already initialized
  if (sharedRoot.has(YjsEditorKey.document)) {
    Log.debug('[initializeDocumentStructure] skipped - already initialized', {
      docGuid: doc.guid,
      documentId,
    });
    return;
  }

  const document = new Y.Map();
  const blocks = new Y.Map() as YBlocks;
  // Use deterministic page_id from documentId when provided, otherwise fallback to nanoid
  // The deterministic algorithm matches the server's default_document_data
  const pageId = documentId ? pageIdFromDocumentId(documentId) : nanoid(8);

  Log.debug('[initializeDocumentStructure] creating new structure', {
    docGuid: doc.guid,
    documentId,
    pageId,
    includeInitialParagraph,
  });
  const meta = new Y.Map();
  const childrenMap = new Y.Map() as YChildrenMap;
  const textMap = new Y.Map() as YTextMap;

  // Create the page block
  const pageBlock = new Y.Map();

  pageBlock.set(YjsEditorKey.block_id, pageId);
  pageBlock.set(YjsEditorKey.block_type, BlockType.Page);
  pageBlock.set(YjsEditorKey.block_children, pageId);
  pageBlock.set(YjsEditorKey.block_external_id, pageId);
  pageBlock.set(YjsEditorKey.block_external_type, YjsEditorKey.text);
  pageBlock.set(YjsEditorKey.block_data, '');
  blocks.set(pageId, pageBlock);

  // Set up document structure
  document.set(YjsEditorKey.page_id, pageId);
  document.set(YjsEditorKey.blocks, blocks);
  document.set(YjsEditorKey.meta, meta);
  meta.set(YjsEditorKey.children_map, childrenMap);
  meta.set(YjsEditorKey.text_map, textMap);

  // Initialize page children and text
  const pageChildren = new Y.Array<string>();

  if (includeInitialParagraph) {
    // Create an empty paragraph block as child of page
    // The Slate editor requires at least one text block to render properly
    const paragraphId = documentId ? nanoidFromDocumentId(documentId, 'block') : nanoid(8);
    const paragraphChildrenId = documentId ? nanoidFromDocumentId(documentId, 'children') : paragraphId;
    const paragraphTextId = documentId ? nanoidFromDocumentId(documentId, 'text') : paragraphId;
    const paragraphBlock = new Y.Map();

    paragraphBlock.set(YjsEditorKey.block_id, paragraphId);
    paragraphBlock.set(YjsEditorKey.block_type, BlockType.Paragraph);
    paragraphBlock.set(YjsEditorKey.block_children, paragraphChildrenId);
    paragraphBlock.set(YjsEditorKey.block_external_id, paragraphTextId);
    paragraphBlock.set(YjsEditorKey.block_external_type, YjsEditorKey.text);
    paragraphBlock.set(YjsEditorKey.block_data, '{}');
    paragraphBlock.set(YjsEditorKey.block_parent, pageId);
    blocks.set(paragraphId, paragraphBlock);

    pageChildren.push([paragraphId]);
    childrenMap.set(paragraphChildrenId, new Y.Array());
    textMap.set(paragraphTextId, new Y.Text());
  }

  childrenMap.set(pageId, pageChildren);
  textMap.set(pageId, new Y.Text());

  sharedRoot.set(YjsEditorKey.document, document);

  Log.debug('[initializeDocumentStructure] completed', {
    docGuid: doc.guid,
    pageId,
  });
}

export function createEmptyDocument() {
  const doc = new Y.Doc();

  initializeDocumentStructure(doc, false);
  return doc;
}

export function getBlockIndex(blockId: string, sharedRoot: YSharedRoot) {
  const block = getBlock(blockId, sharedRoot);
  const parent = getBlock(block.get(YjsEditorKey.block_parent), sharedRoot);
  const parentChildren = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);

  return parentChildren.toArray().findIndex((id) => id === blockId);
}

export function compatibleDataDeltaToYText(sharedRoot: YSharedRoot, ops: Op[], blockId: string, textId = blockId) {
  const yText = new Y.Text();

  executeOperations(
    sharedRoot,
    [
      () => {
        yText.applyDelta(ops);

        const block = getBlock(blockId, sharedRoot);

        if (!block) {
          console.error('[compatibleDataDeltaToYText] Block not found:', blockId);
          // Just add the yText to textMap without updating block
          const textMap = getTextMap(sharedRoot);

          textMap.set(textId, yText);
          return;
        }

        block.set(YjsEditorKey.block_external_id, textId);
        block.set(YjsEditorKey.block_external_type, YjsEditorKey.text);
        const textMap = getTextMap(sharedRoot);

        textMap.set(textId, yText);
      },
    ],
    'compatibleDataDeltaToYText'
  );
  return yText;
}

export function deleteBlock(sharedRoot: YSharedRoot, blockId: string) {
  const block = getBlock(blockId, sharedRoot);

  if (!block) return;

  const document = getDocument(sharedRoot);
  const blocks = document.get(YjsEditorKey.blocks) as YBlocks;
  const parentId = block.get(YjsEditorKey.block_parent);

  const blockChildren = getChildrenArray(block.get(YjsEditorKey.block_children), sharedRoot).toArray();

  blockChildren.forEach((id) => {
    deleteBlock(sharedRoot, id);
  });

  const meta = document.get(YjsEditorKey.meta) as YMeta;
  const childrenMap = meta.get(YjsEditorKey.children_map) as YChildrenMap;
  const textMap = meta.get(YjsEditorKey.text_map) as YTextMap;
  const blockChildrenId = block.get(YjsEditorKey.block_children);
  const blockExternalId = block.get(YjsEditorKey.block_external_id);

  const parent = getBlock(parentId, sharedRoot);

  if (!parent) return;

  const parentChildren = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);
  const parentType = parent.get(YjsEditorKey.block_type);
  const index = parentChildren.toArray().findIndex((id) => id === blockId);
  // Undo can bring a block back without a place in its parent, which keeps all of its other children.
  const afterDeletedLength = parentChildren.length - (index === -1 ? 0 : 1);

  if (index !== -1) {
    parentChildren.delete(index, 1);
  } else {
    console.info("Block not found in parent's children");
  }

  blocks.delete(blockId);
  childrenMap.delete(blockChildrenId);
  textMap.delete(blockExternalId);

  // delete parent if it's empty column block
  if (parentType === BlockType.ColumnBlock && afterDeletedLength === 0) {
    deleteBlock(sharedRoot, parentId);
  }

  // delete parent and move children to grandparent if it's one column block
  if (parentType === BlockType.ColumnsBlock && afterDeletedLength === 1) {
    const targetParent = getBlock(parent.get(YjsEditorKey.block_parent), sharedRoot);
    const targetIndex = getBlockIndex(parentId, sharedRoot);

    const parentChildren = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);
    const sourceBlock = getBlock(parentChildren.get(0), sharedRoot);

    transferChildren(sharedRoot, sourceBlock, targetParent, targetIndex);
    deleteBlock(sharedRoot, parentId);
  }
}

export function liftChildren(sharedRoot: YSharedRoot, sourceBlock: YBlock, targetBlock: YBlock) {
  const sourceChildrenArray = getChildrenArray(sourceBlock.get(YjsEditorKey.block_children), sharedRoot);
  const targetParent = getBlock(targetBlock.get(YjsEditorKey.block_parent), sharedRoot);
  const targetChildrenArray = getChildrenArray(targetParent.get(YjsEditorKey.block_children), sharedRoot);

  if (!sourceChildrenArray || !targetChildrenArray) return;
  const index = targetChildrenArray.toArray().findIndex((id) => id === targetBlock.get(YjsEditorKey.block_id));
  const targetIndex = index !== -1 ? index + 1 : targetChildrenArray.length;

  if (sourceChildrenArray.length > 0) {
    deepCopyChildren(
      sharedRoot,
      sourceChildrenArray,
      targetChildrenArray,
      targetParent.get(YjsEditorKey.block_id),
      targetIndex
    );
    sourceChildrenArray.toArray().forEach((id) => {
      deleteBlock(sharedRoot, id);
    });
    sourceChildrenArray.delete(0, sourceChildrenArray.length);
  }
}

export function stripInlineCommentIdsFromDelta(delta: readonly Op[]): Op[] {
  return delta.map((operation) => {
    if (!operation.attributes || !(INLINE_COMMENT_IDS_KEY in operation.attributes)) return operation;

    const attributes = { ...operation.attributes };

    delete attributes[INLINE_COMMENT_IDS_KEY];

    const nextOperation = { ...operation };

    if (Object.keys(attributes).length > 0) {
      nextOperation.attributes = attributes;
    } else {
      delete nextOperation.attributes;
    }

    return nextOperation;
  });
}

export function copyBlockText(
  sharedRoot: YSharedRoot,
  sourceBlock: YBlock,
  targetBlock: YBlock,
  stripInlineCommentIds = false
) {
  const sourceTextId = sourceBlock.get(YjsEditorKey.block_external_id);
  const targetTextId = targetBlock.get(YjsEditorKey.block_external_id);

  if (!sourceTextId || !targetTextId) {
    return;
  }

  const sourceText = getText(sourceTextId, sharedRoot);
  const targetText = getText(targetTextId, sharedRoot);

  if (!sourceText || !targetText) {
    return;
  }

  const delta = sourceText.toDelta() as Op[];

  targetText.applyDelta(stripInlineCommentIds ? stripInlineCommentIdsFromDelta(delta) : delta);
}

function ensureTextForBlock(sharedRoot: YSharedRoot, block: YBlock) {
  const blockId = block.get(YjsEditorKey.block_id);
  let textId = block.get(YjsEditorKey.block_external_id);

  if (!textId) {
    textId = blockId;
    block.set(YjsEditorKey.block_external_id, textId);
    block.set(YjsEditorKey.block_external_type, YjsEditorKey.text);
  }

  const textMap = getTextMap(sharedRoot);

  if (!textMap.has(textId)) {
    textMap.set(textId, new Y.Text());
  }
}

function canTurnToBlockInPlace(type: BlockType, sourceChildren?: Y.Array<string>) {
  if (isEmbedBlockTypes(type)) {
    return false;
  }

  return !sourceChildren || sourceChildren.length === 0 || CONTAINER_BLOCK_TYPES.includes(type);
}

export function prepareBreakOperation(sharedRoot: YSharedRoot, block: YBlock, offset: number) {
  const yText = getText(block.get(YjsEditorKey.block_external_id), sharedRoot);
  const ops = yText.toDelta() as Op[];
  const delta = new Delta(ops);
  const nextLineDelta = delta.slice(offset);

  const parentId = block.get(YjsEditorKey.block_parent);
  const parent = getBlock(parentId, sharedRoot);

  if (!parent) {
    throw new Error('Parent block not found');
  }

  const parentChildren = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);
  const targetIndex = parentChildren.toArray().findIndex((id) => id === block.get(YjsEditorKey.block_id));

  return { nextLineDelta, parentInfo: { parent, targetIndex, parentChildren } };
}

export function getSplitBlockType(block: YBlock) {
  switch (block.get(YjsEditorKey.block_type)) {
    case BlockType.ToggleListBlock: {
      const data = dataStringTOJson(block.get(YjsEditorKey.block_data)) as ToggleListBlockData;

      if (!data.collapsed) {
        return BlockType.Paragraph;
      } else {
        return block.get(YjsEditorKey.block_type);
      }
    }

    case BlockType.BulletedListBlock:
    case BlockType.NumberedListBlock:
    case BlockType.TodoListBlock:
      return block.get(YjsEditorKey.block_type);

    default:
      return BlockType.Paragraph;
  }
}

export function splitBlock(
  sharedRoot: YSharedRoot,
  block: YBlock,
  offset: number,
  nextLineDelta: Delta,
  parentInfo: {
    parent: YBlock;
    targetIndex: number;
    parentChildren: Y.Array<string>;
  }
) {
  const { parent, targetIndex, parentChildren } = parentInfo;
  const yText = getText(block.get(YjsEditorKey.block_external_id), sharedRoot);

  const newBlock = createBlock(sharedRoot, {
    ty: getSplitBlockType(block),
    data: {},
  });

  const newBlockText = getText(newBlock.get(YjsEditorKey.block_external_id), sharedRoot);

  newBlockText.applyDelta(nextLineDelta.ops);
  recordMove(sharedRoot, 'split', block, newBlock, offset);
  yText.delete(offset, yText.length - offset);

  const blockType = block.get(YjsEditorKey.block_type);

  if (TOGGLE_BLOCK_TYPES.includes(blockType)) {
    const data = dataStringTOJson(block.get(YjsEditorKey.block_data)) as ToggleListBlockData;

    if (!data.collapsed) {
      const blockChildrenArray = getChildrenArray(block.get(YjsEditorKey.block_children), sharedRoot);

      if (blockChildrenArray) {
        updateBlockParent(sharedRoot, newBlock, block, 0);
      }

      return;
    }
  } else {
    transferChildren(sharedRoot, block, newBlock);
  }

  const index = targetIndex !== -1 ? targetIndex + 1 : parentChildren.length;

  updateBlockParent(sharedRoot, newBlock, parent, index);
}

export function ensureBlockHasChildren(sharedRoot: YSharedRoot, block: YBlock) {
  const childrenArray = getChildrenArray(block.get(YjsEditorKey.block_children), sharedRoot);

  if (!childrenArray) {
    const newArray = new Y.Array<string>();
    const childrenMap = getChildrenMap(sharedRoot);

    childrenMap.set(block.get(YjsEditorKey.block_children), newArray);
  }

  return getChildrenArray(block.get(YjsEditorKey.block_children), sharedRoot);
}

export function transferChildren(sharedRoot: YSharedRoot, sourceBlock: YBlock, targetBlock: YBlock, index?: number) {
  const sourceChildrenArray = getChildrenArray(sourceBlock.get(YjsEditorKey.block_children), sharedRoot);

  const targetChildrenArray = ensureBlockHasChildren(sharedRoot, targetBlock);

  if (!sourceChildrenArray || !targetChildrenArray) return;
  if (sourceChildrenArray.length > 0) {
    deepCopyChildren(
      sharedRoot,
      sourceChildrenArray,
      targetChildrenArray,
      targetBlock.get(YjsEditorKey.block_id),
      index
    );
    sourceChildrenArray.toArray().forEach((id) => {
      deleteBlock(sharedRoot, id);
    });
    sourceChildrenArray.delete(0, sourceChildrenArray.length);
  }
}

export function turnToBlock<T extends BlockData>(
  sharedRoot: YSharedRoot,
  sourceBlock: YBlock,
  type: BlockType,
  data: T
) {
  const sourceChildren = getChildrenArray(sourceBlock.get(YjsEditorKey.block_children), sharedRoot);

  if (canTurnToBlockInPlace(type, sourceChildren)) {
    ensureTextForBlock(sharedRoot, sourceBlock);
    sourceBlock.set(YjsEditorKey.block_type, type);
    sourceBlock.set(YjsEditorKey.block_data, serializeBlockData(type, data));
    extendNextSiblingsToToggleHeading(sharedRoot, sourceBlock);
    return sourceBlock.get(YjsEditorKey.block_id);
  }

  const newBlock = createBlock(sharedRoot, {
    ty: type,
    data,
  });
  const newBlockId = newBlock.get(YjsEditorKey.block_id);

  if (!isEmbedBlockTypes(type)) {
    copyBlockText(sharedRoot, sourceBlock, newBlock);
  }

  recordMove(sharedRoot, 'copy', sourceBlock, newBlock);

  const parent = getBlock(sourceBlock.get(YjsEditorKey.block_parent), sharedRoot);

  if (!parent) {
    return newBlockId;
  }

  const parentChildren = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);
  const index = parentChildren.toArray().findIndex((id) => id === sourceBlock.get(YjsEditorKey.block_id));

  updateBlockParent(sharedRoot, newBlock, parent, index);

  if (CONTAINER_BLOCK_TYPES.includes(type)) {
    transferChildren(sharedRoot, sourceBlock, newBlock);
  } else {
    liftChildren(sharedRoot, sourceBlock, newBlock);
  }

  // delete source block
  deleteBlock(sharedRoot, sourceBlock.get(YjsEditorKey.block_id));

  extendNextSiblingsToToggleHeading(sharedRoot, newBlock);

  return newBlockId;
}

export function dataStringTOJson(data: string): object {
  try {
    return JSON.parse(data);
  } catch (e) {
    return {};
  }
}

// A meeting's private history is bound to its original Y.Map, not just its ID.
// Moving a containing block must keep that map and all its evidence intact too.
export function containsMeeting(sharedRoot: YSharedRoot, block: YBlock): boolean {
  const stack = [block];
  const visited = new Set<YBlock>();

  while (stack.length) {
    const current = stack.pop();

    if (!current || visited.has(current)) continue;
    if (current.get(YjsEditorKey.block_type) === BlockType.AIMeetingBlock) return true;
    visited.add(current);
    getChildrenArray(current.get(YjsEditorKey.block_children), sharedRoot)?.forEach((id) => {
      const child = getBlock(id, sharedRoot);

      if (child) stack.push(child);
    });
  }

  return false;
}

export function moveNode(sharedRoot: YSharedRoot, sourceBlock: YBlock, targetParent: YBlock, targetIndex: number) {
  Log.debug(
    'moveNode:',
    sourceBlock.get(YjsEditorKey.block_id),
    'to',
    targetParent.get(YjsEditorKey.block_id),
    'at index',
    targetIndex
  );

  if (containsMeeting(sharedRoot, sourceBlock)) {
    const id = sourceBlock.get(YjsEditorKey.block_id);
    const parent = getBlock(sourceBlock.get(YjsEditorKey.block_parent), sharedRoot);
    const from = parent && getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);
    const to = getChildrenArray(targetParent.get(YjsEditorKey.block_children), sharedRoot);
    const index = from?.toArray().indexOf(id) ?? -1;

    if (!from || !to || index < 0 || targetIndex < 0) return;
    // The drop index is measured before removal, even within the same parent.
    const destination = from === to && targetIndex > index ? targetIndex - 1 : targetIndex;

    if (from === to && destination === index) return id;
    from.delete(index, 1);
    to.insert(Math.min(destination, to.length), [id]);
    if (parent !== targetParent) sourceBlock.set(YjsEditorKey.block_parent, targetParent.get(YjsEditorKey.block_id));
    return id;
  }

  const copiedBlockId = deepCopyBlock(sharedRoot, sourceBlock);

  if (!copiedBlockId) {
    console.warn('Failed to copy block');
    return;
  }

  const copiedBlock = getBlock(copiedBlockId, sharedRoot);

  if (!copiedBlock) {
    console.warn('Copied block not found');
    return;
  }

  updateBlockParent(sharedRoot, copiedBlock, targetParent, targetIndex);

  deleteBlock(sharedRoot, sourceBlock.get(YjsEditorKey.block_id));

  return copiedBlockId;
}

export function deepCopyBlock(
  sharedRoot: YSharedRoot,
  sourceBlock: YBlock,
  dataOverride?: BlockData,
  stripInlineCommentIds = false
): string | null {
  try {
    const newBlock = createBlock(sharedRoot, {
      ty: sourceBlock.get(YjsEditorKey.block_type),
      data: dataOverride ?? dataStringTOJson(sourceBlock.get(YjsEditorKey.block_data)),
    });
    const copiedIds = new Map([[sourceBlock.get(YjsEditorKey.block_id), newBlock.get(YjsEditorKey.block_id)]]);

    copyBlockText(sharedRoot, sourceBlock, newBlock, stripInlineCommentIds);
    recordMove(sharedRoot, 'copy', sourceBlock, newBlock);

    const sourceChildrenArray = getChildrenArray(sourceBlock.get(YjsEditorKey.block_children), sharedRoot);
    const targetChildrenArray = getChildrenArray(newBlock.get(YjsEditorKey.block_children), sharedRoot);

    if (sourceChildrenArray && targetChildrenArray) {
      deepCopyChildren(
        sharedRoot,
        sourceChildrenArray,
        targetChildrenArray,
        newBlock.get(YjsEditorKey.block_id),
        undefined,
        stripInlineCommentIds,
        copiedIds
      );
    }

    remapCopiedBlockReferences(sharedRoot, copiedIds);

    return newBlock.get(YjsEditorKey.block_id);
  } catch (error) {
    console.error('Error in deepCopyBlock:', error);
    return null;
  }
}

export function indentBlock(sharedRoot: YSharedRoot, block: YBlock) {
  const parentId = block.get(YjsEditorKey.block_parent);
  const parent = getBlock(parentId, sharedRoot);

  if (!parent) {
    console.warn('Cannot indent block: parent not found');
    return;
  }

  const parentChildrenArray = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);

  if (!parentChildrenArray) {
    console.warn('Cannot indent block: parent children array not found');
    return;
  }

  const blockIndex = parentChildrenArray.toArray().findIndex((id) => id === block.get(YjsEditorKey.block_id));

  if (blockIndex === -1) {
    console.warn("Cannot indent block: block not found in parent's children");
    return;
  }

  if (blockIndex === 0) {
    console.warn('Cannot indent block: block is the first child');
    return;
  }

  const previousSiblingId = parentChildrenArray.get(blockIndex - 1);
  const previousSibling = getBlock(previousSiblingId, sharedRoot);

  if (!previousSibling) {
    console.warn('Cannot indent block: previous sibling not found');
    return;
  }

  const previousSiblingChildrenArray = getChildrenArray(previousSibling.get(YjsEditorKey.block_children), sharedRoot);

  if (!previousSiblingChildrenArray) {
    console.warn('Cannot indent block: previous sibling children array not found');
    return;
  }

  return moveNode(sharedRoot, block, previousSibling, previousSiblingChildrenArray.length);
}

export function extendNextSiblingsToToggleHeading(sharedRoot: YSharedRoot, block: YBlock) {
  const type = block.get(YjsEditorKey.block_type);
  const data = dataStringTOJson(block.get(YjsEditorKey.block_data)) as ToggleListBlockData;

  if (type !== BlockType.ToggleListBlock || !data.level) return;

  const nextSiblings = getNextSiblings(sharedRoot, block);

  if (!nextSiblings || nextSiblings.length === 0) return;
  // find the next sibling with the same or higher level
  const index = nextSiblings.findIndex((id) => {
    const block = getBlock(id, sharedRoot);
    const blockData = dataStringTOJson(block.get(YjsEditorKey.block_data));

    if (
      'level' in blockData &&
      (
        blockData as {
          level: number;
        }
      ).level <= ((data as unknown as ToggleListBlockData).level as number)
    ) {
      return true;
    }

    return false;
  });

  const nodes = index > -1 ? nextSiblings.slice(0, index) : nextSiblings;

  // if not found, return. Otherwise, indent the block
  nodes.forEach((id) => {
    const block = getBlock(id, sharedRoot);

    indentBlock(sharedRoot, block);
  });
}

export function getPreviousSiblingBlock(sharedRoot: YSharedRoot, block: YBlock) {
  const parent = getBlock(block.get(YjsEditorKey.block_parent), sharedRoot);

  if (!parent) return;

  const parentChildren = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);
  const index = parentChildren.toArray().findIndex((id) => id === block.get(YjsEditorKey.block_id));

  if (index === 0) return null;
  return parentChildren.get(index - 1);
}

export function getNextSiblings(sharedRoot: YSharedRoot, block: YBlock) {
  const parent = getBlock(block.get(YjsEditorKey.block_parent), sharedRoot);

  if (!parent) return;

  const parentChildren = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);
  const index = parentChildren.toArray().findIndex((id) => id === block.get(YjsEditorKey.block_id));

  return parentChildren.toArray().slice(index + 1);
}

export function getSplitBlockOperations(
  sharedRoot: YSharedRoot,
  block: YBlock,
  offset: number,
  movePrefix = false
): {
  select: boolean;
  operations: (() => void)[];
} {
  const operations: (() => void)[] = [];

  if (movePrefix || (offset === 0 && block.get(YjsEditorKey.block_type) !== BlockType.CalloutBlock)) {
    operations.push(() => {
      const type = block.get(YjsEditorKey.block_type);
      const data = dataStringTOJson(block.get(YjsEditorKey.block_data));
      const isList = LIST_BLOCK_TYPES.includes(type);
      const newBlock = createBlock(sharedRoot, {
        ty: isList ? type : BlockType.Paragraph,
        data: isList ? data : {},
      });
      const parent = getBlock(block.get(YjsEditorKey.block_parent), sharedRoot);
      const parentChildren = getChildrenArray(parent.get(YjsEditorKey.block_children), sharedRoot);
      const index = parentChildren.toArray().findIndex((id) => id === block.get(YjsEditorKey.block_id));
      const prevIndex = index <= 0 ? 0 : index;

      updateBlockParent(sharedRoot, newBlock, parent, prevIndex);

      const original = movePrefix ? getText(block.get(YjsEditorKey.block_external_id), sharedRoot) : undefined;

      if (original) {
        const leading = getText(newBlock.get(YjsEditorKey.block_external_id), sharedRoot);

        leading.applyDelta(new Delta(original.toDelta()).slice(0, offset).ops);
      }

      recordMove(sharedRoot, 'above', block, newBlock);
      original?.delete(0, offset);
    });

    return { operations, select: true };
  }

  const { nextLineDelta, parentInfo } = prepareBreakOperation(sharedRoot, block, offset);

  operations.push(() => splitBlock(sharedRoot, block, offset, nextLineDelta, parentInfo));

  return { operations, select: true };
}

export function deepCopyChildren(
  sharedRoot: YSharedRoot,
  sourceArray: Y.Array<string>,
  targetArray: Y.Array<string>,
  targetBlockId: string,
  index?: number,
  stripInlineCommentIds = false,
  copiedIds = new Map<string, string>()
) {
  const isRootCopy = copiedIds.size === 0;
  const sourceArraySorted = index === undefined ? sourceArray.toArray() : sourceArray.toArray().reverse();

  sourceArraySorted.forEach((childId) => {
    const sourceChild = getBlock(childId, sharedRoot);

    if (sourceChild) {
      const oldData = dataStringTOJson(sourceChild.get(YjsEditorKey.block_data));
      const newChild = createBlock(sharedRoot, {
        ty: sourceChild.get(YjsEditorKey.block_type),
        data: oldData,
      });

      copiedIds.set(childId, newChild.get(YjsEditorKey.block_id));

      const sourceText = getText(sourceChild.get(YjsEditorKey.block_external_id), sharedRoot);
      const targetText = getText(newChild.get(YjsEditorKey.block_external_id), sharedRoot);

      if (sourceText && targetText) {
        const delta = sourceText.toDelta() as Op[];

        targetText.applyDelta(stripInlineCommentIds ? stripInlineCommentIdsFromDelta(delta) : delta);
      }

      recordMove(sharedRoot, 'copy', sourceChild, newChild);

      const sourceChildrenArray = getChildrenArray(sourceChild.get(YjsEditorKey.block_children), sharedRoot);

      if (sourceChildrenArray && sourceChildrenArray.length > 0) {
        const newChildrenArray = getChildrenArray(newChild.get(YjsEditorKey.block_children), sharedRoot);

        if (newChildrenArray) {
          deepCopyChildren(
            sharedRoot,
            sourceChildrenArray,
            newChildrenArray,
            newChild.get(YjsEditorKey.block_id),
            undefined,
            stripInlineCommentIds,
            copiedIds
          );
        }
      }

      const targetIndex = index !== undefined ? index : targetArray.length;

      updateBlockParent(sharedRoot, newChild, getBlock(targetBlockId, sharedRoot), targetIndex);
    }
  });

  if (isRootCopy) remapCopiedBlockReferences(sharedRoot, copiedIds);
}

function resetCopiedMeeting(sharedRoot: YSharedRoot, block: YBlock) {
  const data = dataStringTOJson(block.get(YjsEditorKey.block_data)) as AIMeetingBlockData;
  const active = data.recording_state === 'recording' || data.recording_state === 'paused';

  if (!active && !data.web_recording_id && !data.pending_billing_duration) return;
  // Only the original block owns the capture, recovery copy and usage report.
  if (active) {
    const children = getChildrenArray(block.get(YjsEditorKey.block_children), sharedRoot);
    const recorded = children.toArray().some((id) => {
      const child = getBlock(id, sharedRoot);

      return child?.get(YjsEditorKey.block_type) === BlockType.AIMeetingTranscriptionBlock &&
        getChildrenArray(child.get(YjsEditorKey.block_children), sharedRoot).length > 0;
    });

    data.recording_state = recorded || data.transcript_id || data.audio_file_path ? 'recorded' : 'idle';
    data.auto_start_recording = false;
  }

  delete data.web_recording_id;
  delete data.pending_billing_duration;
  delete data.web_pending_billing_uncertain;
  block.set(YjsEditorKey.block_data, serializeBlockData(BlockType.AIMeetingBlock, data));
}

/** A move copies the subtree. References inside that copy must follow its new source IDs. */
function remapCopiedBlockReferences(sharedRoot: YSharedRoot, copiedIds: ReadonlyMap<string, string>) {
  for (const id of copiedIds.values()) {
    const block = getBlock(id, sharedRoot);

    if (block?.get(YjsEditorKey.block_type) === BlockType.AIMeetingBlock) resetCopiedMeeting(sharedRoot, block);
    const text = block && getText(block.get(YjsEditorKey.block_external_id), sharedRoot);

    if (!text) continue;
    let offset = 0;

    for (const op of text.toDelta() as Op[]) {
      const length = typeof op.insert === 'string' ? op.insert.length : 1;
      const raw: unknown = op.attributes?.reference;

      if (raw) {
        try {
          const reference = typeof raw === 'string' ? JSON.parse(raw) : raw;

          if (reference && Array.isArray(reference.blockIds)) {
            const blockIds = reference.blockIds.map((sourceId: string) => copiedIds.get(sourceId) ?? sourceId);

            if (blockIds.some((sourceId: string, index: number) => sourceId !== reference.blockIds[index])) {
              const remapped = { ...reference, blockIds };

              text.format(offset, length, { reference: typeof raw === 'string' ? JSON.stringify(remapped) : remapped });
            }
          }
        } catch {
          // Keep malformed legacy references untouched; the renderer handles them.
        }
      }

      offset += length;
    }
  }
}

export function mergeBlockChildren(sharedRoot: YSharedRoot, sourceBlock: YBlock, targetBlock: YBlock) {
  const targetType = targetBlock.get(YjsEditorKey.block_type);

  if (CONTAINER_BLOCK_TYPES.includes(targetType)) {
    transferChildren(sharedRoot, sourceBlock, targetBlock, 0);
  } else {
    liftChildren(sharedRoot, sourceBlock, targetBlock);
  }
}

export function liftBlock(sharedRoot: YSharedRoot, block: YBlock, offset?: number) {
  const parentId = block.get(YjsEditorKey.block_parent);
  const parent = getBlock(parentId, sharedRoot);

  if (!parent) {
    console.warn('Cannot lift block: parent not found');
    return;
  }

  const grandParentId = parent.get(YjsEditorKey.block_parent);
  const grandParent = getBlock(grandParentId, sharedRoot);

  if (!grandParent) {
    console.warn('Cannot lift block: grandparent not found');
    return;
  }

  const grandParentChildrenArray = getChildrenArray(grandParent.get(YjsEditorKey.block_children), sharedRoot);

  if (!grandParentChildrenArray) {
    console.warn('Cannot lift block: grandparent children array not found');
    return;
  }

  const parentIndex = grandParentChildrenArray.toArray().findIndex((id) => id === parentId);

  if (parentIndex === -1) {
    console.warn("Cannot lift block: parent not found in grandparent's children");
    return;
  }

  return moveNode(sharedRoot, block, grandParent, parentIndex + 1 + (offset || 0));
}

export function getBlocks(sharedRoot: YSharedRoot) {
  const document = getDocument(sharedRoot);

  return document.get(YjsEditorKey.blocks) as YBlocks;
}

export function appendEmptyParagraph(sharedRoot: YSharedRoot): string {
  const pageId = getPageId(sharedRoot);
  const page = getBlock(pageId, sharedRoot);
  const newBlock = createBlock(sharedRoot, {
    ty: BlockType.Paragraph,
    data: {},
  });

  updateBlockParent(sharedRoot, newBlock, page, 0);

  return newBlock.get(YjsEditorKey.block_id);
}

export function getParent(blockId: string, sharedRoot: YSharedRoot) {
  const block = getBlock(blockId, sharedRoot);

  if (!block) {
    return;
  }

  const parentId = block.get(YjsEditorKey.block_parent);

  return getBlock(parentId, sharedRoot);
}
