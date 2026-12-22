import { act, fireEvent, render, screen } from '@testing-library/react';
import { createEditor, Transforms } from 'slate';
import { ReactEditor, Slate, withReact } from 'slate-react';

import { YjsEditor } from '@/application/slate-yjs';
import { CustomEditor } from '@/application/slate-yjs/command';
import { BlockType, YjsEditorKey } from '@/application/types';
import { useIsTemplateDocument } from '@/components/database/components/template/TemplateParentContext';
import { DEFAULT_CALLOUT_DATA } from '@/components/editor/components/blocks/callout/callout.utils';
import { turnCalloutIntoPage } from '@/components/editor/components/blocks/callout/turn-callout-into-page';
import { BlockNode } from '@/components/editor/editor.type';
import { EditorContext, EditorContextState } from '@/components/editor/EditorContext';

import { BlockTurnInto } from '../BlockTurnInto';
import { useBlockMenuNode } from '../useBlockMenuNode';

import type { ReactNode } from 'react';

jest.mock('@/components/database/components/template/TemplateParentContext', () => ({ useIsTemplateDocument: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/slate-yjs/command', () => ({ CustomEditor: { turnToBlock: jest.fn() } }));
jest.mock('@/components/_shared/popover', () => ({
  Popover: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? <div>{children}</div> : null),
}));
jest.mock('@/components/editor/components/blocks/callout/turn-callout-into-page', () => ({
  turnCalloutIntoPage: jest.fn(() => Promise.resolve()),
}));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));

function block(type = BlockType.Paragraph): BlockNode {
  return {
    blockId: 'selected',
    type,
    data: {},
    children: [{ type: YjsEditorKey.text, children: [{ text: 'Original text' }] }],
  } as BlockNode;
}

function setup(node = block(), locked = false, context: Partial<EditorContextState> = {}) {
  const editor = withReact(createEditor());
  const close = jest.fn();
  const editorContext = { workspaceId: 'workspace', viewId: 'view', readOnly: false, ...context } as EditorContextState;

  editor.isElementReadOnly = () => locked;
  render(
    <EditorContext.Provider value={editorContext}>
      <Slate editor={editor} initialValue={[node]}>
        <BlockTurnInto node={node} onClose={close} />
      </Slate>
    </EditorContext.Provider>
  );
  return { editor, close, editorContext };
}

beforeEach(() => jest.clearAllMocks());

it.each([
  BlockType.Paragraph,
  BlockType.HeadingBlock,
  BlockType.BulletedListBlock,
  BlockType.NumberedListBlock,
  BlockType.TodoListBlock,
  BlockType.ToggleListBlock,
  BlockType.QuoteBlock,
  BlockType.CodeBlock,
])('uses the shared conversion command for %s → callout', (type) => {
  const { editor, close } = setup(block(type));

  fireEvent.click(screen.getByRole('button', { name: 'document.plugins.optionAction.turnInto' }));
  fireEvent.click(screen.getByRole('button', { name: 'document.slashMenu.name.callout' }));
  expect(CustomEditor.turnToBlock).toHaveBeenCalledWith(
    editor,
    'selected',
    BlockType.CalloutBlock,
    DEFAULT_CALLOUT_DATA
  );
  expect(close).toHaveBeenCalledTimes(1);
});

it.each([
  ['selected', true],
  ['removed', false],
] as const)('restores editor focus after conversion only if the target still exists (%s)', async (id, shouldFocus) => {
  const { editor, close } = setup();
  const focus = jest.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined);

  jest.spyOn(ReactEditor, 'blur').mockImplementation(() => undefined);
  jest.spyOn(YjsEditor, 'connected').mockReturnValue(true);
  jest.mocked(CustomEditor.turnToBlock).mockReturnValueOnce(id);

  try {
    fireEvent.click(screen.getByRole('button', { name: 'document.plugins.optionAction.turnInto' }));
    fireEvent.click(screen.getByRole('button', { name: 'document.slashMenu.name.heading1' }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(focus).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise(requestAnimationFrame);
    });
    expect(focus).toHaveBeenCalledTimes(shouldFocus ? 1 : 0);
    if (shouldFocus) expect(focus).toHaveBeenCalledWith(editor);
  } finally {
    jest.restoreAllMocks();
  }
});

