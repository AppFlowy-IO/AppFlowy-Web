import { createEditor, Editor, Text, Transforms } from 'slate';
import { withReact } from 'slate-react';
import * as Y from 'yjs';

import { getTestingDocData, insertBlock, withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, YDoc, YjsEditorKey } from '@/application/types';
import { prepareInlineLinkEdit, removeInlineLink } from '@/components/editor/components/leaf/href/inline-link-range';

import { inlineLinkBlock, replaceInlineLinkWithBlock } from '../inline-link-block';

jest.unmock('lodash-es/isEqual');

it.each(['insert', 'remove', 'rename'] as const)('persists a legacy link edit (%s) in a single undo step', (action) => {
  const doc = withTestingYDoc('page') as YDoc;
  const blockId = 'original-block';
  const url = 'https://example.org';
  const delta = [
    { insert: 'Prefix ' },
    { insert: 'Old', attributes: action === 'insert' ? { bold: true } : { href: url } },
    { insert: ' suffix', attributes: { italic: true } },
  ];

  insertBlock({
    doc,
    blockObject: {
      id: blockId,
      ty: 'paragraph',
      relation_id: 'original-children',
      text_id: 'missing-external-text',
      data: JSON.stringify({ delta, align: 'center' }),
    },
  });
  const { blocks, textMap } = getTestingDocData(doc);

  blocks.get(blockId).set(YjsEditorKey.block_parent, 'page');
  const before = yDocToSlateContent(doc);
  const editor = withYHistory(
    withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }))
  );
  const peer = new Y.Doc() as YDoc;

  try {
    editor.connect();
    const range = Editor.range(editor, [0, 0, 1]);

    Editor.withoutNormalizing(editor, () => {
      prepareInlineLinkEdit(editor, range);
      if (action === 'insert') {
        Transforms.setNodes<Text>(editor, { href: url }, { at: range, match: Text.isText });
      } else if (action === 'remove') {
        removeInlineLink(editor, range);
      } else {
        Transforms.select(editor, range);
        Transforms.delete(editor);
        Transforms.insertNodes(editor, { text: 'New', href: url, link_name: 'New', is_page_link: undefined });
      }
    });
    editor.flushLocalChanges();
    const after = yDocToSlateContent(doc);

    expect(after!.children[0].data).toEqual({ align: 'center' });
    expect(textMap.get(blockId)?.toString()).toBe(action === 'rename' ? 'Prefix New suffix' : 'Prefix Old suffix');
    expect(JSON.stringify(after).includes(url)).toBe(action !== 'remove');
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
    expect(yDocToSlateContent(peer)).toEqual(after);
    editor.undo();
    expect(yDocToSlateContent(doc)).toEqual(before);
    expect(editor.children[0].children[0]).toEqual(before!.children[0].children[0]);
    editor.redo();
    expect(yDocToSlateContent(doc)).toEqual(after);
    expect(editor.children[0].children[0]).toEqual(after!.children[0].children[0]);
  } finally {
    editor.disconnect();
    peer.destroy();
    doc.destroy();
  }
});

it.each([
  ['url', true],
  ['url', false],
  ['mention', true],
  ['mention', false],
] as const)('converts a legacy %s with surrounding text = %s in one undoable operation', (kind, surrounding) => {
  const url = 'https://example.org/legacy';
  const label = 'Saved link';
  const doc = withTestingYDoc('page') as YDoc;
  const { blocks, textMap } = getTestingDocData(doc);
  const blockId = 'original-block';
  const textId = kind === 'url' ? '' : 'missing-external-text';
  const link =
    kind === 'url'
      ? { insert: label, attributes: { href: url } }
      : { insert: '@', attributes: { mention: { type: 'externalLink', url, link_name: label } } };
  const delta = surrounding
    ? [{ insert: 'Prefix ', attributes: { bold: true } }, link, { insert: ' suffix', attributes: { italic: true } }]
    : [link];

  insertBlock({
    doc,
    blockObject: {
      id: blockId,
      ty: 'paragraph',
      relation_id: 'original-children',
      text_id: textId,
      data: JSON.stringify({ delta, align: 'center' }),
    },
  });
  const original = blocks.get(blockId);

  original.set(YjsEditorKey.block_parent, 'page');
  if (!textId) original.delete(YjsEditorKey.block_external_id);
  const before = yDocToSlateContent(doc);
  const editor = withYHistory(
    withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }))
  );
  const reopened = new Y.Doc() as YDoc;

  try {
    editor.connect();
    const range = Editor.range(editor, [0, 0, surrounding ? 1 : 0]);

    replaceInlineLinkWithBlock(editor, blockId, range, inlineLinkBlock(url, 'bookmark', { link_name: label }));
    const after = yDocToSlateContent(doc);
    expect(editor.children).toEqual(after!.children);
    const card = after!.children[surrounding ? 1 : 0];

    expect(card).toMatchObject({ type: BlockType.LinkPreview, data: { url, link_name: label } });
    if (surrounding) {
      const [prefix, , suffix] = after!.children;

      expect(prefix).toMatchObject({
        blockId,
        relationId: 'original-children',
        children: [{ type: 'text', children: [{ text: 'Prefix ', bold: true }] }],
      });
      expect(prefix.data).toEqual({ align: 'center' });
      expect(suffix).toMatchObject({ children: [{ type: 'text', children: [{ text: ' suffix', italic: true }] }] });
      expect(original.get(YjsEditorKey.block_external_id)).toBe(textId || blockId);
    }
    editor.undo();
    expect(yDocToSlateContent(doc)).toEqual(before);
    // Slate normalizes away the trailing empty leaf that the legacy full
    // reader can produce. Compare the visible text row, including its marks.
    expect(editor.children).toHaveLength(1);
    expect(editor.children[0].blockId).toBe(blockId);
    expect(editor.children[0].children[0]).toEqual(before!.children[0].children[0]);
    expect(textMap.has(textId || blockId)).toBe(false);
    editor.redo();
    expect(yDocToSlateContent(doc)).toEqual(after);
    expect(editor.children).toEqual(after!.children);
    Y.applyUpdate(reopened, Y.encodeStateAsUpdate(doc));
    expect(yDocToSlateContent(reopened)).toEqual(after);
  } finally {
    editor.disconnect();
    doc.destroy();
    reopened.destroy();
  }
});
