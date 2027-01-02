import { EventEmitter } from 'events';

import { act, fireEvent, render, screen } from '@testing-library/react';
import { createEditor, Editor, Transforms } from 'slate';
import { Editable, Slate, withReact } from 'slate-react';

import { APP_EVENTS } from '@/application/constants';

import { FindReplaceProvider } from '../FindReplaceContext';
import * as search from '../searchUtils';

const mockEvents = new EventEmitter();

jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/app.hooks', () => ({ useEventEmitterOptional: () => mockEvents }));
jest.mock('@/components/editor/EditorContext', () => ({ useEditorContext: () => ({ viewId: 'proposal' }) }));

async function openFind() {
  const editor = withReact(createEditor());

  render(
    <Slate editor={editor} initialValue={[{ children: [{ text: 'Deadline is Friday' }] }]}>
      <FindReplaceProvider>
        <Editable />
      </FindReplaceProvider>
    </Slate>
  );

  await act(async () => {
    mockEvents.emit(APP_EVENTS.FIND_AND_REPLACE, { viewId: 'proposal' });
  });

  const input = screen.getByTestId('find-and-replace-find-input');

  return { editor, input, type: (value: string) => fireEvent.change(input, { target: { value } }) };
}

const settle = () => {
  act(() => {
    jest.advanceTimersByTime(250);
  });
};

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('displays only the result of the current query and disables stale actions', async () => {
  const { type, input } = await openFind();
  const next = screen.getByTestId('find-and-replace-next');
  const replace = screen.getByTestId('find-and-replace-replace');

  type('Friday');
  expect(input.parentElement?.textContent).toBe('');
  settle();
  expect(input.parentElement?.textContent).toBe('1/1');
  expect(next.hasAttribute('disabled')).toBe(false);
  expect(replace.hasAttribute('disabled')).toBe(false);

  type('Monday');
  expect(input.parentElement?.textContent).toBe('');
  expect(next.hasAttribute('disabled')).toBe(true);
  expect(replace.hasAttribute('disabled')).toBe(true);
  settle();
  expect(input.parentElement?.textContent).toBe('findAndReplace.noResult');
});

it('scans once after typing, and updates when the document changes', async () => {
  const { type, editor, input } = await openFind();
  const scans = jest.spyOn(search, 'findMatches');

  type('Fr');
  type('Friday');
  settle();
  settle();
  expect(scans).toHaveBeenCalledTimes(1);

  await act(async () => {
    Transforms.insertText(editor, ' or Friday', { at: Editor.end(editor, []) });
  });
  settle();
  expect(input.parentElement?.textContent).toBe('1/2');
  expect(scans).toHaveBeenCalledTimes(2);
});

it('cancels a pending search when closed', async () => {
  const { type, input } = await openFind();
  const scans = jest.spyOn(search, 'findMatches');

  type('Friday');
  fireEvent.keyDown(input, { key: 'Escape' });
  settle();
  expect(scans).not.toHaveBeenCalled();
});
