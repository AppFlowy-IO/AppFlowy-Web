import { flushSync } from 'react-dom';
import { createEditor, Transforms } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import type { YjsEditor } from '@/application/slate-yjs/plugins/withYjs';
import { CollabOrigin } from '@/application/types';

import { withRemoteSelection } from '../withRemoteSelection';

jest.mock('react-dom', () => ({
  ...jest.requireActual('react-dom'),
  flushSync: jest.fn((run: () => void) => run()),
}));

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('withRemoteSelection', () => {
  it.each([
    [CollabOrigin.Remote, 2, true, false, 1],
    [null, 2, true, false, 1],
    [CollabOrigin.Remote, 10, true, false, 0],
    [CollabOrigin.Remote, 2, false, false, 0],
    [CollabOrigin.Remote, 2, true, true, 0],
  ] as const)('origin %s at %i, focused %s, composing %s', async (origin, offset, focused, composing, count) => {
    const editor = withReact(createEditor()) as YjsEditor;
    const path = [0, 0];

    editor.children = [{ type: 'paragraph', children: [{ text: '今日北站见，别在北站等。' }] }];
    Transforms.select(editor, { path, offset: 8 });
    await Promise.resolve();

    jest.spyOn(ReactEditor, 'isFocused').mockReturnValue(focused);
    jest.spyOn(ReactEditor, 'isComposing').mockReturnValue(composing);
    editor.applyRemoteEvents = () => editor.apply({ type: 'insert_text', text: '甲海风｜', path, offset });
    withRemoteSelection(editor);
    editor.applyRemoteEvents([], { origin } as Parameters<YjsEditor['applyRemoteEvents']>[1]);
    await Promise.resolve();

    expect(editor.selection?.anchor.offset).toBe(offset < 8 ? 12 : 8);
    expect(flushSync).toHaveBeenCalledTimes(count);
    editor.insertText('乙云图｜');
    await Promise.resolve();
    expect(flushSync).toHaveBeenCalledTimes(count);
  });
});
