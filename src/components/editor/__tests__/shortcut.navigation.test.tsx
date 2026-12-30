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

async function renderAtNativeCaret(offset: number, lines = [line, 'Control 572.']) {
  const editor = withReact(createEditor());
  const paragraphs = lines.map(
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
    editor.select({ path: [0, 0], offset: Math.min(7, lines[0].length) });
  });
  window.getSelection()!.collapse(view.getByText(lines[0]).firstChild, offset);
  const press = (key: string, which: number) =>
    act(async () => {
      fireEvent.keyDown(editable, { key, which, keyCode: which });
    });

  return { editor, press, editable };
}

it.each([
  { key: 'ArrowRight', which: 39, offset: 0, expected: 1 },
  { key: 'ArrowLeft', which: 37, offset: line.length, expected: line.length - 1 },
])('moves $key from the native caret before selectionchange reaches Slate', async ({ key, which, offset, expected }) => {
  const { editor, press } = await renderAtNativeCaret(offset);
  const pressArrow = () => press(key, which);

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

it.each([
  { key: 'ArrowRight', which: 39, start: 0, step: 1 },
  { key: 'ArrowLeft', which: 37, start: 4, step: -1 },
])('lets the browser finish Shift+$key when the preceding selectionchange is pending', async ({ key, which, start, step }) => {
  const { editor, editable } = await renderAtNativeCaret(start, ['Task']);
  const selection = window.getSelection()!;
  const text = selection.anchorNode!;

  selection.extend(text, start + step * 3);
  // JSDOM lacks Selection.modify. Simulate the browser's character movement.
  const modify = jest.fn(() => selection.extend(text, start + step * 4));

  Object.defineProperty(selection, 'modify', { configurable: true, value: modify });
  try {
    await act(async () => {
      expect(fireEvent.keyDown(editable, { key, which, keyCode: which, shiftKey: true })).toBe(false);
    });
    expect(modify).toHaveBeenCalledWith('extend', step > 0 ? 'right' : 'left', 'character');
    expect(editor.selection?.anchor.offset).toBe(start);
    expect(editor.selection?.focus.offset).toBe(start + step * 4);
  } finally {
    Reflect.deleteProperty(selection, 'modify');
  }

  expect(selection.toString()).toBe('Task');
});

it.each([
  { key: 'Backspace', which: 8, word: '星光', offset: 0 },
  { key: 'Backspace', which: 8, word: '별빛', offset: 0 },
  { key: 'Delete', which: 46, word: 'Starboard', offset: 9 },
])('respects the native caret at the edge of $word on $key', async ({ key, which, word, offset }) => {
  const { editor, press } = await renderAtNativeCaret(offset, [word]);

  await press(key, which);
  expect(editor.children.map(Node.string)).toEqual([word]);
  expect(editor.selection?.anchor).toEqual({ path: [0, 0], offset });
});
