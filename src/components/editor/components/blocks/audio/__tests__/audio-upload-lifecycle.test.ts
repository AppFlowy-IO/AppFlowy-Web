import { act, renderHook } from '@testing-library/react';
import { createEditor, Element } from 'slate';
import { withReact } from 'slate-react';

import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, AudioBlockData, YDoc } from '@/application/types';
import { FileHandler } from '@/utils/file';

import { uploadAudioBlocks, retryAudioUpload } from '../audio-upload';
import { isAudioUploading } from '../audio-upload-state';
import { useAudioUploadAccount } from '../audio-upload-ownership';

it.each(['staging', 'upload', 'retry'])(
  'rejects stale %s work after switching away from and back to the same account',
  async (stage) => {
    const doc = withTestingYDoc('parent') as YDoc;
    const file = new File(['audio'], 'report.mp3', { type: 'audio/mpeg' });
    let finish!: () => void;
    const deferred = new Promise<void>((resolve) => { finish = resolve; });
    let start!: () => void;
    const started = new Promise<void>((resolve) => { start = resolve; });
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
    slateContentInsertToYData('parent', 0, [{
      type: BlockType.AudioBlock,
      data: stage === 'retry' ? { url: '', retry_local_url: 'local-file', name: file.name } : {},
      children: [{ type: 'text', children: [{ text: '' }] }],
    } as Element], doc);
    const editor = withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));
    editor.connect();
    const blockId = editor.children[0].blockId!;
    const scope = renderHook(({ owner }) => useAudioUploadAccount(editor, owner), {
      initialProps: { owner: 'first-account' },
    });
    const uploadFile = jest.fn(async () => {
      if (stage !== 'staging') {
        start();
        await deferred;
      }
      return 'https://example.com/old-account.mp3';
    });

    try {
      const pending = stage === 'retry'
        ? retryAudioUpload(editor, blockId, uploadFile)
        : uploadAudioBlocks({ editor, blockId, files: [file], uploadFile });
      await started;
      scope.rerender({ owner: 'another-account' });
      scope.rerender({ owner: 'first-account' });
      await act(async () => {
        finish();
        await pending;
      });
      expect(JSON.stringify(yDocToSlateContent(doc))).not.toContain('old-account.mp3');
      expect(isAudioUploading(editor, blockId)).toBe(false);
      if (stage === 'staging') {
        expect(uploadFile).not.toHaveBeenCalled();
        expect(cleanup).toHaveBeenCalledWith('local-file');
      } else {
        expect((yDocToSlateContent(doc)!.children[0].data as AudioBlockData).retry_local_url).toBe('local-file');
        expect(cleanup).not.toHaveBeenCalled();
        // A new explicit retry belongs to the new account scope.
        await retryAudioUpload(editor, blockId, async () => 'https://example.com/new-account.mp3');
        expect((yDocToSlateContent(doc)!.children[0].data as AudioBlockData).url).toBe('https://example.com/new-account.mp3');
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
    [{ type: BlockType.AudioBlock, data: {}, children: [{ type: 'text', children: [{ text: '' }] }] } as Element],
    doc
  );
  const editor = withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));
  editor.connect();
  await Promise.resolve();
  editor.flushLocalChanges();
  const blockId = editor.children[0].blockId!;
  try {
    await uploadAudioBlocks({
      editor,
      blockId,
      files: [new File(['test'], 'test.mp3', { type: 'audio/mpeg' })],
      uploadFile: async () => {
        editor.flushLocalChanges();
        CustomEditor.setBlockData(editor, blockId, { url_type: 'unsupported' });
        editor.flushLocalChanges();
        CustomEditor.setBlockData(editor, blockId, { url_type: 'cloud' });
        editor.flushLocalChanges();
        return 'https://example.com/stale.mp3';
      },
    });
    expect((yDocToSlateContent(doc)!.children[0].data as AudioBlockData).url).toBe('');
    expect(isAudioUploading(editor, blockId)).toBe(false);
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
    const file = new File(['test'], 'report.mp3', { type: 'audio/mpeg' });
    let dataAtCleanup: AudioBlockData | undefined;
    const cleanup = jest.fn().mockImplementation(async () => {
      dataAtCleanup = yDocToSlateContent(doc)!.children[0].data as AudioBlockData;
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
          type: BlockType.AudioBlock,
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
          ? uploadAudioBlocks({ editor, blockId, files: [file], uploadFile })
          : retryAudioUpload(editor, blockId, uploadFile);
      await started;
      editor.flushLocalChanges();
      editor.disconnect();
      finish('https://example.com/uploaded.mp3');
      await pending;
      const persisted = yDocToSlateContent(doc)!.children[0].data as AudioBlockData;
      expect(persisted.url).toBe('');
      expect(persisted.retry_local_url).toBe('local-file');
      expect(editor.children[0].data).toEqual(persisted);
      expect(cleanup).not.toHaveBeenCalled();
      expect(isAudioUploading(editor, blockId)).toBe(false);
      editor.connect();
      await retryAudioUpload(editor, blockId, async () => 'https://example.com/uploaded.mp3');
      expect(cleanup).toHaveBeenCalledTimes(1);
      expect(dataAtCleanup).toMatchObject({ url: 'https://example.com/uploaded.mp3', retry_local_url: '' });
      expect((yDocToSlateContent(doc)!.children[0].data as AudioBlockData).url).toBe('https://example.com/uploaded.mp3');
    } finally {
      editor.disconnect();
      doc.destroy();
    }
  }
);
