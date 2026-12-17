import { act, fireEvent, render } from '@testing-library/react';
import { createEditor, Element, Node } from 'slate';
import { Editable, Slate, useSlateStatic, withReact } from 'slate-react';

import { BlockType } from '@/application/types';

import { useShortcuts } from '../shortcut.hooks';

jest.mock('../EditorContext', () => ({ useEditorContext: () => ({ viewId: 'navigation' }) }));

function Body() {
  const { onKeyDown } = useShortcuts(useSlateStatic());

  return <Editable onKeyDown={onKeyDown} scrollSelectionIntoView={() => undefined} />;
}

const line = 'Wind meets Wind.';

it.each([
  { key: 'ArrowRight', which: 39, offset: 0, expected: 1 },
  { key: 'ArrowLeft', which: 37, offset: line.length, expected: line.length - 1 },
])('moves $key from the native caret before selectionchange reaches Slate', async ({ key, which, offset, expected }) => {
  const editor = withReact(createEditor());
  const paragraphs = [line, 'Control 572.'].map(
    (text, index) => ({ type: BlockType.Paragraph, blockId: String(index), children: [{ text }] } as Element)
  );
  const view = render(
    <Slate editor={editor} initialValue={paragraphs}>
      <Body />
    </Slate>
  );
  const editable = view.getByRole('textbox');

  // JSDOM lacks isContentEditable. Start at the clicked offset, then emulate native Home or End.
  Object.defineProperty(editable, 'isContentEditable', { value: true });
  await act(async () => {
    editable.focus();
    editor.select({ path: [0, 0], offset: 7 });
  });
  window.getSelection()!.collapse(view.getByText(line).firstChild, offset);
  const pressArrow = () =>
    act(async () => {
      fireEvent.keyDown(editable, { key, which, keyCode: which });
    });

  await pressArrow();
  expect(editor.selection?.anchor).toEqual({ path: [0, 0], offset: expected });

  if (key === 'ArrowRight') {
    for (let i = 1; i < 11; i++) {
      await pressArrow();
    }

    await act(async () => editor.insertText('Blue '));
    expect(editor.children.map(Node.string)).toEqual(['Wind meets Blue Wind.', 'Control 572.']);
  }
});
