import { act, render, screen } from '@testing-library/react';
import { createEditor, Editor, Transforms } from 'slate';
import { Editable, Slate, withReact } from 'slate-react';

import { PanelContext, PanelContextType, PanelProvider, PanelType } from './PanelsContext';

jest.mock('@/components/editor/components/toolbar/selection-toolbar/utils', () => ({ getRangeRect: () => null }));

it('keeps filtered results through dismissal and clears the query when reopening', async () => {
  const editor = withReact(createEditor());
  let panel!: PanelContextType;

  render(
    <Slate editor={editor} initialValue={[{ children: [{ text: '' }] }]}>
      <PanelProvider editor={editor}>
        <Editable />
        <PanelContext.Consumer>
          {(value) => {
            panel = value!;
            return <output>{panel.searchText}</output>;
          }}
        </PanelContext.Consumer>
      </PanelProvider>
    </Slate>
  );
  const open = () => panel.openPanel(PanelType.Slash, { top: 0, left: 0 });

  await act(async () => {
    Transforms.select(editor, Editor.start(editor, [0]));
    open();
    editor.insertText('不存在');
  });
  expect(screen.getByRole('status').textContent).toBe('不存在');
  act(() => panel.closePanel());
  expect(panel.activePanel).toBeUndefined();
  expect(screen.getByRole('status').textContent).toBe('不存在');
  act(open);
  expect(screen.getByRole('status').textContent).toBe('');
});

it.each([
  ['Read [docs](https:', '/'],
  ['http:/', '/'],
  ['https://example.com', '/'],
  ['https://example.com/key=', '+'],
  ['https://example.com/', '@'],
])('treats a trigger in a typed URL as text (%s%s)', async (prefix, trigger) => {
  const editor = withReact(createEditor());
  let panel!: PanelContextType;

  render(
    <Slate editor={editor} initialValue={[{ children: [{ text: prefix }] }]}>
      <PanelProvider editor={editor}>
        <Editable />
        <PanelContext.Consumer>
          {(value) => {
            panel = value!;
            return null;
          }}
        </PanelContext.Consumer>
      </PanelProvider>
    </Slate>
  );

  await act(async () => {
    Transforms.select(editor, Editor.end(editor, [0]));
    editor.insertText(trigger);
  });
  expect(panel.activePanel).toBeUndefined();
  expect(editor.string([0])).toBe(prefix + trigger);

  await act(async () => {
    editor.insertText(' ');
    editor.insertText('/');
  });
  expect(panel.activePanel).toBe(PanelType.Slash);
});
