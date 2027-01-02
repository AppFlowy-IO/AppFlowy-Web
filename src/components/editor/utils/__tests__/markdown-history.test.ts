jest.mock('@/components/editor/parsers/html-parser', () => ({ parseHTML: jest.fn() }));

import { createEditor, Element, Node } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import { withYjs, YjsEditor } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { withYHistory, YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { BlockType, CollabOrigin, YjsEditorKey } from '@/application/types';
import { withPlugins } from '@/components/editor/plugins';

function block(text: string, type: BlockType): Element {
  return { type, data: {}, children: [{ type: YjsEditorKey.text, children: [{ text }] }] } as Element;
}

function markdown(text = '', type = BlockType.Paragraph) {
  const doc = withTestingYDoc('article');

  slateContentInsertToYData('article', 0, [block(text, type)], doc);
  const editor = withPlugins(
    withReact(withYHistory(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local })))
  ) as YjsEditor & YHistoryEditor;

  editor.connect();
  editor.select(editor.end([0, 0]));
  return editor;
}

function expectSaved(editor: YjsEditor) {
  editor.flushLocalChanges();
  expect(yDocToSlateContent(editor.sharedRoot.doc!)?.children).toEqual(editor.children);
}

beforeEach(() => jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

describe('Markdown conversion history', () => {
  it.each(['this', '复核', '核對', '確認', '검토'])('restores the complete literal markup around %s', (word) => {
    const editor = markdown();
    const source = 'Undo **' + word + '**';

    for (const key of source) {
      editor.insertText(key);
      editor.flushLocalChanges();
    }

    expect(Node.string(editor)).toBe('Undo ' + word);
    const converted = editor.children;

    expectSaved(editor);
    editor.undo();
    expect(Node.string(editor)).toBe(source);
    expectSaved(editor);
    editor.redo();
    expect(editor.children).toEqual(converted);
    expectSaved(editor);
    editor.disconnect();
  });

  it.each(['**bold**', '~~gone~~', '_word_', '[docs](https://example.com)'])(
    'keeps the caret after the full literal %s through undo and redo',
    async (shortcut) => {
      const editor = markdown();
      const source = 'Undo ' + shortcut;

      for (const key of source) {
        editor.insertText(key);
        await Promise.resolve();
      }

      expectSaved(editor);
      const converted = Node.string(editor);

      expect(converted).not.toBe(source);
      editor.undo();
      expect(Node.string(editor)).toBe(source);
      expect(editor.selection?.focus).toEqual(editor.end([0, 0]));
      editor.redo();
      expect(Node.string(editor)).toBe(converted);
      editor.undo();
      editor.insertText(' today');
      expect(Node.string(editor)).toBe(source + ' today');
      expectSaved(editor);
      editor.disconnect();
    }
  );

  it('keeps the old suffix on the right when a conversion in the middle is undone', async () => {
    const editor = markdown('Make **one* later');
    const prefix = 'Make **one';

    editor.select({ path: [0, 0, 0], offset: prefix.length + 1 });
    await Promise.resolve();
    editor.insertText('*');
    await Promise.resolve();
    editor.undo();
    editor.insertText('!');
    expect(Node.string(editor)).toBe('Make **one**! later');
    expectSaved(editor);
    editor.disconnect();
  });

  it('keeps conversion separate from earlier text and subsequent typing', () => {
    const editor = markdown('One **two*');

    editor.insertText('*');
    editor.insertText('!');
    expectSaved(editor);
    editor.undo();
    expect(Node.string(editor)).toBe('One two');
    editor.undo();
    expect(Node.string(editor)).toBe('One **two**');
    expectSaved(editor);
    editor.disconnect();
  });

  it('leaves an undone shortcut literal when a later shortcut closes in the same leaf', () => {
    const editor = markdown('Keep ');

    for (const text of ['**', 'one', '**']) editor.insertText(text);
    expect(Node.string(editor)).toBe('Keep one');
    editor.undo();
    expect(Node.string(editor)).toBe('Keep **one**');
    editor.select(editor.end([0, 0]));
    for (const text of [' ', '**', 'two', '**', '!']) editor.insertText(text);

    expect(Array.from(Node.texts(editor), ([node]) => node)).toEqual([
      { text: 'Keep **one** ' },
      { text: 'two', bold: true },
      { text: '!' },
    ]);
    expectSaved(editor);
    editor.undo();
    editor.undo();
    expect(Node.string(editor)).toBe('Keep **one** **two**');
    expectSaved(editor);
    editor.disconnect();
  });
});
