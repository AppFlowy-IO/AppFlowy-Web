import { createEditor, Element, Node } from 'slate';
import { withReact } from 'slate-react';

import { withYjs, YjsEditor } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, YjsEditorKey } from '@/application/types';
import { withPlugins } from '@/components/editor/plugins';

jest.mock('@/components/editor/parsers/html-parser', () => ({ parseHTML: jest.fn() }));

describe.each<[string, (editor: YjsEditor) => void]>([
  ['Paste', (editor) => {
    editor.insertTextData({ getData: (type: string) => (type === 'text/plain' ? 'X' : '') } as DataTransfer);
  }],
  ['Paste as plain text', (editor) => CustomEditor.pastedText(editor, 'X')],
])('%s', (_, paste) => {
  it.each([
    { backward: false, from: 4, to: 3, expected: 'leftXright' },
    { backward: true, from: 4, to: 3, expected: 'leftXright' },
    { backward: true, from: 0, to: 0, expected: 'Xoldright' },
    { backward: false, from: 0, to: 8, expected: 'X' },
    { backward: false, from: 7, to: 0, expected: 'leftoldXoldright' },
  ])('pastes across paragraphs from $from to $to (backward=$backward)', ({ backward, from, to, expected }) => {
    const doc = withTestingYDoc('page');
    const paragraphs = ['leftold', 'middle', 'oldright', 'untouched'].map(
      (text) => ({ type: BlockType.Paragraph, data: {}, children: [{ type: YjsEditorKey.text, children: [{ text }] }] } as Element)
    );

    slateContentInsertToYData('page', 0, paragraphs, doc);
    const editor = withPlugins(
      withReact(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local }))
    ) as YjsEditor;

    editor.connect();
    try {
      const start = { path: [0, 0, 0], offset: from };
      const end = { path: [2, 0, 0], offset: to };

      editor.select(backward ? { anchor: end, focus: start } : { anchor: start, focus: end });
      paste(editor);
      editor.flushLocalChanges();
      expect(editor.children.map(Node.string)).toEqual([expected, 'untouched']);
      expect(yDocToSlateContent(doc).children).toEqual(editor.children);
      expect(editor.selection?.anchor).toEqual({ ...start, offset: from + 1 });
      expect(editor.selection?.focus).toEqual(editor.selection?.anchor);
    } finally {
      editor.disconnect();
      doc.destroy();
    }
  });
});
