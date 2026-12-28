import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createInstance } from 'i18next';
import { Profiler, type ReactNode } from 'react';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import * as Y from 'yjs';

import { mockResizeObserver } from '@/__mocks__/resizeObserver';
import en from '@/@types/translations/en.json';
import { databaseDoc, listRows, VIEW_ID, viewIn } from '@/application/database-yjs/__tests__/database-documents';
import { createCell, createRowDoc } from '@/application/database-yjs/__tests__/test-helpers';
import type { DatabaseContextState } from '@/application/database-yjs/context';
import { FieldType, TimelineLayout } from '@/application/database-yjs/database.type';
import type { ServerInfo } from '@/application/services/js-services/http/auth-api';
import { ruleApi } from '@/application/services/js-services/http/automation-api';
import { DatabaseViewLayout, type User, YjsDatabaseKey } from '@/application/types';
import AutomationButton from '@/components/database/automation/AutomationButton';
import { Cell } from '@/components/database/components/cell/Cell';
import { DatabaseContextProvider } from '@/components/database/DatabaseContext';
import DatabaseViews from '@/components/database/DatabaseViews';
import { RowActionsMenu } from '@/components/database/row-peek/RowActionsMenu';
import { RowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { RowPeekSurface } from '@/components/database/row-peek/RowPeekSurface';
import { AFConfigContext } from '@/components/main/app.hooks';
import { Log } from '@/utils/log';
import { configuredServerUrl, updateServerInfo } from '@/utils/server-info';

jest.mock('lodash-es', () => jest.requireActual('lodash'));
// Jest takes the ES modules of Preact, which the calendar cannot use here.
jest.mock('preact', () => jest.requireActual(require.resolve('preact').replace('preact.module.js', 'preact.js')));
jest.mock('preact/hooks', () =>
  jest.requireActual(require.resolve('preact/hooks').replace('hooks.module.js', 'hooks.js'))
);
jest.mock('preact/compat', () =>
  jest.requireActual(require.resolve('preact/compat').replace('compat.module.js', 'compat.js'))
);

// Real views: give a loaded CI runner room.
jest.setTimeout(30_000);

const texts = en.databaseAutomation;
const i18n = createInstance();
const now = new Date(2026, 10, 14, 12);
let focusMoves = 0;

/** jsdom has no pointer events. */
class TestPointerEvent extends MouseEvent {
  readonly pointerType: string;

  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? 'mouse';
  }
}

mockResizeObserver();
beforeAll(async () => {
  window.PointerEvent = TestPointerEvent as unknown as typeof PointerEvent;
  global.IntersectionObserver = ResizeObserver as unknown as typeof IntersectionObserver;
  // Two focus traps that do not know each other never stop. End their fight, so that the test fails.
  window.addEventListener('focusin', (event) => ++focusMoves > 100 && event.stopImmediatePropagation(), true);
  await i18n.use(initReactI18next).init({ lng: 'en', resources: { en: { translation: en } } });
});
beforeEach(() => {
  focusMoves = 0;
  jest.useFakeTimers({ advanceTimers: true, now });
  jest.restoreAllMocks();
  // jsdom measures nothing. With a size, the views draw their rows and columns.
  jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1000);
  jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(1000);
  jest.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  updateServerInfo(configuredServerUrl(), {
    status: 'available',
    info: {
      enable_database_automations: true,
      database_automation_triggers: ['button'],
      database_automation_actions: ['notify'],
      database_automation_scope_features: ['row_scoped_v1', 'button_interactions_v1'],
    } as ServerInfo,
  });
  jest.spyOn(ruleApi, 'list').mockResolvedValue({ items: [] });
  jest.spyOn(ruleApi, 'resolveButton').mockResolvedValue({
    automation_id: 'approve',
    revision: 1,
    enabled: true,
    connectors: [],
    has_open_target: true,
  });
  jest.spyOn(ruleApi, 'invokeButton').mockResolvedValue('accepted');
  jest.spyOn(ruleApi, 'buttonResult').mockResolvedValue({ status: 'queued' });
});
afterEach(() => {
  jest.useRealTimers();
});

const fields = {
  title: { id: 'title', name: 'Task', ty: FieldType.RichText, is_primary: true, type_option: {} },
  done: { id: 'done', name: 'Done', ty: FieldType.Checkbox, type_option: {} },
  send: { id: 'send', name: 'Send', ty: FieldType.Button, type_option: { [FieldType.Button]: { label: 'Approve' } } },
  due: { id: 'due', name: 'Due', ty: FieldType.DateTime, type_option: {} },
};

