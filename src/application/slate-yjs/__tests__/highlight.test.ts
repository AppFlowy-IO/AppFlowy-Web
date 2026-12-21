import { createEditor, Element, Text } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import { CustomEditor } from '@/application/slate-yjs/command';
import { BlockType } from '@/application/types';

jest.mock('lodash-es/isEqual', () => jest.requireActual('lodash/isEqual'));

const palette = { bg_color: '#dcdcf7', af_background_color: 'bg-color-14' };

function selectWord(marks: Partial<Text>, start = 0, end = 5) {
  const editor = withReact(createEditor()) as ReactEditor;

  editor.children = [
    {
      type: BlockType.Paragraph,
      blockId: 'line',
      children: [{ text: 'delta', bold: true, ...marks }],
    } as Element,
  ];
  editor.selection = {
    anchor: { path: [0, 0], offset: start },
    focus: { path: [0, 0], offset: end },
  };

  return editor;
}

function leaves(editor: ReactEditor) {
  return (editor.children[0] as Element).children;
}

describe('highlight shortcut', () => {
  it.each([palette, { af_background_color: 'bg-color-14' }, { bg_color: '#ffeb3b' }])(
    'clears the existing background %p and preserves other formatting',
    (marks) => {
      const editor = selectWord(marks);

      CustomEditor.highlight(editor);
      expect(leaves(editor)).toEqual([{ text: 'delta', bold: true }]);
    }
  );

  it.each([true, false])('clears mixed selections regardless of leaf order (highlight first=%s)', (first) => {
    const editor = selectWord({});
    const line = editor.children[0] as Element;

    line.children = [{ text: 'Foo', ...(first ? palette : {}) }, { text: 'Bar', ...(first ? {} : palette) }];
    editor.selection = { anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 1], offset: 3 } };

    CustomEditor.highlight(editor);
    expect(leaves(editor)).toEqual([{ text: 'FooBar' }]);
  });

  it('limits a backwards selection to the selected text', () => {
    const editor = selectWord(palette, 4, 1);

    CustomEditor.highlight(editor);
    expect(leaves(editor)).toEqual([
      { text: 'd', bold: true, ...palette },
      { text: 'elt', bold: true },
      { text: 'a', bold: true, ...palette },
    ]);
  });

  it('sets the default yellow and clears it on the next shortcut', () => {
    const editor = selectWord({});

    CustomEditor.highlight(editor);
    expect(leaves(editor)).toEqual([{ text: 'delta', bold: true, bg_color: '#ffeb3b' }]);
    CustomEditor.highlight(editor);
    expect(leaves(editor)).toEqual([{ text: 'delta', bold: true }]);
  });

  it('leaves a collapsed caret unchanged', () => {
    const editor = selectWord(palette, 3, 3);

    CustomEditor.highlight(editor);
    expect(leaves(editor)).toEqual([{ text: 'delta', bold: true, ...palette }]);
  });
});
