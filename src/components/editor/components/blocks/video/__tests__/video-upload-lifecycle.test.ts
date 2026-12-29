import { act, renderHook } from '@testing-library/react';
import { createEditor, Element } from 'slate';
import { withReact } from 'slate-react';

import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, VideoBlockData, YDoc } from '@/application/types';
import { FileHandler } from '@/utils/file';

import { uploadVideoBlocks, retryVideoUpload } from '../video-upload';
import { isVideoUploading } from '../video-upload-state';
import { useVideoUploadAccount } from '../video-upload-ownership';

it.each(['staging', 'upload', 'retry'])(
  'rejects stale %s work after switching away from and back to the same account',
  async (stage) => {
    const doc = withTestingYDoc('parent') as YDoc;
    const file = new File(['video'], 'report.mp4', { type: 'video/mpeg' });
    let finish!: () => void;
    const deferred = new Promise<void>((resolve) => {
      finish = resolve;
    });
    let start!: () => void;
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    const cleanup = jest.fn().mockResolvedValue(undefined);

    (FileHandler as jest.Mock).mockImplementation(() => ({
      handleFileUpload: async () => {
        if (stage === 'staging') {
          start();
          await deferred;
        }
        return { id: 'local-file', url: 'blob:local' };
      },
      getStoredFile: async () => ({ file, url: 'blob:local' }),
      releaseUrl: jest.fn(),
      cleanup,
    }));
    slateContentInsertToYData(
      'parent',
      0,
      [
        {
          type: BlockType.VideoBlock,
          data: stage === 'retry' ? { url: '', retry_local_url: 'local-file', name: file.name } : {},
          children: [{ type: 'text', children: [{ text: '' }] }],
        } as Element,
      ],
      doc
    );
    const editor = withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));
    editor.connect();
    const blockId = editor.children[0].blockId!;
    const scope = renderHook(({ owner }) => useVideoUploadAccount(editor, owner), {
      initialProps: { owner: 'first-account' },
    });
    const uploadFile = jest.fn(async () => {
      if (stage !== 'staging') {
        start();
        await deferred;
      }
      return 'https://example.com/old-account.mp4';
    });

    try {
      const pending =
        stage === 'retry'
          ? retryVideoUpload(editor, blockId, uploadFile)
          : uploadVideoBlocks({ editor, blockId, files: [file], uploadFile });
      await started;
      scope.rerender({ owner: 'another-account' });
      scope.rerender({ owner: 'first-account' });
      await act(async () => {
        finish();
        await pending;
      });
      expect(JSON.stringify(yDocToSlateContent(doc))).not.toContain('old-account.mp4');
      expect(isVideoUploading(editor, blockId)).toBe(false);
      if (stage === 'staging') {
        expect(uploadFile).not.toHaveBeenCalled();
        expect(cleanup).toHaveBeenCalledWith('local-file');
      } else {
        expect((yDocToSlateContent(doc)!.children[0].data as VideoBlockData).retry_local_url).toBe('local-file');
        expect(cleanup).not.toHaveBeenCalled();
        // A new explicit retry belongs to the new account scope.
        await retryVideoUpload(editor, blockId, async () => 'https://example.com/new-account.mp4');
        expect((yDocToSlateContent(doc)!.children[0].data as VideoBlockData).url).toBe(
          'https://example.com/new-account.mp4'
        );
      }
    } finally {
      scope.unmount();
      editor.disconnect();
      doc.destroy();
    }
  }
);

