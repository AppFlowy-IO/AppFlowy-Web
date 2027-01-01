import { createEditor, Element, Text } from 'slate';
import { ReactEditor, withReact } from 'slate-react';

import { BlockType, MentionType } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import { PASTE_AS_MENU_EVENT } from '@/components/editor/components/panels/paste-as-panel/constants';
import { parseMarkdown } from '@/components/editor/parsers/markdown-parser';
import { withPasted } from '@/components/editor/plugins/withPasted';
import * as insert from '@/components/editor/utils/insert-blocks-at-caret';
import * as server from '@/utils/server-info';

jest.mock('@/components/editor/parsers/html-parser', () => ({
  parseHTML: jest.fn(),
}));

jest.mock('@/components/editor/parsers/markdown-parser', () => ({
  parseMarkdown: jest.fn(),
}));

jest.mock('@/application/slate-yjs/utils/editor', () => ({
  ...jest.requireActual('@/application/slate-yjs/utils/editor'),
  isInsideSimpleTableCell: jest.fn(() => false),
}));

const workspaceId = '3df0c6bb-417f-4f81-939a-c6114f160f9a';
const otherWorkspaceId = '8a412c3f-2b6d-49e0-9c11-52c1d86ffb01';
const databaseViewId = '5d62b705-fee1-43c5-bd20-75a40aef254d';
const databaseRowId = '439bd5d7-6b22-4117-8465-539dcc6c55d9';
const currentDocumentViewId = '0f1a2b3c-4d5e-4f60-8172-93a4b5c6d7e8';

function createPasteData(text: string): DataTransfer {
  return {
    getData: (type: string) => (type === 'text/plain' ? text : ''),
  } as DataTransfer;
}

function createEditorWithEmptyParagraph(): ReactEditor {
  const editor = withPasted(withReact(createEditor()) as ReactEditor);

  editor.children = [
    {
      type: BlockType.Paragraph,
      blockId: 'paragraph-1',
      children: [{ text: '' }],
    } as Element,
  ];
  editor.selection = {
    anchor: { path: [0, 0], offset: 0 },
    focus: { path: [0, 0], offset: 0 },
  };

  return editor;
}

function createEditorWithParagraph(text: string): ReactEditor {
  const editor = createEditorWithEmptyParagraph();

  editor.children = [
    {
      type: BlockType.Paragraph,
      blockId: 'paragraph-1',
      children: [{ text }],
    } as Element,
  ];
  editor.selection = {
    anchor: { path: [0, 0], offset: text.length },
    focus: { path: [0, 0], offset: text.length },
  };

  return editor;
}

function paragraphLeaves(editor: ReactEditor): Text[] {
  return (editor.children[0] as Element).children as Text[];
}

