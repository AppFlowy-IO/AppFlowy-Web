import { waitFor } from '@testing-library/react';
import { createEditor, Element } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import { withYjs, YjsEditor } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, FileBlockData, YjsEditorKey } from '@/application/types';
import { withInsertData } from '@/components/editor/plugins/withInsertData';

import { isFileUploading } from './file-upload';

jest.mock('@/utils/file', () => ({
  FileHandler: jest.fn().mockImplementation(() => ({
    handleFileUpload: async (file: File) => ({ id: file.name, url: `blob:${file.name}` }),
    cleanup: async () => undefined,
  })),
}));

const editors: YjsEditor[] = [];
beforeEach(() => jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined));
function setup() {
  const doc = withTestingYDoc('file-clipboard');
  slateContentInsertToYData(
    'file-clipboard',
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


it.each(['success', 'reject', 'empty', 'replacement'])('settles only the active dropped file on %s', async (outcome) => {
  const editor = setup();
  let resolve!: (url: string) => void;
  let reject!: (error: Error) => void;

  editor.uploadFile = () => new Promise<string>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  editor.insertData({
    files: [new File(['hello'], '資料.txt', { type: 'text/plain' })],
    getData: () => '',
    types: ['Files'],
  } as unknown as DataTransfer);
  const data = () => (editor.children[0] as Element).data as FileBlockData;

  await waitFor(() => expect(isFileUploading(data().pending_upload_id)).toBe(true));
  const id = data().pending_upload_id;

  expect(data().retry_local_url).toBe('資料.txt');
  expect(data().upload_error).toBeFalsy();
  if (outcome === 'replacement') {
    CustomEditor.setBlockData(editor, (editor.children[0] as Element).blockId!, {
      pending_upload_id: 'replacement',
    } as FileBlockData);
  }

  if (outcome === 'reject') reject(new Error('offline'));
  else resolve(outcome === 'success' ? 'https://example.com/file' : '');

  await waitFor(() => expect(isFileUploading(id)).toBe(false));
  if (outcome === 'success') {
    expect(data()).toMatchObject({ url: 'https://example.com/file', pending_upload_id: '', retry_local_url: '' });
  } else if (outcome === 'replacement') {
    expect(data().pending_upload_id).toBe('replacement');
    expect(data().upload_error).toBeFalsy();
  } else {
    expect(data()).toMatchObject({ pending_upload_id: '', retry_local_url: '資料.txt', upload_error: true });
  }
});
