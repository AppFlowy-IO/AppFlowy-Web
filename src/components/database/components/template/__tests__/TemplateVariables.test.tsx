import { fireEvent, render, screen } from '@testing-library/react';
import { createEditor, Node, Transforms } from 'slate';
import * as Y from 'yjs';

import type { YjsEditor } from '@/application/slate-yjs';
import { initializeDocumentStructure } from '@/application/slate-yjs/utils/yjs';
import { YDoc } from '@/application/types';

import { TemplateVariables } from '../TemplateVariables';


jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }),
}));
jest.mock('@/application/database-yjs/context', () => ({ useDatabase: () => ({ get: () => new Map() }) }));

function openVariables() {
  const doc = new Y.Doc() as YDoc;

  initializeDocumentStructure(doc, true, doc.guid);
  const editor = Object.assign(createEditor(), { sharedRoot: { doc }, flushLocalChanges: jest.fn() });

  editor.children = [{ children: [{ text: 'first' }] }, { children: [{ text: 'second' }] }] as typeof editor.children;
  Transforms.select(editor, { path: [0, 0], offset: 5 });
  render(<TemplateVariables doc={doc} editorRef={{ current: editor as unknown as YjsEditor }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Variables' }));
  fireEvent.click(screen.getByRole('button', { name: '@today' }));
  return editor;
}

it('inserts the next mention where the user moved the caret', () => {
  const editor = openVariables();

  Transforms.select(editor, { path: [1, 0], offset: 0 });
  fireEvent.click(screen.getByRole('button', { name: '@me' }));
  expect(Node.string(editor.children[0])).toBe('first@');
  expect(Node.string(editor.children[1])).toBe('@second');
  expect(editor.flushLocalChanges).toHaveBeenCalledTimes(2);
});

it('keeps consecutive mentions in order if Slate moves the caret to the start of the mention', () => {
  const editor = openVariables();

  Transforms.select(editor, { path: [0, 1], offset: 0 });
  fireEvent.click(screen.getByRole('button', { name: '@me' }));
  expect(Array.from(Node.texts(editor.children[0]), ([leaf]) => leaf)).toMatchObject([
    { text: 'first' },
    { mention: { template_when: '@today' } },
    { mention: { template_when: '@me' } },
  ]);
});
