import { readFileSync } from 'fs';
import path from 'path';

import { createEditor, Element } from 'slate';
import { withReact } from 'slate-react';

import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { withYjs } from '@/application/slate-yjs/plugins/withYjs';
import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import { serializeBlockData } from '@/application/slate-yjs/utils/serialize-block-data';
import { getBlock } from '@/application/slate-yjs/utils/yjs';
import { AlignType, BlockType, CollabOrigin, VideoBlockData, YDoc, YjsEditorKey } from '@/application/types';

import { videoAlignment, videoWidth } from '../video-data';

const fixtures: { name: string; data: string; expectedWidth: number }[] = JSON.parse(
  readFileSync(path.resolve('playwright/fixtures/video/cross-platform-blocks.json'), 'utf8')
);

it.each(fixtures)('persists Flutter-readable numbers through real Yjs creation and caption edits: $name', ({ data }) => {
  const doc = withTestingYDoc('parent') as YDoc;
  slateContentInsertToYData(
    'parent',
    0,
    [
      {
        type: BlockType.VideoBlock,
        data: JSON.parse(data),
        children: [{ type: 'text', children: [{ text: '' }] }],
      } as Element,
    ],
    doc
  );
  const editor = withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));
  editor.connect();
  try {
    const id = editor.children[0].blockId!;
    const raw = () => getBlock(id, editor.sharedRoot)!.get(YjsEditorKey.block_data);
    expect(raw()).toBe(data);
    CustomEditor.setBlockData(editor, id, { caption: 'Edited on Web: "width":480' });
    editor.flushLocalChanges();
    const updated = raw();
    expect(JSON.parse(updated).caption).toBe('Edited on Web: "width":480');
    for (const key of ['width', 'height', 'size_factor']) {
      const value = JSON.parse(data)[key];
      if (Number.isInteger(value)) expect(updated).toContain(`"${key}":${value}.0`);
    }
  } finally {
    editor.disconnect();
    doc.destroy();
  }
});

it.each(fixtures)('uses Flutter natural/custom sizing: $name', ({ data, expectedWidth }) => {
  expect(videoWidth(JSON.parse(data), 800)).toBeCloseTo(expectedWidth);
});

it('matches Flutter center fallback and all explicit alignments', () => {
  expect(videoAlignment({})).toBe(AlignType.Center);
  for (const align of [AlignType.Left, AlignType.Center, AlignType.Right]) expect(videoAlignment({ align })).toBe(align);
});

it('preserves ordinary JSON semantics, non-video blocks and integer metadata', () => {
  const data: VideoBlockData = {
    width: 480,
    height: 270,
    size_factor: 1,
    file_size: 1024,
    uploaded_at: 123456,
    caption: '"width":480',
    name: undefined,
  };
  expect(JSON.parse(serializeBlockData(BlockType.VideoBlock, data))).toEqual(JSON.parse(JSON.stringify(data)));
  expect(serializeBlockData(BlockType.Paragraph, data)).toBe(JSON.stringify(data));
  expect(serializeBlockData(BlockType.VideoBlock, data)).toContain('"file_size":1024,');
});
