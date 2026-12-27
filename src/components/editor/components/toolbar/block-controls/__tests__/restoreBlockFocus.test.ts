import { createEditor, Element, Node } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import { withYjs, YjsEditor } from '@/application/slate-yjs';
import { withTestingYDoc } from '@/application/slate-yjs/__tests__/withTestingYjsEditor';
import { CustomEditor } from '@/application/slate-yjs/command';
import { withYHistory, YHistoryEditor } from '@/application/slate-yjs/plugins/withHistory';
import { slateContentInsertToYData, yDocToSlateContent } from '@/application/slate-yjs/utils/convert';
import { BlockType, CodeBlockData, CollabOrigin, HeadingBlockData, YjsEditorKey } from '@/application/types';
import { withPlugins } from '@/components/editor/plugins';

import { restoreBlockFocus } from '../restoreBlockFocus';

jest.mock('@/components/editor/parsers/html-parser', () => ({ parseHTML: jest.fn() }));

function block(text: string, type = BlockType.Paragraph, children: Element[] = []): Element {
  return { type, data: {}, children: [{ type: YjsEditorKey.text, children: [{ text }] }, ...children] } as Element;
}

describe('block menu focus', () => {
  const heading: HeadingBlockData = { level: 1 };
  const code: CodeBlockData = { language: 'plaintext' };
  let editor: YjsEditor & YHistoryEditor;
  let targetId: string;

  beforeEach(() => {
    jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined);
    jest.spyOn(ReactEditor, 'blur').mockImplementation(() => undefined);
    const doc = withTestingYDoc('page');
    const toggle = block('target', BlockType.ToggleListBlock, [block('child')]);

    slateContentInsertToYData('page', 0, [block('above'), toggle, block('below')], doc);
    editor = withPlugins(
      withReact(withYHistory(withYjs(createEditor(), doc, { readOnly: false, localOrigin: CollabOrigin.Local })))
    ) as YjsEditor & YHistoryEditor;
    editor.connect();
    targetId = (editor.children[1] as Element).blockId!;
    editor.select(editor.start([1]));
    editor.flushLocalChanges();
  });

  afterEach(() => {
    editor.disconnect();
    editor.undoManager.destroy();
    editor.sharedRoot.doc?.destroy();
    jest.restoreAllMocks();
  });

  it.each([
    [BlockType.HeadingBlock, heading],
    [BlockType.CodeBlock, code],
  ] as const)('keeps typing in the converted %s when its children are lifted', async (type, data) => {
    const convertedId = CustomEditor.turnToBlock(editor, targetId, type, data)!;

    expect(convertedId).not.toBe(targetId);
    restoreBlockFocus(editor, convertedId);
    await new Promise(requestAnimationFrame);

    expect(ReactEditor.focus).toHaveBeenCalledWith(editor);
    editor.insertText('Z');
    editor.flushLocalChanges();
    const saved = yDocToSlateContent(editor.sharedRoot.doc!);

    expect(saved?.children.map(Node.string)).toEqual(['above', 'Ztarget', 'child', 'below']);
    expect(saved?.children[1]).toMatchObject({ blockId: convertedId, type });
  });

  it('preserves an existing caret inside a block converted in place', async () => {
    const caret = { ...editor.start([1]), offset: 3 };

    editor.select(caret);
    const convertedId = CustomEditor.turnToBlock(editor, targetId, BlockType.QuoteBlock, {})!;

    expect(convertedId).toBe(targetId);
    restoreBlockFocus(editor, convertedId);
    await new Promise(requestAnimationFrame);
    expect(editor.selection).toEqual({ anchor: caret, focus: caret });
    expect(ReactEditor.focus).toHaveBeenCalledWith(editor);
  });

  it('does not override a new selection made before the menus close', async () => {
    const convertedId = CustomEditor.turnToBlock(editor, targetId, BlockType.HeadingBlock, heading)!;
    const caret = editor.end([0]);

    restoreBlockFocus(editor, convertedId);
    editor.select(caret);
    await new Promise(requestAnimationFrame);
    expect(editor.selection).toEqual({ anchor: caret, focus: caret });
    expect(ReactEditor.focus).not.toHaveBeenCalled();
  });

  it('keeps the color menu selection even when the caret is outside the colored block', async () => {
    const caret = editor.end([0]);

    editor.select(caret);
    restoreBlockFocus(editor, targetId, 'preserve');
    await new Promise(requestAnimationFrame);
    expect(editor.selection).toEqual({ anchor: caret, focus: caret });
    expect(ReactEditor.focus).toHaveBeenCalledWith(editor);
  });
});
