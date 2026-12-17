import { createEditor, Editor, Node, Transforms } from 'slate';
import * as Y from 'yjs';

import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { createBlock, initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import { BlockType, CollabOrigin, YDoc, YjsEditorKey } from '@/application/types';

import { getTestingDocData } from './withTestingYjsEditor';

jest.mock('nanoid');
jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('lodash-es/isEqual', () => jest.requireActual('lodash/isEqual'));

function paragraphs(lines: string[]) {
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc);
  const { sharedRoot, childrenMap, textMap, pageId } = getTestingDocData(doc);
  const ids = lines.map((line) => {
    const block = createBlock(sharedRoot, { ty: BlockType.Paragraph, data: {} });
    const id = block.get(YjsEditorKey.block_id);

    block.set(YjsEditorKey.block_parent, pageId);
    childrenMap.get(pageId).push([id]);
    textMap.get(id).insert(0, line);
    return id;
  });
  const editor = withYHistory(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));

  editor.connect();
  return { doc, editor, ids };
}

it.each([true, false])('keeps the unselected paragraph when the range is backward=%s', (backward) => {
  const { doc, editor, ids } = paragraphs(['Alpha', 'Middle', 'Next', 'Omega']);
  const remote = new Y.Doc();

  try {
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc));
    const suffix = getTestingDocData(remote).textMap.get(ids[3]);

    suffix.insert(suffix.length, ' 追加');
    const start = Editor.start(editor, [1]);
    const end = Editor.start(editor, [3]);

    Transforms.select(editor, backward ? { anchor: end, focus: start } : { anchor: start, focus: end });
    if (backward) CustomEditor.deleteBlockBackward(editor);
    else CustomEditor.deleteBlockForward(editor);

    expect(editor.children.map(Node.string)).toEqual(['Alpha', 'Omega']);
    expect(editor.selection?.anchor).toEqual(Editor.start(editor, [1]));
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(remote), CollabOrigin.Remote);
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc));
    expect(editor.children.map(Node.string)).toEqual(['Alpha', 'Omega 追加']);
    for (const replica of [doc, remote]) {
      const { childrenMap, pageId, textMap } = getTestingDocData(replica);

      expect(childrenMap.get(pageId).toArray()).toEqual([ids[0], ids[3]]);
      expect(textMap.get(ids[3]).toString()).toBe('Omega 追加');
    }
    editor.undo();
    expect(editor.children.map(Node.string)).toEqual(['Alpha', 'Middle', 'Next', 'Omega 追加']);
    editor.redo();
    expect(editor.children.map(Node.string)).toEqual(['Alpha', 'Omega 追加']);
  } finally {
    editor.disconnect();
    editor.undoManager.destroy();
    doc.destroy();
    remote.destroy();
  }
});

it('still joins a partial first paragraph to the following line', () => {
  const { doc, editor } = paragraphs(['Middle', 'Omega']);

  try {
    const anchor = { ...Editor.start(editor, [0]), offset: 3 };

    Transforms.select(editor, { anchor, focus: Editor.start(editor, [1]) });
    CustomEditor.deleteBlockBackward(editor);
    expect(editor.children.map(Node.string)).toEqual(['MidOmega']);
  } finally {
    editor.disconnect();
    editor.undoManager.destroy();
    doc.destroy();
  }
});
