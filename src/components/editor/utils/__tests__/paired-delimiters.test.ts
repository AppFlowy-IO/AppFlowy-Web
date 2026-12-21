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

describe('paired Markdown delimiters', () => {
  it.each(['Review', '复核', '核對', '確認', '검토'])('matches individual keystrokes around %s', (word) => {
    const text = word + ' this entry';
    const editor = markdown(text);
    const path = [0, 0, 0];

    editor.select({ path, offset: 0 });
    editor.insertText('**');
    editor.select({ path, offset: 2 + word.length });
    editor.insertText('**');
    expect(Node.string(editor)).toBe(text);
    expect(Array.from(Node.texts(editor))[0][0]).toMatchObject({ text: word, bold: true });
    editor.insertText('!');
    expect(Array.from(Node.texts(editor))[0][0]).toEqual({ text: word, bold: true });
    expect(Array.from(Node.texts(editor))[1][0]).toEqual({ text: '! this entry' });
    expectSaved(editor);
    editor.disconnect();
  });

  it.each(['**', '__', '~~'])('preserves the following space when %s closes in a single event', (delimiter) => {
    const editor = markdown('Make ' + delimiter + 'bold');

    editor.insertText(delimiter);
    editor.insertText(' ');
    editor.insertText('now');
    expect(Node.string(editor)).toBe('Make bold now');
    const nodes = Array.from(Node.texts(editor)).map(([node]) => node);

    expect(nodes[nodes.length - 1]).toEqual({ text: ' now' });
    expectSaved(editor);
    editor.disconnect();
  });

  it.each(['**', '__', '~~'])('keeps two consecutive %s pairs literal when there is no text between them', (delimiter) => {
    const editor = markdown('Literal ');

    editor.insertText(delimiter);
    editor.insertText(delimiter);
    editor.insertText(' ');
    expect(Node.string(editor)).toBe('Literal ' + delimiter.repeat(2) + ' ');
    expectSaved(editor);
    editor.disconnect();
  });

  it('keeps code literal', () => {
    const editor = markdown('**code', BlockType.CodeBlock);

    editor.insertText('**');
    expect(Node.string(editor)).toBe('**code**');
    expectSaved(editor);
    editor.disconnect();
  });
});
