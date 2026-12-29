import { act, render } from '@testing-library/react';
import { ReactNode } from 'react';
import { createEditor, type Descendant, type NodeEntry, Path } from 'slate';
import { type RenderElementProps, type RenderLeafProps, Slate, withReact } from 'slate-react';

import { BlockType } from '@/application/types';

import EditorEditable from '../Editable';

const mockRendered = jest.fn();
const mockContext = { readOnly: false, viewId: 'view', workspaceId: 'workspace' };
let mockLocalState = {};
let mockCode: (entry: NodeEntry) => object[] = () => [];
let mockSearch = { getMatchDecorations: (_: Path): object[] => [] };

jest.mock('../EditorContext', () => ({
  useEditorContext: () => mockContext,
  useEditorLocalState: () => mockLocalState,
}));
jest.mock('../shortcut.hooks', () => ({ useShortcuts: () => ({}) }));
jest.mock('../EditorOverlay', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/blocks/code/useDecorate', () => ({ useDecorate: () => mockCode }));
jest.mock('../components/find-replace/FindReplaceContext', () => ({ useFindReplaceDecorations: () => mockSearch }));
jest.mock('../components/element', () => ({
  Element: ({ attributes, children, element }: RenderElementProps) => {
    mockRendered(element.blockId);
    return <div {...attributes}>{children}</div>;
  },
}));
jest.mock('../components/leaf', () => ({
  Leaf: ({ attributes, children, leaf }: RenderLeafProps & { leaf: { class_name?: string } }) => (
    <span {...attributes} className={leaf.class_name}>{children}</span>
  ),
}));
jest.mock('../components/leaf/href/HrefPopover', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/panels/PanelsContext', () => ({
  PanelProvider: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../components/block-popover', () => ({ __esModule: true, default: () => null }));
jest.mock('../components/block-popover/BlockPopoverContext', () => ({
  BlockPopoverProvider: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('../components/remote-selections', () => ({ RemoteSelectionsLayer: () => null }));
jest.mock('@/components/inline-comment/editor/InlineCommentEditorControls', () => ({
  InlineCommentEditorControls: () => null,
}));

const word = (path: Path, class_name: string) => ({
  anchor: { path, offset: 0 },
  focus: { path, offset: 5 },
  class_name,
});

function openPage() {
  const editor = withReact(createEditor());
  const blocks = ['one', 'two', 'three'].map((blockId) => ({
    type: BlockType.Paragraph, blockId, data: {}, children: [{ text: 'Hello world' }],
  })) as Descendant[];
  const page = () => (
    <Slate editor={editor} initialValue={blocks}>
      <EditorEditable />
    </Slate>
  );
  const view = render(page());

  return {
    editor,
    update: () => view.rerender(page()),
    marked: () => Array.from(view.container.querySelectorAll('[class][data-slate-leaf]')).map((leaf) => leaf.className),
  };
}

beforeEach(() => {
  mockLocalState = {};
  mockCode = () => [];
  mockSearch = { getMatchDecorations: () => [] };
});

it('one typed letter renders only its own block', async () => {
  const { editor } = openPage();

  await act(async () => editor.select({ path: [1, 0], offset: 5 }));
  mockRendered.mockClear();
  await act(async () => editor.insertText('!'));
  expect(mockRendered.mock.calls).toEqual([['two']]);
});

it.each([
  ['marks for the toolbar', () => { mockLocalState = { decorateState: { ai: { range: word([2, 0], ''), class_name: 'found' } } }; }],
  ['colours of code', () => { mockCode = ([, path]) => Path.equals(path, [2, 0]) ? [word(path, 'found')] : []; }],
  ['results of a search', () => {
    mockSearch = { getMatchDecorations: (path) => Path.equals(path, [2, 0]) ? [word(path, 'found')] : [] };
  }],
])('%s reach a block that has not changed, and leave it again', async (_, mark) => {
  const { editor, marked, update } = openPage();

  await act(async () => editor.select({ path: [0, 0], offset: 5 }));
  await act(async () => editor.insertText('!'));
  mark();
  update();
  expect(marked()).toEqual(['found']);
  await act(async () => editor.insertText('!'));
  expect(marked()).toEqual(['found']);

  mockLocalState = {};
  mockCode = () => [];
  mockSearch = { getMatchDecorations: () => [] };
  update();
  expect(marked()).toEqual([]);
});
