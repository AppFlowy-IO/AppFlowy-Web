import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import * as Y from 'yjs';

import { mockResizeObserver } from '@/__mocks__/resizeObserver';
import { DatabaseContext, DatabaseContextState } from '@/application/database-yjs/context';
import { ViewLayout, YDoc, YjsEditorKey } from '@/application/types';
import { AppOutlineContext } from '@/components/app/contexts/AppOutlineContext';
import OpenAction from '@/components/database/components/database-row/OpenAction';
import DatabaseRowModal from '@/components/database/DatabaseRowModal';
import { RowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';

mockResizeObserver();

jest.mock('@/application/database-yjs', () => jest.requireActual('@/application/database-yjs/context'));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useDuplicateRowDispatch: () => jest.fn(),
  useTrashAwareDeleteRowsDispatch: () => jest.fn(),
}));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/database/row-peek/RowPeekRowNavigation', () => ({ RowPeekRowNavigation: () => null }));
jest.mock('@/components/database/row-peek/RowPeekDocumentActions', () => ({
  RowPeekDocumentActions: ({ children }: { children?: import('react').ReactNode }) => <>{children}</>,
}));
jest.mock('@/components/database/DatabaseRow', () => ({
  DatabaseRow: function Draft({ leadingProperty }: { leadingProperty?: import('react').ReactNode }) {
    const { useRowPeekNavigationGuard } = jest.requireActual('@/components/database/row-peek/RowPeekNavigation');

    useRowPeekNavigationGuard(() => mockSave());
    return <>{leadingProperty}<input aria-label='Row draft' defaultValue='Unsaved draft' /></>;
  },
}));

const mockSave = jest.fn();
let doc: YDoc;

beforeEach(() => {
  mockSave.mockReturnValue(true);
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440, writable: true });
  doc = new Y.Doc() as YDoc;
  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, new Y.Map());
});

afterEach(() => doc.destroy());

function Fixture({ readOnly = false, leftOffset = 240, navigateToView = jest.fn() }) {
  const [open, setOpen] = useState(true);
  const context = {
    databaseDoc: doc, readOnly, workspaceId: 'workspace', activeViewId: 'tab', navigateToView,
  } as DatabaseContextState;

  return (
    <DatabaseContext.Provider value={context}>
      <RowPeekLayout leftOffset={leftOffset}>
        <OpenAction rowId='first' />
        <button onClick={() => setOpen(true)}>Reopen row</button>
        {open ? <DatabaseRowModal rowId='first' open onOpenChange={setOpen} /> : null}
      </RowPeekLayout>
    </DatabaseContext.Provider>
  );
}

async function chooseMode(mode: 'side' | 'center') {
  await act(async () => {
    fireEvent.keyDown(screen.getByTestId('row-peek-mode-menu'), { key: 'Enter' });
  });
  expect(screen.queryByTestId('row-default-peek-mode-menu')).toBeNull();
  await act(async () => fireEvent.click(screen.getByTestId(`row-peek-mode-${mode}`)));
}

it.each([false, true])('keeps mode choices temporary and reopens in side peek (readOnly=%s)', async (readOnly) => {
  const updates = jest.fn();

  doc.on('update', updates);
  render(<Fixture readOnly={readOnly} />);
  const editor = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Row draft' });

  fireEvent.change(editor, { target: { value: 'Keep my draft' } });
  await chooseMode('center');
  expect(screen.getByTestId('row-detail').getAttribute('data-peek-mode')).toBe('center');
  expect(screen.getByRole('textbox', { name: 'Row draft' })).toBe(editor);
  expect(editor.value).toBe('Keep my draft');
  await chooseMode('side');
  await chooseMode('center');
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByTestId('row-detail')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'Reopen row' }));
  await waitFor(() => expect(screen.getByTestId('row-detail').getAttribute('data-peek-mode')).toBe('side'));
  expect(updates).not.toHaveBeenCalled();
});

it.each(['CenterPeek', 'FullPage', 'NewTab'])('ignores legacy %s without rewriting it', async (legacyMode) => {
  const metas = new Y.Map([['row_default_peek_mode:first', legacyMode]]);

  doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database)?.set('metas', metas);
  const updates = jest.fn();

  doc.on('update', updates);
  render(<Fixture />);
  await screen.findByRole('textbox', { name: 'Row draft' });
  expect(screen.getByTestId('row-detail').getAttribute('data-peek-mode')).toBe('side');
  await chooseMode('center');
  await chooseMode('side');
  expect(metas.get('row_default_peek_mode:first')).toBe(legacyMode);
  expect(updates).not.toHaveBeenCalled();
});

it('keeps the narrow-window fallback centered until the user switches or reopens', async () => {
  const updates = jest.fn();

  doc.on('update', updates);
  const { rerender } = render(<Fixture leftOffset={800} />);

  await waitFor(() => expect(screen.getByTestId('row-detail').getAttribute('data-peek-mode')).toBe('center'));
  rerender(<Fixture leftOffset={240} />);
  await waitFor(() => expect(screen.getByTestId('row-detail').getAttribute('data-peek-mode')).toBe('center'));
  await chooseMode('side');
  expect(screen.getByTestId('row-detail').getAttribute('data-peek-mode')).toBe('side');
  expect(updates).not.toHaveBeenCalled();
});

it('opens the meeting database tab only from a side peek and only after the draft saves', async () => {
  const navigateToView = jest.fn();
  const tab = {
    view_id: 'tab', name: 'Grid', layout: ViewLayout.Grid, icon: null, is_private: false, is_published: false,
    parent_view_id: 'container', extra: { database_id: 'db', is_space: false }, children: [],
  };
  const parent = {
    ...tab, view_id: 'container', parent_view_id: 'space', name: 'My meetings', children: [tab],
    extra: { ...tab.extra, database_kind: 'meeting', is_database_container: true },
  };

  doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database)?.set('id', 'db');
  render(
    <AppOutlineContext.Provider value={{ outline: [parent] }}>
      <Fixture navigateToView={navigateToView} />
    </AppOutlineContext.Provider>
  );
  const location = () => screen.getByTestId('meeting-peek-filed-in');

  expect((await screen.findByTestId('meeting-peek-filed-in')).textContent).toBe('My meetings');
  await chooseMode('center');
  expect(screen.queryByTestId('meeting-peek-filed-in')).toBeNull();
  await chooseMode('side');

  mockSave.mockReturnValueOnce(false);
  await act(async () => fireEvent.click(location()));
  expect(navigateToView).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(location()));
  expect(navigateToView.mock.calls).toEqual([['tab']]);
  expect(screen.queryByTestId('row-detail')).toBeNull();
});