it('keeps heading levels distinct and does not reset the current block type', () => {
  const node = { ...block(BlockType.HeadingBlock), data: { level: 2 } };
  const { editor } = setup(node);

  fireEvent.click(screen.getByRole('button', { name: 'document.plugins.optionAction.turnInto' }));
  expect(screen.getByRole('button', { name: 'document.slashMenu.name.heading2' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'document.slashMenu.name.heading1' }));
  expect(CustomEditor.turnToBlock).toHaveBeenCalledWith(editor, 'selected', BlockType.HeadingBlock, { level: 1 });
});

it('omits Page conversion for callouts in a row template draft', () => {
  jest.mocked(useIsTemplateDocument).mockReturnValueOnce(true);
  setup(block(BlockType.CalloutBlock), false, { addPage: jest.fn() });

  jest.mocked(useIsTemplateDocument).mockReturnValueOnce(true);
  fireEvent.click(screen.getByRole('button', { name: 'document.plugins.optionAction.turnInto' }));
  expect(screen.queryByRole('button', { name: 'editor.page' })).toBeNull();
});

it('offers Page conversion for callouts only when the host can create pages', () => {
  const addPage = jest.fn();
  const { editor, close, editorContext } = setup(block(BlockType.CalloutBlock), false, { addPage });

  fireEvent.click(screen.getByRole('button', { name: 'document.plugins.optionAction.turnInto' }));
  fireEvent.click(screen.getByRole('button', { name: 'editor.page' }));
  expect(turnCalloutIntoPage).toHaveBeenCalledWith(editor, editorContext, 'selected');
  expect(close).toHaveBeenCalledTimes(1);
});

it.each([
  ['a paragraph with page creation', BlockType.Paragraph, { addPage: jest.fn() }],
  ['a callout without page creation', BlockType.CalloutBlock, {}],
])('does not offer Page conversion for %s', (_, type, context) => {
  setup(block(type), false, context);
  fireEvent.click(screen.getByRole('button', { name: 'document.plugins.optionAction.turnInto' }));
  expect(screen.queryByRole('button', { name: 'editor.page' })).toBeNull();
});

it.each([BlockType.SimpleTableBlock, BlockType.GridBlock, BlockType.ImageBlock, BlockType.OutlineBlock])(
  'does not offer text conversion for %s',
  (type) => {
    setup(block(type));
    expect(screen.queryByRole('button')).toBeNull();
  }
);

it('does not offer conversion for a locked block', () => {
  setup(block(), true);
  expect(screen.queryByRole('button')).toBeNull();
});

it('handles a block removed while its submenu is open', async () => {
  const { editor, close } = setup();

  fireEvent.click(screen.getByRole('button', { name: 'document.plugins.optionAction.turnInto' }));
  await act(async () => {
    Transforms.removeNodes(editor, { at: [0] });
  });
  fireEvent.click(screen.getByRole('button', { name: 'document.slashMenu.name.callout' }));
  expect(CustomEditor.turnToBlock).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
});

it('subscribes to the selected block without rerendering for unrelated block edits', async () => {
  const editor = withReact(createEditor());
  const renderNode = jest.fn();

  function SelectedNode() {
    const node = useBlockMenuNode('selected');

    renderNode(node);
    return <output>{JSON.stringify(node?.data ?? null)}</output>;
  }

  render(
    <Slate editor={editor} initialValue={[block(), { ...block(), blockId: 'other' }]}>
      <SelectedNode />
    </Slate>
  );
  const initialRenders = renderNode.mock.calls.length;

  await act(async () => {
    Transforms.setNodes(editor, { data: { bgColor: 'other' } }, { at: [1] });
  });
  expect(renderNode).toHaveBeenCalledTimes(initialRenders);
  await act(async () => {
    Transforms.setNodes(editor, { data: { bgColor: 'updated' } }, { at: [0] });
  });
  expect(screen.getByRole('status').textContent).toBe('{"bgColor":"updated"}');
  await act(async () => {
    Transforms.removeNodes(editor, { at: [0] });
  });
  expect(screen.getByRole('status').textContent).toBe('null');
});
