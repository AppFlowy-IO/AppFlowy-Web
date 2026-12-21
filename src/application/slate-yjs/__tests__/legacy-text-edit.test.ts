import { createEditor, Editor, Node, Text, Transforms } from 'slate';
import * as Y from 'yjs';

import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { CollabOrigin, YDoc, YjsEditorKey } from '@/application/types';

import { getTestingDocData, insertBlock, withTestingYDoc } from './withTestingYjsEditor';

jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('lodash-es/isEqual', () => jest.requireActual('lodash/isEqual'));

const source = '    東京 684 서울 502 台中 387';

function legacyRow() {
  const doc = withTestingYDoc('page') as YDoc;
  const { blocks, textMap } = getTestingDocData(doc);

  for (const id of ['code', 'paragraph']) {
    const data = id === 'code' ? { language: 'text', delta: [{ insert: source }] } : { delta: [] };

    insertBlock({
      doc,
      blockObject: { id, ty: id, relation_id: id + '-children', text_id: '', data: JSON.stringify(data) },
    });
    blocks.get(id).set(YjsEditorKey.block_parent, 'page');
    blocks.get(id).delete(YjsEditorKey.block_external_id);
  }

  const editor = withYHistory(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));

  editor.connect();
  return { doc, editor, textMap, blocks };
}

it.each([
  ['insert', source + ' 京都'],
  ['delete', source.slice(0, -1)],
  ['mark', source],
  ['empty', ' 京都'],
  ['marked leaf', source + ' 京都'],
] as const)('promotes only the edited inline delta and syncs the first %s in one undo step', (action, expected) => {
  const { doc, editor, textMap, blocks } = legacyRow();
  const peer = new Y.Doc() as YDoc;

  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
  const observer = withYjs(createEditor(), peer, { readOnly: true, localOrigin: CollabOrigin.Local });

  observer.connect();
  try {
    const before = yDocToSlateContent(doc);
    const index = action === 'empty' ? 0 : 1;
    const id = index === 0 ? 'paragraph' : 'code';
    const leaf = [index, 0, 0];

    Transforms.select(editor, Editor.end(editor, leaf));
    editor.flushLocalChanges();
    expect(textMap.size).toBe(0);

    if (action === 'mark') {
      Transforms.setNodes<Text>(editor, { bold: true }, { at: leaf });
    } else if (action === 'delete') {
      editor.deleteBackward('character');
    } else if (action === 'marked leaf') {
      Transforms.insertNodes(editor, { text: ' 京都', italic: true });
    } else {
      editor.insertText(' 京都');
    }

    editor.flushLocalChanges();
    expect(Node.string(editor.children[index])).toBe(expected);
    expect(textMap.size).toBe(1);
    expect(textMap.get(id).toString()).toBe(expected);
    expect(blocks.get(id).get(YjsEditorKey.block_external_id)).toBe(id);
    expect(blocks.get(id).get(YjsEditorKey.block_external_type)).toBe('text');
    expect(JSON.parse(blocks.get(id).get(YjsEditorKey.block_data))).toEqual(index ? { language: 'text' } : {});
    if (action === 'mark') expect(textMap.get(id).toDelta()[0].attributes).toEqual({ bold: true });
    if (action === 'marked leaf') expect(textMap.get(id).toDelta()[1].attributes).toEqual({ italic: true });
    const after = yDocToSlateContent(doc);

    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc, Y.encodeStateVector(peer)), CollabOrigin.Remote);
    expect(yDocToSlateContent(peer)).toEqual(after);
    expect(Node.string(observer.children[index])).toBe(expected);
    editor.undo();
    expect(yDocToSlateContent(doc)).toEqual(before);
    editor.redo();
    expect(yDocToSlateContent(doc)).toEqual(after);
    expect(Node.string(editor.children[index])).toBe(expected);
  } finally {
    observer.disconnect();
    editor.disconnect();
    editor.undoManager.destroy();
    peer.destroy();
    doc.destroy();
  }
});

it('reuses the promoted text when a peer edits the new row', () => {
  const { doc, editor, textMap } = legacyRow();
  const peer = new Y.Doc() as YDoc;

  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
  const other = withYjs(createEditor(), peer, { readOnly: false, localOrigin: CollabOrigin.Local });

  other.connect();
  try {
    Transforms.insertText(editor, ' 京都', { at: Editor.end(editor, [1, 0]) });
    editor.flushLocalChanges();
    const promoted = textMap.get('code');

    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc, Y.encodeStateVector(peer)), CollabOrigin.Remote);
    Transforms.insertText(other, ' 부산', { at: Editor.end(other, [1, 0]) });
    other.flushLocalChanges();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)), CollabOrigin.Remote);
    expect(textMap.get('code')).toBe(promoted);
    expect(promoted.toString()).toBe(source + ' 京都 부산');
    expect(Node.string(editor.children[1])).toBe(promoted.toString());
    expect(yDocToSlateContent(peer)).toEqual(yDocToSlateContent(doc));
  } finally {
    other.disconnect();
    editor.disconnect();
    editor.undoManager.destroy();
    peer.destroy();
    doc.destroy();
  }
});
