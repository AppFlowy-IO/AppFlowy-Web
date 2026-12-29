import {
  Descendant,
  Editor,
  Element,
  InsertNodeOperation,
  InsertTextOperation,
  Operation,
  RemoveTextOperation,
  SetNodeOperation,
  Text,
} from 'slate';
import * as Y from 'yjs';

import { EditorMarkFormat, INLINE_COMMENT_IDS_KEY } from '@/application/slate-yjs/types';
import { getNodeAtPath } from '@/application/slate-yjs/utils/editor';
import { calculateOffsetRelativeToParent } from '@/application/slate-yjs/utils/positions';
import { compatibleDataDeltaToYText, getBlock, getText } from '@/application/slate-yjs/utils/yjs';
import { BlockData, BlockType, YjsEditorKey, YSharedRoot } from '@/application/types';
import { Log } from '@/utils/log';

import { noteInsertion, resetPrefixOnChange } from './moved-text';
import { serializeBlockData, writeVideoBlock } from './serialize-block-data';

// transform slate op to yjs op and apply it to ydoc
export function applyToYjs(ydoc: Y.Doc, editor: Editor, op: Operation, slateContent: Descendant[]) {
  resetPrefixOnChange(editor, op);
  if (op.type === 'set_selection') return;

  switch (op.type) {
    case 'insert_text':
      return applyInsertText(ydoc, editor, op, slateContent);
    case 'remove_text':
      return applyRemoveText(ydoc, editor, op, slateContent);
    case 'remove_node':
      // Slate removes whole middle leaves of a formatted range as nodes. Y.Text
      // stores their characters in the same sequence as the two endpoints.
      if (Text.isText(op.node) && op.node.text) {
        const removal: RemoveTextOperation = { type: 'remove_text', path: op.path, offset: 0, text: op.node.text };

        return applyRemoveText(ydoc, editor, removal, slateContent);
      }

      return;
    case 'set_node':
      return applySetNode(ydoc, editor, op, slateContent);
    case 'insert_node':
      return applyInsertNode(ydoc, editor, op, slateContent);
    default:
      return;
  }
}

function getAttributesAtOffset(ytext: Y.Text, offset: number): object | null {
  const delta = ytext.toDelta();
  let currentOffset = 0;

  for (const op of delta) {
    if ('insert' in op) {
      const length = op.insert.length;

      if (currentOffset <= offset && offset < currentOffset + length) {
        return op.attributes || null;
      }

      currentOffset += length;
    }
  }

  return null;
}

function insertText(
  ydoc: Y.Doc,
  editor: Editor,
  {
    path,
    offset,
    text,
    attributes,
  }: InsertTextOperation & {
    attributes?: object;
  },
  slateContent: Descendant[]
) {
  const node = getNodeAtPath(slateContent, path.slice(0, -1)) as Element;

  const textId = node.textId as string;
  const sharedRoot = ydoc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const yText = getText(textId, sharedRoot);

  if (!yText) return;
  const point = { path, offset };

  const relativeOffset = Math.min(calculateOffsetRelativeToParent(node, point), yText.toJSON().length);

  noteInsertion(editor, yText, relativeOffset, text.length, attributes ? { path, offset: text.length } : undefined);
  const beforeAttributes = getAttributesAtOffset(yText, relativeOffset - 1);

  if (beforeAttributes && ('formula' in beforeAttributes || 'mention' in beforeAttributes)) {
    const newAttributes = {
      ...attributes,
    };

    if ('formula' in beforeAttributes) {
      Object.assign({
        formula: null,
      });
    }

    if ('mention' in beforeAttributes) {
      Object.assign({
        mention: null,
      });
    }

    yText.insert(relativeOffset, text, newAttributes);
  } else {
    yText.insert(relativeOffset, text, attributes);
  }

  Log.debug('insertText', attributes, yText.toDelta());
}

function applyInsertText(ydoc: Y.Doc, editor: Editor, op: InsertTextOperation, slateContent: Descendant[]) {
  const { path, offset, text } = op;

  insertText(ydoc, editor, { path, offset, text, type: 'insert_text' }, slateContent);
}

