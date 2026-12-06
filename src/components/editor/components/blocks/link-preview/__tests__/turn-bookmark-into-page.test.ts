import { createEditor, Element } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import type { FirstBodyOwner } from '@/application/row-document/first-body-owner';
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
function setup(insideCell = false) {
  const doc = withTestingYDoc('parent') as YDoc;
  const data = { url: 'https://example.com/article', preview_type: 'bookmark', caption: 'Saved caption' };
  const children = [{ type: 'text', children: [{ text: '' }] }];
  const parent = insideCell
    ? slateContentInsertToYData('parent', 0, [{ type: BlockType.SimpleTableCellBlock, children } as Element], doc)[0]
    : 'parent';
  const [id] = slateContentInsertToYData(parent, 0, [{ type: BlockType.LinkPreview, data, children } as Element], doc);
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
  const fixture = { editor, doc, context, resolve, id, data };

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

it('keeps focus in the input the user chose during page creation', async () => {
  const f = setup();
  const pending = turnBookmarkIntoPage(f.editor, f.context, f.id);
  const input = document.createElement('input');

  document.body.append(input);
  try {
    input.focus();
    f.resolve({ view_id: 'child' });
    await pending;
    expect(f.editor.children[0]).toMatchObject({ type: 'sub_page', data: { view_id: 'child' } });
    expect(ReactEditor.focus).not.toHaveBeenCalled();
  } finally {
    input.remove();
  }
});

it('lets two bookmarks create separate pages while ignoring a repeated click on the same one', async () => {
  const f = setup();
  const second = CustomEditor.duplicateBlock(f.editor, f.id, f.id);
  const addPage = jest.mocked(f.context.addPage!);

  expect(second).toBeTruthy();
  const firstRequest = turnBookmarkIntoPage(f.editor, f.context, f.id);

  await turnBookmarkIntoPage(f.editor, f.context, f.id);
  addPage.mockResolvedValueOnce({ view_id: 'second' });
  await turnBookmarkIntoPage(f.editor, f.context, second!);
  f.resolve({ view_id: 'first' });
  await firstRequest;
  expect(addPage).toHaveBeenCalledTimes(2);
  expect(f.editor.children.map((child) => child.data)).toEqual([{ view_id: 'first' }, { view_id: 'second' }]);
});

it('does not create a folder page for a detached first row-page body', async () => {
  const f = setup();

  f.editor.firstBody = {} as FirstBodyOwner;
  await turnBookmarkIntoPage(f.editor, f.context, f.id);
  expect(f.context.addPage).not.toHaveBeenCalled();
  expect(f.editor.children[0].type).toBe(BlockType.LinkPreview);
});

it('does not create a subpage inside a simple table cell', async () => {
  const f = setup(true);

  expect(f.editor.children[0].children).toEqual(expect.arrayContaining([expect.objectContaining({ blockId: f.id })]));
  await turnBookmarkIntoPage(f.editor, f.context, f.id);
  expect(f.context.addPage).not.toHaveBeenCalled();
});
