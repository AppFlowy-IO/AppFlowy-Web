import { createEditor, Element } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory } from '@/application/slate-yjs/plugins/withHistory';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, CreatePageResponse, YDoc } from '@/application/types';
import { EditorContextState } from '@/components/editor/EditorContext';

import { turnBookmarkIntoPage } from '../turn-bookmark-into-page';

jest.unmock('lodash-es/isEqual');
const fixtures: ReturnType<typeof setup>[] = [];
beforeEach(() => {
  jest.spyOn(ReactEditor, 'blur').mockImplementation(() => undefined);
  jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());
function setup() {
  const doc = withTestingYDoc('parent') as YDoc;
  const data = { url: 'https://example.com/article', preview_type: 'bookmark', caption: 'Saved caption' };

  slateContentInsertToYData(
    'parent',
    0,
    [{ type: BlockType.LinkPreview, data, children: [{ type: 'text', children: [{ text: '' }] }] } as Element],
    doc
  );
  const editor = withYHistory(
    withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }))
  );

  editor.connect();
  let resolve!: (response: CreatePageResponse) => void;
  const promise = new Promise<CreatePageResponse>((done) => {
    resolve = done;
  });
  const context: EditorContextState = {
    viewId: 'parent',
    workspaceId: 'workspace',
    readOnly: false,
    addPage: jest.fn(() => promise),
    deletePage: jest.fn().mockResolvedValue(undefined),
    openPageModal: jest.fn(),
  };
  const fixture = { editor, doc, context, resolve, id: editor.children[0].blockId!, data };

  fixtures.push(fixture);
  return fixture;
}
afterEach(() =>
  fixtures.splice(0).forEach(({ editor, doc }) => {
    editor.disconnect();
    doc.destroy();
  })
);
it('creates the child with URL and caption and restores the bookmark on Undo', async () => {
  const f = setup();
  const pending = turnBookmarkIntoPage(f.editor, f.context, f.id);

  expect(f.context.addPage).toHaveBeenCalledWith(
    'parent',
    expect.objectContaining({
      page_data: { type: 'page', children: [{ type: 'link_preview', data: f.data, children: [] }] },
    })
  );
  f.resolve({ view_id: 'child' });
  await pending;
  expect(f.context.openPageModal).not.toHaveBeenCalled();
  expect(ReactEditor.focus).toHaveBeenCalledWith(f.editor);
  expect(f.editor.children[0]).toMatchObject({ type: 'sub_page', data: { view_id: 'child' } });
  f.editor.undo();
  expect(f.editor.children[0]).toMatchObject({ type: 'link_preview', data: f.data });
  f.editor.redo();
  expect(f.editor.children[0]).toMatchObject({ type: 'sub_page', data: { view_id: 'child' } });
});
it.each(['edited', 'deleted', 'read-only', 'disconnected'])(
  'cleans up an unused child if the source was %s while creating it',
  async (reason) => {
    const f = setup();
    const pending = turnBookmarkIntoPage(f.editor, f.context, f.id);

    if (reason === 'edited') {
      CustomEditor.setBlockData(f.editor, f.id, { caption: 'Changed' });
      f.editor.flushLocalChanges();
    }
    if (reason === 'deleted') CustomEditor.deleteBlock(f.editor, f.id);
    if (reason === 'read-only') f.editor.readOnly = true;
    if (reason === 'disconnected') f.editor.disconnect();
    f.resolve({ view_id: 'orphan' });
    await pending;
    expect(f.context.deletePage).toHaveBeenCalledWith('orphan');
    expect(f.context.openPageModal).not.toHaveBeenCalled();
    expect(f.editor.children.some((node) => node.type === 'sub_page')).toBe(false);
  }
);