it('ignores a late upload after a source changes to an unknown type and back', async () => {
  const doc = withTestingYDoc('parent') as YDoc;
  const cleanup = jest.fn().mockResolvedValue(undefined);
  (FileHandler as jest.Mock).mockImplementation(() => ({
    handleFileUpload: async () => ({ id: 'local-file', url: 'blob:local' }),
    releaseUrl: jest.fn(),
    cleanup,
  }));
  slateContentInsertToYData(
    'parent',
    0,
    [{ type: BlockType.VideoBlock, data: {}, children: [{ type: 'text', children: [{ text: '' }] }] } as Element],
    doc
  );
  const editor = withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));
  editor.connect();
  await Promise.resolve();
  editor.flushLocalChanges();
  const blockId = editor.children[0].blockId!;
  try {
    await uploadVideoBlocks({
      editor,
      blockId,
      files: [new File(['test'], 'test.mp4', { type: 'video/mpeg' })],
      uploadFile: async () => {
        editor.flushLocalChanges();
        CustomEditor.setBlockData(editor, blockId, { url_type: 'unsupported' });
        editor.flushLocalChanges();
        CustomEditor.setBlockData(editor, blockId, { url_type: 'cloud' });
        editor.flushLocalChanges();
        return 'https://example.com/stale.mp4';
      },
    });
    expect((yDocToSlateContent(doc)!.children[0].data as VideoBlockData).url).toBe('');
    expect(isVideoUploading(editor, blockId)).toBe(false);
    // A supported node still references its recovery file: don't orphan it.
    expect(cleanup).not.toHaveBeenCalled();
  } finally {
    editor.disconnect();
    doc.destroy();
  }
});

jest.mock('@/utils/file', () => ({ FileHandler: jest.fn() }));

it.each(['upload', 'retry'])(
  'preserves recovery when %s finishes after unmount, then retries after reconnect',
  async (kind) => {
    const doc = withTestingYDoc('parent') as YDoc;
    const file = new File(['test'], 'report.mp4', { type: 'video/mpeg' });
    let dataAtCleanup: VideoBlockData | undefined;
    const cleanup = jest.fn().mockImplementation(async () => {
      dataAtCleanup = yDocToSlateContent(doc)!.children[0].data as VideoBlockData;
    });
    (FileHandler as jest.Mock).mockImplementation(() => ({
      handleFileUpload: async () => ({ id: 'local-file', url: 'blob:local' }),
      getStoredFile: async () => ({ file, url: 'blob:local' }),
      releaseUrl: jest.fn(),
      cleanup,
    }));
    slateContentInsertToYData(
      'parent',
      0,
      [
        {
          type: BlockType.VideoBlock,
          data: kind === 'retry' ? { retry_local_url: 'local-file', url: '', name: file.name } : {},
          children: [{ type: 'text', children: [{ text: '' }] }],
        } as Element,
      ],
      doc
    );
    const editor = withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));
    editor.connect();
    const blockId = editor.children[0].blockId!;
    let start!: () => void;
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    let finish!: (url: string) => void;
    const uploadFile = () => {
      start();
      return new Promise<string>((resolve) => {
        finish = resolve;
      });
    };
    try {
      const pending =
        kind === 'upload'
          ? uploadVideoBlocks({ editor, blockId, files: [file], uploadFile })
          : retryVideoUpload(editor, blockId, uploadFile);
      await started;
      editor.flushLocalChanges();
      editor.disconnect();
      finish('https://example.com/uploaded.mp4');
      await pending;
      const persisted = yDocToSlateContent(doc)!.children[0].data as VideoBlockData;
      expect(persisted.url).toBe('');
      expect(persisted.retry_local_url).toBe('local-file');
      expect(editor.children[0].data).toEqual(persisted);
      expect(cleanup).not.toHaveBeenCalled();
      expect(isVideoUploading(editor, blockId)).toBe(false);
      editor.connect();
      await retryVideoUpload(editor, blockId, async () => 'https://example.com/uploaded.mp4');
      expect(cleanup).toHaveBeenCalledTimes(1);
      expect(dataAtCleanup).toMatchObject({ url: 'https://example.com/uploaded.mp4', retry_local_url: '' });
      expect((yDocToSlateContent(doc)!.children[0].data as VideoBlockData).url).toBe('https://example.com/uploaded.mp4');
    } finally {
      editor.disconnect();
      doc.destroy();
    }
  }
);
