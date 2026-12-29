import { waitFor } from '@testing-library/react';
import { createEditor, Element } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import { withYjs, YjsEditor } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { AlignType, BlockType, CollabOrigin, YjsEditorKey } from '@/application/types';
import { withInsertData } from '@/components/editor/plugins/withInsertData';

jest.mock('@/utils/file', () => ({
  FileHandler: jest.fn().mockImplementation(() => ({
    handleFileUpload: async (file: File) => ({ id: file.name, url: `blob:${file.name}` }),
    cleanup: async () => undefined,
    releaseUrl: () => undefined,
  })),
}));

const editors: YjsEditor[] = [];
beforeEach(() => jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined));
function setup() {
  const doc = withTestingYDoc('video-clipboard');
  slateContentInsertToYData(
    'video-clipboard',
    0,
    [
      {
        type: BlockType.Paragraph,
        data: {},
        children: [{ type: YjsEditorKey.text, children: [{ text: '' }] }],
      } as Element,
    ],
    doc
  );
  const editor = withInsertData(
    withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }))
  ) as YjsEditor;
  editor.connect();
  editor.select(editor.start([0]));
  editor.uploadFile = async (file) => `https://example.com/${file.name}`;
  editors.push(editor);
  URL.revokeObjectURL = jest.fn();
  return editor;
}
afterEach(() => {
  jest.restoreAllMocks();
  for (const editor of editors.splice(0)) {
    editor.disconnect();
    editor.sharedRoot.doc?.destroy();
  }
});

it('skips pasted files when the editor has no insertion point', () => {
  const editor = setup();
  const upload = jest.fn();
  editor.uploadFile = upload;
  editor.deselect();
  editor.insertData({
    files: [new File(['mp4'], 'video.mp4', { type: 'video/mp4' })],
    getData: () => '',
    types: ['Files'],
  } as unknown as DataTransfer);
  expect(editor.selection).toBeNull();
  expect(editor.children).toHaveLength(1);
  expect(editor.children[0]).toMatchObject({ type: BlockType.Paragraph });
  expect(upload).not.toHaveBeenCalled();
});

it('pastes Videos as Video blocks and other attachments as file blocks in original order', async () => {
  const editor = setup();
  editor.insertData({
    files: [
      new File(['mp4'], 'first.mp4', { type: 'video/mp4' }),
      new File(['mp4'], 'second.MP4'),
      new File(['text'], 'notes.txt', { type: 'text/plain' }),
    ],
    getData: () => '',
    types: ['Files'],
  } as unknown as DataTransfer);
  await waitFor(() => expect(editor.children).toHaveLength(4));
  await waitFor(() =>
    expect(editor.children[0]).toMatchObject({
      type: BlockType.VideoBlock,
      data: { url: 'https://example.com/first.mp4', pending_upload_id: '' },
    })
  );
  expect(editor.children[1]).toMatchObject({ type: BlockType.VideoBlock, data: { name: 'second.MP4' } });
  expect(editor.children[2]).toMatchObject({ type: BlockType.FileBlock, data: { name: 'notes.txt' } });
});
it('pastes copied Flutter Video data without losing layout/caption or reusing the source block ID', () => {
  const editor = setup();
  const data = {
    url: 'https://example.com/report.mp4',
    url_type: 'cloud',
    width: 640,
    height: 360,
    size_factor: 0.5,
    align: AlignType.Right,
    caption: 'Read me',
  };
  const source = {
    type: BlockType.VideoBlock,
    blockId: 'source-mp4',
    data,
    children: [{ type: YjsEditorKey.text, children: [{ text: '' }] }],
  };
  const encoded = window.btoa(encodeURIComponent(JSON.stringify([source])));
  editor.insertData({
    files: [],
    types: ['application/x-appflowy-fragment'],
    getData: (type: string) => (type === 'application/x-appflowy-fragment' ? encoded : ''),
  } as unknown as DataTransfer);
  const copied = editor.children.find((node) => 'type' in node && node.type === BlockType.VideoBlock) as Element;
  expect(copied).toMatchObject({ type: BlockType.VideoBlock, data });
  expect(copied.blockId).not.toBe('source-mp4');
  editor.flushLocalChanges();
  expect(yDocToSlateContent(editor.sharedRoot.doc!).children[0]).toMatchObject({ type: BlockType.VideoBlock, data });
});
