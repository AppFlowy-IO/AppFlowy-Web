import { YjsEditor } from '@/application/slate-yjs';
import { ERROR_CODE } from '@/application/constants';
import { CustomEditor } from '@/application/slate-yjs/command';
import { findSlateEntryByBlockId } from '@/application/slate-yjs/utils/editor';
import { BlockType, VideoBlockData } from '@/application/types';
import { FileHandler } from '@/utils/file';

import { retryVideoUpload, uploadVideoBlocks } from '../video-upload';
import { isVideoUploading } from '../video-upload-state';

jest.mock('@/application/slate-yjs/command', () => ({
  CustomEditor: { setBlockData: jest.fn(), addBelowBlock: jest.fn() },
}));
jest.mock('@/application/slate-yjs/utils/editor', () => ({ findSlateEntryByBlockId: jest.fn() }));
jest.mock('@/utils/file', () => ({ FileHandler: jest.fn() }));
const file = new File(['test'], 'report.mp4', { type: 'video/mpeg' });
const cleanup = jest.fn().mockResolvedValue(undefined);
const releaseUrl = jest.fn();
let current: { type: BlockType; data: VideoBlockData } | undefined;
let editor: YjsEditor;
const storage = () => ({
  handleFileUpload: jest.fn().mockResolvedValue({ id: 'local-file', url: 'blob:file' }),
  getStoredFile: jest.fn().mockResolvedValue({ file, url: 'blob:retry' }),
  cleanup,
  releaseUrl,
});
beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(YjsEditor, 'connected').mockReturnValue(true);
  editor = { readOnly: false, isElementReadOnly: () => false, flushLocalChanges: jest.fn() } as unknown as YjsEditor;
  current = { type: BlockType.VideoBlock, data: {} };
  (findSlateEntryByBlockId as jest.Mock).mockImplementation(() => (current ? [current, [0]] : undefined));
  (CustomEditor.setBlockData as jest.Mock).mockImplementation((_editor, _id, data) => {
    if (current) current.data = { ...current.data, ...data };
  });
  (FileHandler as jest.Mock).mockImplementation(storage);
});
afterEach(() => jest.restoreAllMocks());
it('uploads videos, with desktop metadata and without a second confirmation', async () => {
  const onStarted = jest.fn();
  const uploadFile = jest.fn(async () => {
    expect(onStarted).toHaveBeenCalledTimes(1);
    return 'https://example.com/report.mp4';
  });

  await uploadVideoBlocks({ editor, blockId: 'file', files: [file], uploadFile, onStarted });
  expect(current).toMatchObject({
    type: BlockType.VideoBlock,
    data: {
      name: file.name,
      url_type: 'cloud',
      url: 'https://example.com/report.mp4',
      pending_upload_id: '',
      retry_local_url: '',
    },
  });
  expect(cleanup).toHaveBeenCalledWith('local-file');
  expect(releaseUrl).toHaveBeenCalledWith('local-file');
  expect(isVideoUploading(editor, 'file')).toBe(false);
});
it.each(['deleted', 'replaced', 'converted'])('ignores upload completion after the block is %s', async (action) => {
  await uploadVideoBlocks({
    editor,
    blockId: 'file',
    files: [file],
    uploadFile: async () => {
      if (action === 'deleted') current = undefined;
      else if (action === 'converted') current!.type = BlockType.Paragraph;
      else current!.data = { url: 'https://example.com/new.txt', name: 'new.txt' };
      return 'https://example.com/old.mp4';
    },
  });
  expect(CustomEditor.setBlockData).toHaveBeenCalledTimes(1);
  expect(cleanup).toHaveBeenCalledWith('local-file');
  expect(isVideoUploading(editor, 'file')).toBe(false);
});
it.each(['editor', 'block'])(
  'retains the local file when %s access changes and permits retry after restoration',
  async (permission) => {
    await uploadVideoBlocks({
      editor,
      blockId: 'file',
      files: [file],
      uploadFile: async () => {
        if (permission === 'editor') editor.readOnly = true;
        else editor.isElementReadOnly = () => true;
        return 'https://example.com/file.mp4';
      },
    });
    expect(cleanup).not.toHaveBeenCalled();
    expect(current?.data.retry_local_url).toBe('local-file');
    expect(current?.data.url).toBe('');
    editor.readOnly = false;
    editor.isElementReadOnly = () => false;
    await retryVideoUpload(editor, 'file', async () => 'https://example.com/file.mp4');
    expect(current?.data).toMatchObject({
      url: 'https://example.com/file.mp4',
      retry_local_url: '',
      pending_upload_id: '',
      upload_error: false,
    });
    expect(cleanup).toHaveBeenCalledTimes(1);
  }
);
it('keeps failed uploads retryable and reports the original quota error', async () => {
  const error = { code: 1017, sourceDomain: 'appflowy.server' };
  const onError = jest.fn();

  await uploadVideoBlocks({
    editor,
    blockId: 'file',
    files: [file],
    uploadFile: async () => {
      throw error;
    },
    onError,
  });
  expect(onError).toHaveBeenCalledWith(error);
  expect(current?.data).toMatchObject({ retry_local_url: 'local-file', pending_upload_id: '', upload_error: true });
  expect(cleanup).not.toHaveBeenCalled();
  expect(isVideoUploading(editor, 'file')).toBe(false);
});
it('still uploads when IndexedDB has no quota', async () => {
  (FileHandler as jest.Mock).mockImplementation(() => ({
    ...storage(),
    handleFileUpload: jest.fn().mockRejectedValue(new Error('quota')),
  }));
  await uploadVideoBlocks({
    editor,
    blockId: 'file',
    files: [file],
    uploadFile: async () => 'https://example.com/file.mp4',
  });
  expect(current?.data.url).toBe('https://example.com/file.mp4');
});