function applyInsertNode(ydoc: Y.Doc, editor: Editor, op: InsertNodeOperation, slateContent: Descendant[]) {
  const { path, node } = op;

  if (!Text.isText(node)) return;
  const { text, ...attributes } = node;
  // An optional Slate mark may be undefined. Yjs cannot encode undefined
  // ContentFormat values when the document is saved or sent to a peer.
  const marks = Object.fromEntries(Object.entries(attributes).filter(([, value]) => value !== undefined));
  const offset = 0;

  insertText(
    ydoc,
    editor,
    {
      path,
      offset,
      text,
      type: 'insert_text',
      attributes: marks,
    },
    slateContent
  );
}

function applyRemoveText(ydoc: Y.Doc, editor: Editor, op: RemoveTextOperation, slateContent: Descendant[]) {
  const { path, offset, text } = op;

  const node = getNodeAtPath(slateContent, path.slice(0, -1)) as Element;

  const textId = node.textId;

  if (!textId) {
    console.error('textId not found', node);
    return;
  }

  const sharedRoot = ydoc.getMap(YjsEditorKey.data_section) as YSharedRoot;
  const yText = getText(textId, sharedRoot);

  if (!yText) {
    console.error('yText not found', textId);
    return;
  }

  const point = { path, offset };

  const relativeOffset = Math.min(calculateOffsetRelativeToParent(node, point), yText.toJSON().length);

  yText.delete(relativeOffset, text.length);

  Log.debug('applyRemoveText', op, yText.toDelta());
}

function applySetNode(ydoc: Y.Doc, editor: Editor, op: SetNodeOperation, slateContent: Descendant[]) {
  const { newProperties, path, properties } = op;
  // Inline comment anchors are stored as a text delta attribute, so they take
  // the same Yjs `format` path as the formatting marks.
  const leafKeys = [...Object.values(EditorMarkFormat), INLINE_COMMENT_IDS_KEY, 'link_name', 'is_page_link'] as string[];

  const isLeaf =
    Object.keys(newProperties).some((prop: string) => leafKeys.includes(prop)) ||
    (Object.keys(newProperties).length === 0 && Object.keys(properties).some((prop: string) => leafKeys.includes(prop)));
  const isData = Object.keys(newProperties).some((prop: string) => prop === 'data');
  const sharedRoot = ydoc.getMap(YjsEditorKey.data_section) as YSharedRoot;

  Log.debug('applySetNode isLeaf', isLeaf, op);
  if (isLeaf) {
    const node = getNodeAtPath(slateContent, path.slice(0, -1)) as Element;
    const textId = node.textId;

    if (!textId) return;

    const yText = getText(textId, sharedRoot);
    const start = {
      path,
      offset: 0,
    };
    const end = {
      path,
      offset: (getNodeAtPath(slateContent, path) as Text).text.length,
    };

    const startRelativeOffset = Math.min(calculateOffsetRelativeToParent(node, start), yText.toJSON().length);
    const endRelativeOffset = Math.min(calculateOffsetRelativeToParent(node, end), yText.toJSON().length);

    const length = endRelativeOffset - startRelativeOffset;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const formats: Record<string, any> = {
      ...newProperties,
    };

    Object.keys(properties).forEach((key) => {
      if (!(key in newProperties)) {
        formats[key] = null;
      }
    });

    yText.format(startRelativeOffset, length, formats);
    return;
  }

  if (isData) {
    const node = getNodeAtPath(slateContent, path) as Element;
    const blockId = node.blockId as string;

    if (!blockId) {
      console.error('blockId is not found in node', node, newProperties);
      return;
    }

    const block = getBlock(blockId, sharedRoot);

    if ('data' in newProperties) {
      // Legacy rows use the block ID as their Slate textId until an inline
      // edit moves data.delta into the shared text map. Keep both writes atomic.
      const delta = (node.data as BlockData)?.delta;

      if (
        Array.isArray(delta) &&
        !(newProperties.data as BlockData)?.delta &&
        !getText(block.get(YjsEditorKey.block_external_id), sharedRoot)
      ) {
        compatibleDataDeltaToYText(sharedRoot, delta, blockId);
      }

      if (node.type === BlockType.VideoBlock && newProperties.data) {
        writeVideoBlock(block, newProperties.data);
      } else {
        block.set(YjsEditorKey.block_data, serializeBlockData(block.get(YjsEditorKey.block_type), newProperties.data));
      }

      return;
    }
  }

  console.error('set_node operation is not supported', op);
}