describe('withPasted', () => {
  beforeEach(() => {
    // Pasting happens inside a document of the current workspace.
    window.history.pushState({}, '', `/app/${workspaceId}/${currentDocumentViewId}`);
  });

  it.each([
    { anchor: 1, focus: 5, old: 'A今日會議B', paste: '週三審核' },
    { anchor: 6, focus: 1, old: 'A今日の予報B', paste: '明日の予報' },
    { anchor: 0, focus: 6, old: '오후의 회의', paste: '오전 점검' },
    { anchor: 3, focus: 3, old: 'red blue', paste: ' paper' },
    { anchor: 5, focus: 5, old: 'Draft', paste: ' — check complete.' },
    { anchor: 5, focus: 5, old: 'Draft saved', paste: ' – review' },
  ])('replaces the plain-text selection from $anchor to $focus in $old', ({ anchor, focus, old, paste }) => {
    const editor = createEditorWithParagraph(old);
    const start = Math.min(anchor, focus);
    const end = Math.max(anchor, focus);

    editor.selection = { anchor: { path: [0, 0], offset: anchor }, focus: { path: [0, 0], offset: focus } };
    expect(editor.insertTextData(createPasteData(paste))).toBe(true);
    expect(paragraphLeaves(editor).map((leaf) => leaf.text).join('')).toBe(old.slice(0, start) + paste + old.slice(end));
    expect(editor.selection?.anchor).toEqual({ path: [0, 0], offset: start + paste.length });
    expect(editor.selection?.focus).toEqual(editor.selection?.anchor);
  });

  it.each(['— list item', '– list item', '- list item', '• list item'])(
    'still parses a list marker at the start of the paragraph in %s',
    (text) => {
      const editor = createEditorWithEmptyParagraph();

      jest.mocked(parseMarkdown).mockReturnValueOnce([]);
      editor.insertTextData(createPasteData(text));
      expect(parseMarkdown).toHaveBeenCalledWith(text);
    }
  );

  it('pastes an internal database page URL as a page mention for the exact view', () => {
    const editor = createEditorWithEmptyParagraph();

    const handled = editor.insertTextData(createPasteData(`http://localhost:3000/app/${workspaceId}/${databaseViewId}`));

    expect(handled).toBe(true);
    expect(paragraphLeaves(editor)).toContainEqual({
      text: '@',
      mention: {
        type: MentionType.PageRef,
        page_id: databaseViewId,
      },
    });
  });

  it.each([[5, 13], [13, 5]])('replaces the selected text from %i to %i with a page mention', (anchor, focus) => {
    const editor = createEditorWithParagraph('Left Original Right');
    const url = `http://localhost:3000/app/${workspaceId}/${databaseViewId}`;

    editor.selection = { anchor: { path: [0, 0], offset: anchor }, focus: { path: [0, 0], offset: focus } };
    expect(editor.insertTextData(createPasteData(url))).toBe(true);
    expect(paragraphLeaves(editor)).toEqual([
      { text: 'Left ' },
      { text: '@', mention: { type: MentionType.PageRef, page_id: databaseViewId } },
      { text: ' Right' },
    ]);
  });

  it('keeps a row deep link as a plain link until Paste as can verify its target', () => {
    const editor = createEditorWithEmptyParagraph();
    const url = `http://localhost:3000/app/${workspaceId}/${databaseViewId}?r=${databaseRowId}`;

    const handled = editor.insertTextData(createPasteData(url));

    expect(handled).toBe(true);
    const leaves = paragraphLeaves(editor);

    expect(leaves.some((leaf) => 'mention' in leaf)).toBe(false);
    expect(leaves).toContainEqual({ text: url, href: url });
  });

  it('ports Flutter block-link paste without dropping the block target', () => {
    const editor = createEditorWithEmptyParagraph();
    const url = `http://localhost:3000/app/${workspaceId}/${databaseViewId}?blockId=linked-block`;

    expect(editor.insertTextData(createPasteData(url))).toBe(true);
    expect(paragraphLeaves(editor)).toContainEqual({
      text: '@',
      mention: { type: MentionType.PageRef, page_id: databaseViewId, block_id: 'linked-block' },
    });
  });

  it('keeps the Paste as range attached to a URL inserted after existing text', () => {
    jest.useFakeTimers();
    const editor = createEditorWithParagraph('Inside a Project page (example: ');
    const url = `http://localhost:3000/app/${workspaceId}/${databaseViewId}?r=${databaseRowId}`;
    const dispatchEvent = jest.fn();
    const toDOMNode = jest.spyOn(ReactEditor, 'toDOMNode').mockReturnValue({ dispatchEvent } as unknown as HTMLElement);

    try {
      editor.insertTextData(createPasteData(url));
      jest.runOnlyPendingTimers();

      const event = dispatchEvent.mock.calls
        .map(([value]) => value as CustomEvent)
        .find((value) => value.type === PASTE_AS_MENU_EVENT);

      expect(event).toBeDefined();
      expect(editor.string(event?.detail.range)).toBe(url);
    } finally {
      toDOMNode.mockRestore();
      jest.useRealTimers();
    }
  });

  it('keeps a link into another workspace as a plain link instead of an unresolvable mention', () => {
    const editor = createEditorWithEmptyParagraph();
    const url = `http://localhost:3000/app/${otherWorkspaceId}/${databaseViewId}`;

    const handled = editor.insertTextData(createPasteData(url));

    expect(handled).toBe(true);
    const leaves = paragraphLeaves(editor);

    expect(leaves.some((leaf) => 'mention' in leaf)).toBe(false);
    expect(leaves).toContainEqual({ text: url, href: url });
  });
});

describe('plain-text paragraph paste limits', () => {
  function setup(maxUpdate: number, maxSlow?: number) {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(server, 'getServerInfoSnapshot').mockReturnValue({
      status: 'available',
      info: { enable_page_history: true, max_update_bytes: maxUpdate, max_slow_sync_update_bytes: maxSlow },
    });
    jest.spyOn(notify, 'error').mockImplementation(() => undefined);
    jest.spyOn(insert, 'insertBlocksAtCaret').mockReturnValue(true);

    return createEditorWithParagraph('Keep this');
  }

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reports an oversized transaction without replacing the current selection', () => {
    const editor = setup(4 * 1024 * 1024, 16 * 1024 * 1024);
    const text = ('x'.repeat(99) + '\n').repeat(130_000).trimEnd();

    editor.selection = { anchor: { path: [0, 0], offset: 0 }, focus: { path: [0, 0], offset: 4 } };
    const selection = editor.selection;

    expect(editor.insertTextData(createPasteData(text))).toBe(true);
    expect(notify.error).toHaveBeenCalledTimes(1);
    expect(insert.insertBlocksAtCaret).not.toHaveBeenCalled();
    expect(paragraphLeaves(editor)).toEqual([{ text: 'Keep this' }]);
    expect(editor.selection).toEqual(selection);
  });

  it('uses UTF-8 bytes for multibyte text', () => {
    const editor = setup(1024);

    expect(editor.insertTextData(createPasteData('上野港'.repeat(130) + '\n부산'))).toBe(true);
    expect(notify.error).toHaveBeenCalledTimes(1);
    expect(insert.insertBlocksAtCaret).not.toHaveBeenCalled();
  });

  it.each([[1024, 4096], [0, 512]])('keeps a supported paste with limits %i and %i', (realtime, slow) => {
    const editor = setup(realtime, slow);

    expect(editor.insertTextData(createPasteData('上野港'.repeat(130) + '\n부산'))).toBe(true);
    expect(notify.error).not.toHaveBeenCalled();
    expect(insert.insertBlocksAtCaret).toHaveBeenCalledTimes(1);
  });
});