it('allows status-only changes while local staging is pending', async () => {
  (FileHandler as jest.Mock).mockImplementation(() => ({
    ...storage(),
    handleFileUpload: async () => {
      current!.data = { ...current!.data, caption: 'Edited while staging', size_factor: 0.5 };
      return { id: 'local-file', url: 'blob:file' };
    },
  }));
  await uploadVideoBlocks({
    editor,
    blockId: 'file',
    files: [file],
    uploadFile: async () => 'https://example.com/video.mp4',
  });
  expect(current?.data).toMatchObject({
    url: 'https://example.com/video.mp4',
    caption: 'Edited while staging',
    size_factor: 0.5,
  });
});
it.each(['removed', 'changed', 'read-only'])(
  'cleans up staging if the original target is %s before persistence finishes',
  async (action) => {
    (FileHandler as jest.Mock).mockImplementation(() => ({
      ...storage(),
      handleFileUpload: async () => {
        if (action === 'removed') current = undefined;
        else if (action === 'changed') current!.data = { url: 'https://example.com/other.txt' };
        else editor.readOnly = true;
        return { id: 'local-file', url: 'blob:file' };
      },
    }));
    const uploadFile = jest.fn();

    await uploadVideoBlocks({ editor, blockId: 'file', files: [file], uploadFile });
    expect(uploadFile).not.toHaveBeenCalled();
    expect(CustomEditor.setBlockData).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledWith('local-file');
  }
);
it.each(['deleted', 'replaced', 'read-only'])('does not commit a late retry after %s', async (action) => {
  current!.data = { retry_local_url: 'local-file' };
  await retryVideoUpload(editor, 'file', async () => {
    if (action === 'deleted') current = undefined;
    else if (action === 'replaced') current!.data = { url: 'https://example.com/replaced.txt' };
    else editor.readOnly = true;
    return 'https://example.com/file.mp4';
  });
  expect(CustomEditor.setBlockData).not.toHaveBeenCalled();
  expect(cleanup).not.toHaveBeenCalled();
  expect(releaseUrl).toHaveBeenCalled();
});
it('does not treat a new unsupported desktop type as editable', async () => {
  current!.data = { url_type: 'unsupported' as never };
  const uploadFile = jest.fn();

  await uploadVideoBlocks({ editor, blockId: 'file', files: [file], uploadFile });
  expect(uploadFile).not.toHaveBeenCalled();
  expect(FileHandler).not.toHaveBeenCalled();
});

it.each([ERROR_CODE.SINGLE_UPLOAD_LIMIT_EXCEEDED, ERROR_CODE.FILE_STORAGE_LIMIT_EXCEEDED])(
  'persists quota code %s independently of server wording and does not retry a terminal rejection',
  async (code) => {
    const uploadFile = jest.fn().mockRejectedValue({ code, sourceDomain: 'appflowy.server', message: 'Rejected' });
    await uploadVideoBlocks({ editor, blockId: 'file', files: [file], uploadFile });
    expect(current?.data).toMatchObject({ upload_error: true, upload_error_code: code, retry_local_url: 'local-file' });
    await retryVideoUpload(editor, 'file', uploadFile);
    expect(uploadFile).toHaveBeenCalledTimes(1);
    expect(cleanup).not.toHaveBeenCalled();
    await uploadVideoBlocks({
      editor,
      blockId: 'file',
      files: [file],
      uploadFile: async () => 'https://example.com/smaller.mp4',
    });
    expect(current?.data).toMatchObject({
      upload_error: false,
      upload_error_code: null,
      url: 'https://example.com/smaller.mp4',
    });
  }
);

it('a caption or resize during upload survives its completion', async () => {
  await uploadVideoBlocks({
    editor,
    blockId: 'file',
    files: [file],
    uploadFile: async () => {
      current!.data = { ...current!.data, caption: 'Still editing', size_factor: 0.5 };
      return 'https://example.com/uploaded.mp4';
    },
  });
  expect(current?.data).toMatchObject({
    caption: 'Still editing',
    size_factor: 0.5,
    url: 'https://example.com/uploaded.mp4',
  });
});
