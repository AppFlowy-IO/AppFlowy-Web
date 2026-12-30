import { createEditor, Editor, Node, Text, Transforms } from 'slate';
import * as Y from 'yjs';

import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, YDoc, YjsEditorKey } from '@/application/types';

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
    const before = Node.string(editor);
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
    expect(Node.string(editor)).toBe(before);
    // Undo restores the original text and marks without deleting the shared container.
    expect(textMap.get(id).toDelta()).toEqual(index ? [{ insert: source }] : []);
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

it.each(['mark', 'insert'])('keeps split leaves in place for a first partial %s', (action) => {
  const { doc, editor, textMap } = legacyRow();

  try {
    const path = [1, 0, 0];
    const end = action === 'mark' ? 6 : 4;

    Transforms.select(editor, { anchor: { path, offset: 4 }, focus: { path, offset: end } });
    editor.addMark('bold', true);
    if (action === 'insert') editor.insertText('京都');
    editor.flushLocalChanges();

    expect(textMap.get('code').toDelta()).toEqual([
      { insert: source.slice(0, 4) },
      { insert: action === 'mark' ? '東京' : '京都', attributes: { bold: true } },
      { insert: source.slice(end) },
    ]);
    expect(Node.string(editor.children[1])).toBe(textMap.get('code').toString());
  } finally {
    editor.disconnect();
    editor.undoManager.destroy();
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

it.each([false, true])('preserves concurrent first edits through Undo (language changed=%s)', (changeLanguage) => {
  const { doc, editor, textMap } = legacyRow();
  const peer = new Y.Doc() as YDoc;

  Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
  const other = withYHistory(withYjs(createEditor(), peer, { readOnly: false, localOrigin: CollabOrigin.Local }));
  const send = (from: Y.Doc, to: Y.Doc) =>
    Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)), CollabOrigin.Remote);

  other.connect();
  try {
    if (changeLanguage) {
      const data = JSON.parse(getTestingDocData(doc).blocks.get('code').get(YjsEditorKey.block_data));

      Transforms.setNodes(editor, { data: { ...data, language: 'javascript' } }, { at: [1] });
      editor.flushLocalChanges();
      editor.undoManager.stopCapturing();
    }
    const ids = [doc.clientID, peer.clientID];

    Transforms.insertText(editor, '京都 ', { at: Editor.start(editor, [1, 0]) });
    editor.flushLocalChanges();
    Transforms.insertText(other, ' 부산', { at: Editor.end(other, [1, 0]) });
    other.flushLocalChanges();
    send(peer, doc);
    send(doc, peer);
    expect([doc.clientID, peer.clientID]).toEqual(ids);
    expect(textMap.get('code').toString()).toBe('京都 ' + source + ' 부산');
    expect(Node.string(editor.children[1])).toBe(textMap.get('code').toString());
    expect(other.children).toEqual(editor.children);
    editor.undo();
    send(doc, peer);
    expect(textMap.get('code').toString()).toBe(source + ' 부산');
    expect(other.children).toEqual(editor.children);
    expect(yDocToSlateContent(peer)).toEqual(yDocToSlateContent(doc));
  } finally {
    other.disconnect();
    other.undoManager.destroy();
    editor.disconnect();
    editor.undoManager.destroy();
    peer.destroy();
    doc.destroy();
  }
});

it.each([4, 6])('restores a mid-line selection ending at %i after the first Undo', async (offset) => {
  const { doc, editor } = legacyRow();

  try {
    const path = [1, 0, 0];
    const range = { anchor: { path, offset: 4 }, focus: { path, offset } };

    Transforms.select(editor, range);
    await Promise.resolve();
    if (offset === 4) editor.insertText('京都');
    else editor.addMark('bold', true);
    await Promise.resolve();
    editor.undo();
    expect(Node.string(editor.children[1])).toBe(source);
    expect(editor.selection).toEqual(range);
  } finally {
    editor.disconnect();
    editor.undoManager.destroy();
    doc.destroy();
  }
});

it.each<[string, (editor: Editor) => void]>([
  [
    'Backspace in it',
    (editor) => {
      Transforms.select(editor, Editor.start(editor, [1]));
      CustomEditor.deleteBlockBackward(editor);
    },
  ],
  [
    'Delete at the end of the line above',
    (editor) => {
      Transforms.select(editor, Editor.end(editor, [0]));
      CustomEditor.deleteBlockForward(editor);
    },
  ],
])('removes a blank line below a row that has not been edited yet with %s', (_name, press) => {
  const doc = withTestingYDoc('page') as YDoc;
  const { blocks, childrenMap } = getTestingDocData(doc);

  for (const [index, id] of ['old', 'blank', 'end'].entries()) {
    const block = insertBlock({
      doc,
      prevBlockId: ['old', 'blank', 'end'][index - 1],
      blockObject: {
        id,
        ty: BlockType.Paragraph,
        relation_id: id + '-children',
        text_id: id,
        data: JSON.stringify(id === 'old' ? { delta: [{ insert: source }] } : {}),
      },
    });

    blocks.get(id).set(YjsEditorKey.block_parent, 'page');
    childrenMap.set(id + '-children', new Y.Array());
    if (id === 'old') blocks.get(id).delete(YjsEditorKey.block_external_id);
    else block.applyDelta(id === 'end' ? [{ insert: 'End' }] : []);
  }

  const editor = withYHistory(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));
  const lines = () => editor.children.map((node) => Node.string(node));

  editor.connect();
  try {
    expect(lines()).toEqual([source, '', 'End']);
    press(editor);
    editor.flushLocalChanges();
    expect(lines()).toEqual([source, 'End']);
    editor.undo();
    expect(lines()).toEqual([source, '', 'End']);
    editor.redo();
    expect(lines()).toEqual([source, 'End']);
    expect(yDocToSlateContent(doc)?.children.map((node) => Node.string(node))).toEqual([source, 'End']);
  } finally {
    editor.disconnect();
    editor.undoManager.destroy();
    doc.destroy();
  }
});
