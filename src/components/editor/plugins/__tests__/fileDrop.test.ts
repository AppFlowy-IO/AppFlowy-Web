import { waitFor } from '@testing-library/react';
import { type DragEvent } from 'react';
import { createEditor, Element } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import { withYjs, YjsEditor } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { slateContentInsertToYData } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, YjsEditorKey } from '@/application/types';

import { dropBlockFiles } from '../insert-block-files';

jest.mock('@/utils/file', () => ({
  FileHandler: jest.fn().mockImplementation(() => ({
    handleFileUpload: async (file: File) => ({ id: file.name, url: 'blob:preview' }),
    cleanup: async () => undefined,
  })),
}));

function paragraph(text: string): Element {
  return { type: BlockType.Paragraph, data: {}, children: [{ type: YjsEditorKey.text, children: [{ text }] }] };
}

function drop(files: File[], clientY: number) {
  return { dataTransfer: { files }, clientY, preventDefault: jest.fn() } as unknown as DragEvent<HTMLDivElement>;
}

describe('file drop placement', () => {
  let editor: YjsEditor;

  beforeEach(() => {
    const doc = withTestingYDoc('drop-page');

    slateContentInsertToYData('drop-page', 0, [paragraph('Opening'), paragraph('Closing')], doc);
    editor = withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }));
    editor.connect();
    editor.uploadFile = async (file) => 'https://example.com/' + file.name;
    jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined);
    URL.revokeObjectURL = jest.fn();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    editor.disconnect();
    editor.sharedRoot.doc?.destroy();
  });

  it.each([0, 1])('keeps a mixed drop in order between paragraphs when Slate targets paragraph %i', async (index) => {
    const point = editor.start([index]);
    const target = document.createElement('div');

    jest.spyOn(ReactEditor, 'findEventRange').mockReturnValue({ anchor: point, focus: point });
    jest.spyOn(ReactEditor, 'toDOMNode').mockReturnValue(target);
    jest.spyOn(target, 'getBoundingClientRect').mockReturnValue({ top: index ? 130 : 100, height: 20 } as DOMRect);

    const files = [
      new File(['a'], 'tile.BMP'),
      new File(['b'], 'sample.tiff', { type: 'image/tiff' }),
      new File(['c'], 'photo.heic', { type: 'image/heic' }),
      new File(['d'], 'brief.pdf', { type: 'application/pdf' }),
      new File(['e'], 'clip.mp4', { type: 'video/mp4' }),
      new File(['f'], 'note.MP3', { type: 'audio/mpeg' }),
      new File(['g'], 'notes.txt', { type: 'text/plain' }),
    ];

    dropBlockFiles(editor, drop(files, 125));

    await waitFor(() =>
      expect(editor.children.map((child) => (child as Element).type)).toEqual([
        BlockType.Paragraph,
        BlockType.ImageBlock,
        BlockType.ImageBlock,
        BlockType.FileBlock,
        BlockType.PDFBlock,
        BlockType.VideoBlock,
        BlockType.AudioBlock,
        BlockType.FileBlock,
        BlockType.Paragraph,
      ])
    );
    expect(editor.string([0])).toBe('Opening');
    expect(editor.string([8])).toBe('Closing');
  });

  it('leaves drags without files to Slate', () => {
    const event = drop([], 125);

    dropBlockFiles(editor, event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});