/** A database with the row "Launch" and a Button "Approve". */
function createDatabase(layout = DatabaseViewLayout.Grid, id = 'tasks') {
  const doc = databaseDoc({
    id,
    view: {
      name: 'Tasks',
      layout,
      field_settings: Object.fromEntries(Object.keys(fields).map((id) => [id, { visibility: 0, width: 180 }])),
      layout_settings: {
        [DatabaseViewLayout.Calendar]: { field_id: 'due' },
        [DatabaseViewLayout.Timeline]: { field_id: 'due', layout_ty: TimelineLayout.Week, table_field_ids: ['send'] },
      },
      groups: [
        { id: 'group', field_id: 'done', ty: FieldType.Checkbox, groups: [{ id: 'Yes' }, { id: 'No' }], content: '' },
      ],
    },
    fields,
  });

  viewIn(doc).set(YjsDatabaseKey.field_orders, Y.Array.from(Object.keys(fields).map((id) => ({ id }))) as never);
  listRows(doc, ['launch']);
  return {
    databaseDoc: doc,
    rowMap: {
      launch: createRowDoc('launch', id, {
        title: createCell(FieldType.RichText, 'Launch'),
        due: createCell(FieldType.DateTime, String(now.getTime() / 1000)),
      }),
    },
  };
}

function Page({
  children,
  user = 'clicker',
  ...context
}: { children: ReactNode; user?: string } & Partial<DatabaseContextState>) {
  const value = {
    databasePageId: VIEW_ID,
    activeViewId: VIEW_ID,
    workspaceId: 'workspace',
    readOnly: false,
    canWrite: true,
    blobPrefetchComplete: true,
    seedsReady: true,
    ...context,
  } as DatabaseContextState;

  return (
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <AFConfigContext.Provider
          value={{
            isAuthenticated: true,
            currentUser: { uuid: user } as User,
            updateCurrentUser: async () => undefined,
            openLoginModal: () => undefined,
          }}
        >
          <DatabaseContextProvider value={value}>{children}</DatabaseContextProvider>
        </AFConfigContext.Provider>
      </MemoryRouter>
    </I18nextProvider>
  );
}

const view = (
  <div className='appflowy-scroll-container'>
    <DatabaseViews
      activeViewId={VIEW_ID}
      databasePageId={VIEW_ID}
      visibleViewIds={[VIEW_ID]}
      onChangeView={() => undefined}
    />
  </div>
);
const cell = <Cell rowId='launch' fieldId='send' wrap={false} />;

const button = () => screen.findByRole('button', { name: 'Approve' });
const dialog = () => screen.queryByRole('dialog', { name: 'Approve' });
const backdrop = () => document.querySelector<HTMLElement>('[data-slot=dialog-overlay]')!;

async function run(pressed?: HTMLElement) {
  fireEvent.click(pressed ?? (await button()));
  await screen.findByText(texts.buttonQueued);
  // The time of a double click is over.
  act(() => void jest.advanceTimersByTime(500));
}

function tapBeside() {
  const beside = backdrop();

  fireEvent.pointerDown(beside, { pointerType: 'touch' });
  fireEvent.click(beside);
}

test.each([
  ['grid', DatabaseViewLayout.Grid, 1],
  ['list', DatabaseViewLayout.List, 1],
  ['gallery', DatabaseViewLayout.Gallery, 1],
  ['feed', DatabaseViewLayout.Feed, 1],
  ['board', DatabaseViewLayout.Board, 1],
  ['calendar', DatabaseViewLayout.Calendar, 1],
  // One in the bar and one in the table.
  ['timeline', DatabaseViewLayout.Timeline, 2],
])('a Button in the %s runs, and a press or tap beside its dialog closes only that', async (_place, layout, count) => {
  const navigateToRow = jest.fn();

  render(
    <Page {...createDatabase(layout)} navigateToRow={navigateToRow}>
      {view}
    </Page>
  );
  if (layout === DatabaseViewLayout.Calendar) fireEvent.click(await screen.findByText('Launch'));
  const buttons = await screen.findAllByRole('button', { name: 'Approve' });

  expect(buttons).toHaveLength(count);
  for (const pressed of buttons) {
    // jsdom does not know that a cell without pointer events gives the press to its row.
    expect(pressed.closest('.list-property-cell.pointer-events-none')).toBeNull();
    await run(pressed);
    fireEvent.pointerDown(backdrop(), { pointerType: 'mouse' });
    expect(dialog()).toBeNull();
    await run(pressed);
    tapBeside();
    expect(dialog()).toBeNull();
    expect(pressed.isConnected).toBe(true);
  }

  expect(ruleApi.invokeButton).toHaveBeenCalledTimes(2 * count);
  expect(navigateToRow).not.toHaveBeenCalled();
});

test('a reader sees only the label of a Button, and on a locked page the Button works', async () => {
  const database = createDatabase();
  const page = (canWrite: boolean) => (
    <Page {...database} readOnly canWrite={canWrite}>
      {cell}
    </Page>
  );
  const { rerender } = render(page(false));

  expect(screen.getByText('Approve')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  rerender(page(true));
  await run();
  expect(ruleApi.invokeButton).toHaveBeenCalledTimes(1);
});

test('the second click of a double click on a Button does not close its dialog', async () => {
  jest.useFakeTimers({ now }); // The clock moves only by hand.
  render(<Page {...createDatabase()}>{cell}</Page>);
  fireEvent.click(await button());
  await act(async () => jest.advanceTimersByTime(499));
  fireEvent.pointerDown(backdrop(), { pointerType: 'mouse' });
  expect(dialog()?.style.pointerEvents).toBe('none');
  tapBeside();
  expect(dialog()).toBeTruthy();
  act(() => void jest.advanceTimersByTime(1));
  expect(dialog()?.style.pointerEvents).toBe('auto');
  fireEvent.pointerDown(backdrop(), { pointerType: 'mouse' });
  expect(dialog()).toBeNull();
});

test('a Button shows the result of its run although the row has left the view', async () => {
  const database = createDatabase();
  let finish!: (result: Awaited<ReturnType<typeof ruleApi.buttonResult>>) => void;

  jest.mocked(ruleApi.buttonResult).mockReturnValue(new Promise((done) => (finish = done)));
  render(<Page {...database}>{view}</Page>);
  await run();
  act(() => listRows(database.databaseDoc, []));
  await waitFor(() => expect(screen.queryByText('Launch')).toBeNull());
  await act(async () => finish({ status: 'succeeded', target: { type: 'url', url: 'https://example.org/launch' } }));
  expect(screen.getByRole('link', { name: texts.openLink }).getAttribute('href')).toBe('https://example.org/launch');
});

test.each([
  ['account', { user: 'other' }],
  ['workspace', { workspaceId: 'other' }],
  ['database', createDatabase(DatabaseViewLayout.Grid, 'other')],
])('the dialog of a Button ends with its %s and does not come back', async (_what, other) => {
  const database = createDatabase();
  const page = (change = {}) => (
    <Page {...database} {...change}>
      {cell}
    </Page>
  );
  const { rerender } = render(page());

  await run();
  rerender(page(other));
  expect(await button()).toBeTruthy();
  expect(dialog()).toBeNull();
  rerender(page());
  expect(await button()).toBeTruthy();
  expect(dialog()).toBeNull();
});

test('the keyboard goes back to the Button when its dialog closes', async () => {
  render(<Page {...createDatabase()}>{cell}</Page>);
  const pressed = await button();

  await run();
  expect(dialog()?.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  await waitFor(() => expect(document.activeElement).toBe(pressed));
  expect(dialog()).toBeNull();
});

test('Back closes the dialog of a Button, which belongs to the row or view that is left', async () => {
  render(<Page {...createDatabase()}>{cell}</Page>);
  await run();
  act(() => void window.dispatchEvent(new PopStateEvent('popstate')));
  expect(dialog()).toBeNull();
});

test('Back does not drop the changed automation of a Button without a question', async () => {
  const back = () => act(() => void window.dispatchEvent(new PopStateEvent('popstate')));

  render(<Page {...createDatabase()}>{view}</Page>);
  fireEvent.click(await screen.findByTestId('grid-field-header-send'));
  fireEvent.click(await screen.findByTestId('grid-field-edit-property'));
  fireEvent.click(await screen.findByText(texts.createButtonRule));
  fireEvent.change(await screen.findByLabelText(texts.name), { target: { value: 'Tell the team' } });
  back();
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByText(en.button.cancel));
  expect(screen.getByDisplayValue('Tell the team')).toBeTruthy();
  back();
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByText(en.button.discard));
  await waitFor(() => expect(screen.queryByDisplayValue('Tell the team')).toBeNull());
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the automation of a Button that somebody edits stays while the page is read-only', async () => {
  const database = createDatabase();
  const page = (context?: Partial<DatabaseContextState>) => (
    <Page {...database} {...context}>
      {view}
    </Page>
  );
  const { rerender } = render(page());

  fireEvent.click(await screen.findByTestId('grid-field-header-send'));
  fireEvent.click(await screen.findByTestId('grid-field-edit-property'));
  fireEvent.click(await screen.findByText(texts.createButtonRule));
  const name = await screen.findByLabelText(texts.name);

  fireEvent.change(name, { target: { value: 'Tell the team' } });
  for (const context of [{ readOnly: true, canWrite: false }, undefined]) {
    rerender(page(context));
    expect(screen.getByDisplayValue('Tell the team')).toBe(name);
  }

  fireEvent.click(screen.getByRole('button', { name: texts.cancel }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the automations of a row stay open while the page is read-only', async () => {
  const database = createDatabase();
  const page = (readOnly: boolean) => (
    <Page {...database} readOnly={readOnly} canWrite={!readOnly}>
      <RowActionsMenu rowId='launch' reader={readOnly && 'Reader'}>
        <AutomationButton rowId='launch' />
      </RowActionsMenu>
    </Page>
  );
  const { rerender } = render(page(false));

  fireEvent.keyDown(screen.getByTestId('row-detail-more-actions'), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: texts.rowRules }));
  fireEvent.click(await screen.findByText(texts.create));
  const name = await screen.findByLabelText(texts.name);

  fireEvent.change(name, { target: { value: 'Tell the team' } });
  rerender(page(true));
  expect(screen.getByDisplayValue('Tell the team')).toBe(name);
  expect(screen.queryByText('Reader')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: texts.cancel }));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(await screen.findByText('Reader')).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the list of all events of a day stays open behind the dialog of a Button', async () => {
  const database = createDatabase(DatabaseViewLayout.Calendar);
  const rows = Array.from({ length: 8 }, (_, i) => 'row' + i);

  for (const id of rows) {
    Object.assign(database.rowMap, {
      [id]: createRowDoc(id, 'tasks', {
        title: createCell(FieldType.RichText, 'Event ' + id),
        due: createCell(FieldType.DateTime, String(now.getTime() / 1000)),
      }),
    });
  }

  listRows(database.databaseDoc, ['launch', ...rows]);
  jest.spyOn(Log, 'debug').mockImplementation(() => undefined);
  render(<Page {...database}>{view}</Page>);
  fireEvent.click(await screen.findByText(/\+ more/));
  const list = await screen.findByRole('dialog');

  fireEvent.click(within(list).getByText('Event row7'));
  const pressed = await button();

  await run(pressed);
  tapBeside();
  expect(dialog()).toBeNull();
  expect(pressed.isConnected).toBe(true);
  expect(list.isConnected).toBe(true);
});

test('the dialog of a Button in an opened row has the keyboard, and a tap beside it leaves the row open', async () => {
  const onClose = jest.fn();

  render(
    <Page {...createDatabase()}>
      <RowPeekLayout>
        <RowPeekSurface mode='center' open onClose={onClose} closeImmediately={onClose} prepare={async () => true}>
          {cell}
        </RowPeekSurface>
      </RowPeekLayout>
    </Page>
  );
  await run();
  expect(focusMoves).toBeLessThan(10);
  expect(dialog()?.contains(document.activeElement)).toBe(true);
  tapBeside();
  expect(dialog()).toBeNull();
  expect(await button()).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});

test('a change elsewhere in the database does not draw a Button again', async () => {
  const database = createDatabase();
  const onRender = jest.fn();

  render(
    <Page {...database}>
      <Profiler id='button' onRender={onRender}>
        {cell}
      </Profiler>
    </Page>
  );
  await button();
  onRender.mockClear();
  await act(async () => void viewIn(database.databaseDoc).set(YjsDatabaseKey.name, 'Renamed'));
  expect(onRender).not.toHaveBeenCalled();
});
