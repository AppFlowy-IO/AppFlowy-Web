import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import {
  initializePrivateMeetingDatabase,
  openPrivateMeetingDatabase,
} from '@/application/integrations/meeting-settings';
import { type MeetingMatches, searchMeetingRows } from '@/application/services/domains/search';
import { moveDatabaseRow } from '@/application/services/js-services/http/move-database-row-api';
import { waitForDrain } from '@/application/sync-outbox';
import { AccessLevel, Types, ViewLayout } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import * as gridFrames from '@/components/database/components/grid/GridFrames';
import type { RowPeekOrder } from '@/components/database/row-peek/RowPeekOrder';

import { queryMeetings } from '../meeting-query';
import { MeetingNotes } from '../MeetingNotes';
import { MeetingTable } from '../MeetingTable';

import type { MeetingRecord } from '../meeting-source-rows';

const mockPeek = jest.fn<Promise<undefined>, [MeetingRecord, RowPeekOrder]>(async () => undefined);
const mockUpdate = jest.fn();
const mockCreate = jest.fn();
const mockToView = jest.fn();
const mockPrepare = jest.fn();
const mockLoadViewMeta = jest.fn();
const mockRefreshMove = jest.fn();
let mockWritable = false;
let mockFailed = false;
let mockSupported = true;
let mockSynced = true;
let mockSourceLoading = false;
let mockSourceFailed = false;
let mockEmpty = false;
let mockFilters = {};
let mockSettings = {};

jest.unmock('lodash-es/isEqual');

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/hooks/useServerInfo', () => ({
  useServerInfoState: () => ({ status: 'available', info: { supports_meeting_grid: mockSupported } }),
}));
jest.mock('@/components/app/hooks/useMeetingDatabaseCreation', () => ({
  useMeetingDatabaseCreation: () => ({ enabled: true }),
}));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({ toView: mockToView, loadViewMeta: mockLoadViewMeta }),
}));
jest.mock('@/application/row-document/lifecycle', () => ({ rowDocumentIdFromRowId: () => 'doc' }));
jest.mock('@/application/sync-outbox', () => ({ waitForDrain: jest.fn() }));
jest.mock('@/application/services/domains', () => ({
  AccessService: {
    getObjectPermission: async (_workspace: string, id: string) => ({
      object_id: id, collab_type: Types.Database, governing_view_id: id, access_level: AccessLevel.ReadAndWrite,
      can_read: true, can_write: true, can_comment: true, can_share: false,
    }),
  },
}));
jest.mock('@/components/database/row-peek/RowPeekLayout', () => ({
  ...jest.requireActual('@/components/database/row-peek/RowPeekLayout'),
  useRowPeekLayout: () => ({ owner: Symbol('row'), prepareNavigation: mockPrepare }),
}));
jest.mock('@/components/app/settings/MeetingDatabaseDialog', () => ({ MeetingDatabaseDialog: () => null }));
jest.mock('@/application/services/domains/search', () => ({ searchMeetingRows: jest.fn() }));
jest.mock('@/components/app/settings/MeetingDestinationPicker', () => ({
  MeetingDestinationOptions: ({ onChange }: { onChange: (value: { kind: string; id: string; databaseId: string }) => void }) => (
    <>
      <button onClick={() => onChange({ kind: 'database', id: 'other', databaseId: 'db' })}>Current</button>
      <button onClick={() => onChange({ kind: 'database', id: 'target-tab', databaseId: 'target' })}>Move</button>
    </>
  ),
}));
jest.mock('@/application/services/js-services/http/move-database-row-api', () => ({ moveDatabaseRow: jest.fn() }));
jest.mock('@/application/integrations/meeting-settings', () => ({
  initializePrivateMeetingDatabase: jest.fn(),
  openPrivateMeetingDatabase: jest.fn(),
}));
jest.mock('@/application/integrations/meeting-aggregate', () => ({
  useMeetingAggregate: () => ({
    ready: true,
    synced: mockSynced,
    failed: mockFailed,
    update: mockUpdate,
    snapshot: { sources: mockEmpty ? {} : { db: 'tab' }, settings: mockSettings, widths: {}, filters: mockFilters },
  }),
}));
jest.mock('../useMeetingSources', () => ({
  useMeetingSources: () => ({
    rows: mockEmpty
      ? []
      : [
          {
            rowId: 'row',
            databaseId: 'db',
            viewId: 'tab',
            title: 'Source note',
            attendees: [],
            filedIn: 'Roadmap',
            createdTime: 1,
            canTrash: mockWritable,
          },
        ],
    sources: mockEmpty ? [] : [{ databaseId: 'db', viewId: 'tab', name: 'Roadmap' }],
    searchScope: mockEmpty ? '' : 'db/tab',
    loading: mockSourceLoading,
    failed: mockSourceFailed,
    peek: mockPeek,
    refreshMove: mockRefreshMove,
    sourceHosts: <div>Original source</div>,
  }),
}));
jest.mock('@/i18n/useAppLocale', () => ({ useAppLocale: () => 'en' }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn(), warning: jest.fn() } }));

const view = () => <MeetingNotes workspaceId='workspace' busy={false} onCreate={mockCreate} />;

const sourceView = (id: string) => ({
  view_id: id, name: 'Roadmap', layout: ViewLayout.Grid, parent_view_id: id === 'tab' ? 'folder' : 'workspace',
  extra: { database_id: id === 'target-tab' ? 'target' : 'db', is_database_container: id === 'folder' },
});

const originalResizeObserver = global.ResizeObserver;

beforeAll(() => {
  global.ResizeObserver = class {
    observe() {
      return undefined;
    }
    unobserve() {
      return undefined;
    }
    disconnect() {
      return undefined;
    }
  };
});
afterAll(() => {
  global.ResizeObserver = originalResizeObserver;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockPrepare.mockResolvedValue(true);
  jest.mocked(waitForDrain).mockResolvedValue(true);
  mockLoadViewMeta.mockImplementation(async (id: string) => sourceView(id));
  mockWritable = false;
  mockFailed = false;
  mockSupported = true;
  mockSynced = true;
  mockSourceLoading = false;
  mockSourceFailed = false;
  mockEmpty = false;
  mockFilters = {};
  mockSettings = {};
  jest.mocked(initializePrivateMeetingDatabase).mockResolvedValue({
    database_id: 'db',
    view_id: 'tab',
    container_id: 'parent',
    space_id: 'space',
  });
});

it('skips provisioning when a source exists, dispatches New without forcing a private Grid and peeks through the source', async () => {
  render(view());
  expect(screen.getByText('Source note')).toBeTruthy();
  expect(openPrivateMeetingDatabase).not.toHaveBeenCalled();
  expect(initializePrivateMeetingDatabase).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('meetings-new'));
  expect(mockCreate).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.click(screen.getByTestId('row-expand-button')); });
  expect(mockPeek).toHaveBeenCalledWith(expect.objectContaining({ rowId: 'row', viewId: 'tab' }), expect.anything());
  expect(screen.queryByTestId('meeting-row-more-row')).toBeNull();
  expect(mockToView).not.toHaveBeenCalled();
});

it('keeps both row icons unchanged during a single pending peek and reports only a genuine failure', async () => {
  let finish!: () => void;

  mockPeek.mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve(undefined); }));
  render(view());
  const title = screen.getByRole('button', { name: 'Source note' });
  const expand = screen.getByTestId('row-expand-button');
  const noteIcon = title.firstElementChild;
  const peekIcon = expand.firstElementChild;

  fireEvent.click(title);
  expect(title.getAttribute('aria-busy')).not.toBe('true');
  expect(title.hasAttribute('disabled')).toBe(true);
  expect(title.firstElementChild).toBe(noteIcon);
  expect(expand.firstElementChild).toBe(peekIcon);
  expect(title.querySelector('.animate-progress-container')).toBeNull();
  expect(expand.querySelector('.animate-progress-container')).toBeNull();
  expect(expand.hasAttribute('disabled')).toBe(true);
  fireEvent.click(expand);
  fireEvent.click(title);
  expect(mockPeek).toHaveBeenCalledTimes(1);
  await act(async () => { finish(); });
  expect(notify.error).not.toHaveBeenCalled();
  expect(title.getAttribute('aria-busy')).not.toBe('true');
  expect(title.hasAttribute('disabled')).toBe(false);
  expect(title.querySelector('.animate-progress-container')).toBeNull();
  expect(expand.hasAttribute('disabled')).toBe(false);

  mockPeek.mockRejectedValueOnce(new Error('Meeting no longer available'));
  await act(async () => { fireEvent.click(expand); });
  expect(mockPeek).toHaveBeenCalledTimes(2);
  expect(notify.error).toHaveBeenCalledTimes(1);
  expect(notify.error).toHaveBeenCalledWith('meetings.actionError');
  expect(title.hasAttribute('disabled')).toBe(false);
  expect(expand.hasAttribute('disabled')).toBe(false);
});

it('keeps the list idle while side peek moves between notes and ignores repeat clicks', async () => {
  const rows = ['First', 'Second'].map((title) => ({
    rowId: title, databaseId: 'db', viewId: 'tab', title,
    attendees: ['Nathan'], filedIn: 'Roadmap', createdTime: 1, canTrash: false,
  }));
  let finish!: () => void;
  const hold = () => new Promise<undefined>((resolve) => { finish = () => resolve(undefined); });

  mockPeek.mockReturnValueOnce(hold());
  render(
    <MeetingTable
      groups={[{ id: 'all', label: '', rank: 1, rows }]}
      sources={[]}
      snapshot={{ sources: { db: 'tab' }, settings: {}, widths: {}, filters: {} }}
      update={mockUpdate}
      searching={false}
      peek={mockPeek}
      onMove={mockToView}
      trash={jest.fn()}
    />
  );
  const table = screen.getByTestId('meeting-aggregate-table');
  const first = screen.getByRole('button', { name: 'First' });
  const second = screen.getByRole('button', { name: 'Second' });

  fireEvent.click(first);
  expect(first.hasAttribute('disabled')).toBe(true);
  expect(second.hasAttribute('disabled')).toBe(false);
  fireEvent.click(second);
  expect(mockPeek).toHaveBeenCalledTimes(1);
  await act(async () => { finish(); });

  const order = mockPeek.mock.calls[0][1];
  const frames = jest.spyOn(gridFrames, 'GridRowFrame');

  try {
    for (const move of [order.actions('First')!.next!, order.actions('Second')!.previous!]) {
      mockPeek.mockClear().mockReturnValueOnce(hold());
      act(() => { move(); });
      expect(table.querySelector('button:disabled:not([data-testid^="meeting-filed-in-"])')).toBeNull();
      act(() => { move(); });
      expect(mockPeek).toHaveBeenCalledTimes(1);
      expect(mockPeek.mock.calls[0][1]).toBe(order);
      await act(async () => { finish(); });
    }

    expect(frames).not.toHaveBeenCalled();
  } finally {
    frames.mockRestore();
  }
});

async function chooseDatabase(label = 'Move') {
  fireEvent.click(screen.getByTestId('meeting-filed-in-row'));
  const button = await screen.findByText(label);

  await act(async () => { fireEvent.click(button); });
}

it('prevents a read-only meeting from being moved', () => {
  render(view());
  expect(screen.getByTestId('meeting-filed-in-row').hasAttribute('disabled')).toBe(true);
});

it('warns about lost links and properties before a destination is chosen', async () => {
  mockWritable = true;
  render(view());
  fireEvent.click(screen.getByTestId('meeting-filed-in-row'));
  const picker = await screen.findByRole('dialog', { name: 'meetings.moveTo' });
  const warning = within(picker).getByText('grid.row.moveWarning');

  expect(picker.getAttribute('aria-describedby')).toBe(warning.id);
  expect(warning.compareDocumentPosition(within(picker).getByText('Move')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(moveDatabaseRow).not.toHaveBeenCalled();
});

it('disables cloud moves while offline and restores them on reconnect', () => {
  mockWritable = true;
  const status = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

  try {
    render(view());
    const filed = screen.getByTestId('meeting-filed-in-row');

    expect(filed.hasAttribute('disabled')).toBe(true);
    status.mockReturnValue(true);
    fireEvent(window, new Event('online'));
    expect(filed.hasAttribute('disabled')).toBe(false);
    fireEvent.click(filed);
    expect(screen.getByText('Move')).toBeTruthy();
    status.mockReturnValue(false);
    fireEvent(window, new Event('offline'));
    expect(screen.queryByText('Move')).toBeNull();
    expect(moveDatabaseRow).not.toHaveBeenCalled();
  } finally {
    status.mockRestore();
  }
});

const movedNote = {
  row_id: 'row',
  document_id: 'doc',
  database_id: 'target',
  view_id: 'target-tab',
  added_field_ids: [],
  omitted_field_ids: [],
};

it('moves only after a draft saves, leaves the current database alone and never navigates', async () => {
  mockWritable = true;
  mockPrepare.mockResolvedValueOnce(false);
  render(view());
  await chooseDatabase('Current');
  expect(mockPrepare).not.toHaveBeenCalled();
  await chooseDatabase();
  expect(mockPrepare).toHaveBeenCalledTimes(1);
  expect(moveDatabaseRow).not.toHaveBeenCalled();
  jest.mocked(moveDatabaseRow).mockResolvedValueOnce(movedNote);
  await chooseDatabase();
  expect(moveDatabaseRow).toHaveBeenCalledTimes(1);
  expect(mockToView).not.toHaveBeenCalled();
  expect(mockRefreshMove).toHaveBeenCalledWith('db', 'target');
  const patch = mockUpdate.mock.calls[0][0];

  expect(patch({ sources: {} })).toEqual({ sources: { target: 'target-tab' } });
  expect(patch({ sources: { target: 'existing' } })).toEqual({});
  expect(notify.warning).not.toHaveBeenCalled();
});

it('waits for the committed draft to sync and leaves the source mounted if draining fails', async () => {
  mockWritable = true;
  let finish!: (drained: boolean) => void;

  jest.mocked(waitForDrain).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  render(view());
  await chooseDatabase();
  expect(waitForDrain).toHaveBeenCalledWith(['db', 'row', 'doc', 'target']);
  expect(mockPrepare.mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(waitForDrain).mock.invocationCallOrder[0]);
  expect(moveDatabaseRow).not.toHaveBeenCalled();
  await act(async () => finish(false));
  expect(notify.error).toHaveBeenCalledWith('meetings.moveError');
  expect(mockRefreshMove).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(moveDatabaseRow).not.toHaveBeenCalled();
});

it.each(['tab', 'folder', 'target-tab'])('checks the authoritative %s lock after pending edits drain', async (locked) => {
  mockWritable = true;
  mockLoadViewMeta.mockImplementation(async (id: string) => ({ ...sourceView(id), is_locked: id === locked }));
  render(view());
  await chooseDatabase();
  expect(mockLoadViewMeta).toHaveBeenCalledWith(locked, undefined, { authoritative: true, metadataOnly: true });
  expect(mockLoadViewMeta.mock.invocationCallOrder[0]).toBeGreaterThan(jest.mocked(waitForDrain).mock.invocationCallOrder[0]);
  expect(moveDatabaseRow).not.toHaveBeenCalled();
  expect(mockRefreshMove).not.toHaveBeenCalled();
  expect(notify.error).toHaveBeenCalledWith('meetings.moveError');
});

it('links and refreshes the destination with one warning when Cloud skips two-way relations', async () => {
  mockWritable = true;
  jest.mocked(moveDatabaseRow).mockResolvedValueOnce({
    ...movedNote,
    added_field_ids: ['deadline'],
    omitted_field_ids: ['previous-meetings', 'follow-up-meetings'],
  });
  render(view());
  await chooseDatabase();
  expect(moveDatabaseRow).toHaveBeenCalledTimes(1);
  expect(mockUpdate.mock.calls[0][0]({ sources: {} })).toEqual({ sources: { target: 'target-tab' } });
  expect(mockRefreshMove).toHaveBeenCalledWith('db', 'target');
  expect(notify.warning).toHaveBeenCalledTimes(1);
  expect(notify.warning).toHaveBeenCalledWith('meetings.moveOmitted');
  expect(notify.error).not.toHaveBeenCalled();
  expect(mockToView).not.toHaveBeenCalled();
});

it('aborts a pending move when switching workspaces and ignores a late success', async () => {
  mockWritable = true;
  let finish!: () => void;

  jest.mocked(moveDatabaseRow).mockReturnValueOnce(new Promise((resolve) => {
    finish = () => resolve({ ...movedNote, omitted_field_ids: ['previous-meetings'] });
  }));
  const { rerender } = render(view());

  await chooseDatabase();
  expect(screen.getByTestId('meeting-filed-in-row').hasAttribute('disabled')).toBe(true);
  const signal = jest.mocked(moveDatabaseRow).mock.calls[0][4];

  expect(signal.aborted).toBe(false);
  rerender(<MeetingNotes workspaceId='another-workspace' busy={false} onCreate={mockCreate} />);
  expect(signal.aborted).toBe(true);
  await act(async () => { finish(); });
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(mockRefreshMove).not.toHaveBeenCalled();
  expect(notify.warning).not.toHaveBeenCalled();
  expect(notify.error).not.toHaveBeenCalled();
});

it('reports a refused move as failed', async () => {
  mockWritable = true;
  jest.mocked(moveDatabaseRow).mockRejectedValueOnce({ response: { status: 403 } });
  render(view());
  await chooseDatabase();
  expect(notify.error).toHaveBeenCalledWith('meetings.moveError');
  expect(notify.warning).not.toHaveBeenCalled();
  expect(mockRefreshMove).not.toHaveBeenCalled();
});

it('asks the user to check both databases and revalidates without retrying a move whose receipt was lost', async () => {
  mockWritable = true;
  jest.mocked(moveDatabaseRow).mockRejectedValueOnce(new Error('request timed out'));
  render(view());
  await chooseDatabase();
  expect(moveDatabaseRow).toHaveBeenCalledTimes(1);
  expect(mockToView).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(mockRefreshMove).toHaveBeenCalledWith('db', 'target');
  expect(screen.getByTestId('meeting-filed-in-row').textContent).toBe('Roadmap');
  expect(screen.getByTestId('meeting-row-row').getAttribute('data-database-id')).toBe('db');
  expect(notify.warning).toHaveBeenCalledWith('grid.row.moveUnconfirmed');
  expect(notify.error).not.toHaveBeenCalled();
});

it('vetoes hiding the current source or all sources when a draft cannot be saved', async () => {
  mockPrepare.mockResolvedValue(false);
  render(view());
  fireEvent.keyDown(screen.getByTestId('database-actions-settings'), { key: 'Enter' });
  fireEvent.click(await screen.findByText('meetings.sources'));
  fireEvent.click(await screen.findByText('meetings.allSources'));
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Roadmap' }));
  await waitFor(() => expect(mockPrepare).toHaveBeenCalledTimes(2));
  expect(mockUpdate).not.toHaveBeenCalled();
});

it('shows available notes without a second loading state while other sources are pending', () => {
  mockSynced = false;
  mockSourceLoading = true;
  const { container } = render(view());

  expect(screen.getByText('Source note')).toBeTruthy();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(container.querySelector('.animate-progress-container')).toBeNull();
});

it('keeps cached rows through a sync failure and recovery, and unmounts on a confirmed downgrade', () => {
  mockFailed = true;
  const { rerender } = render(view());

  expect(screen.getByRole('alert').textContent).toBe('meetings.syncError');
  expect(screen.queryByText('button.retry')).toBeNull();
  expect(screen.getByText('Source note')).toBeTruthy();
  mockWritable = false;
  mockFailed = false;
  rerender(view());
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Source note')).toBeTruthy();
  mockSupported = false;
  rerender(view());
  expect(screen.queryByText('Source note')).toBeNull();
  expect(screen.getByText('meetings.unavailable')).toBeTruthy();
});

it('reports an unavailable source without a retry action or hiding other notes', () => {
  mockSourceFailed = true;
  render(view());
  expect(screen.getByRole('alert').textContent).toBe('meetings.noteError');
  expect(screen.queryByText('button.retry')).toBeNull();
  expect(screen.getByText('Source note')).toBeTruthy();
});

it.each(['local', 'paged'])('shows 128 meetings from four sources exactly once across months in %s mode', (mode) => {
  const sources = ['Product', 'Clients', 'QA', 'Weekly'].map((name) => ({
    databaseId: `db-${name}`, viewId: `tab-${name}`, name,
  }));
  const rows = sources.flatMap(({ databaseId, viewId, name }, hour) =>
    Array.from({ length: 32 }, (_, day) => ({
      databaseId,
      viewId,
      rowId: `${databaseId}-${day}`,
      title: `Review ${day}`,
      attendees: [],
      filedIn: name,
      createdTime: new Date(2026, 11, 16 + day, 9 + hour).getTime(),
      canTrash: false,
    }))
  );
  const snapshot = {
    sources: Object.fromEntries(sources.map(({ databaseId, viewId }) => [databaseId, viewId])),
    settings: { group: 'month', columns: ['title', 'createdTime', 'filedIn'] },
    widths: {},
    filters: {},
  };
  const ordered = [...rows].sort((a, b) => b.createdTime - a.createdTime);
  const more = jest.fn();
  const table = (hasMore: boolean, loading = false) => (
    <MeetingTable
      groups={queryMeetings(
        hasMore ? ordered.slice(0, 100) : rows, snapshot, '', 'en', new Date(2027, 0, 16), 'Today', 'Yesterday'
      )}
      paging={mode === 'paged'
        ? { more: loading ? undefined : more, grouping: false, hasMore, loadingMore: loading }
        : undefined}
      sources={sources}
      snapshot={snapshot}
      update={mockUpdate}
      searching={false}
      peek={mockPeek}
      onMove={mockToView}
      trash={jest.fn()}
    />
  );

  const page = (hasMore: boolean, loading = false) => (
    <div className='appflowy-scroll-container'>{table(hasMore, loading)}</div>
  );
  const { rerender } = render(page(mode === 'paged'));
  const outer = screen.getByTestId('meeting-aggregate-table').closest('.appflowy-scroll-container') as HTMLElement;
  const scrollTo = jest.fn();

  Object.defineProperties(outer, { scrollHeight: { value: 850 }, clientHeight: { value: 600 }, scrollTo: { value: scrollTo } });
  const expected = ordered.map(({ rowId, title, createdTime, filedIn }) => [
    `meeting-row-${rowId}`, title, new Date(createdTime).toISOString(), filedIn,
  ]);
  const visible = (name: string) =>
    within(screen.getByRole('table', { name })).getAllByTestId(/^meeting-row-/).map((row) => [
      row.dataset.testid,
      within(row).getByText(/^Review \d+$/).textContent,
      row.querySelector('time')?.dateTime,
      within(row).getByTestId(/^meeting-filed-in-/).textContent,
    ]);

  expect(screen.getAllByTestId(/^meeting-row-/)).toHaveLength(100);
  expect(visible('Jan 2027')).toEqual(expected.slice(0, 64));
  expect(visible('Dec 2026')).toEqual(expected.slice(64, 100));
  expect(screen.queryByText('grid.row.loadMore')).toBeNull();
  expect(screen.queryByText('dashboard.picker.showMore')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
  const scroller = screen.getByRole('region', { name: 'meetings.recent' });

  Object.defineProperties(scroller, { scrollHeight: { value: 4000 }, clientHeight: { value: 600 } });
  fireEvent.scroll(scroller, { target: { scrollTop: 1000 } });
  expect(more).not.toHaveBeenCalled();
  expect(screen.getAllByTestId(/^meeting-row-/)).toHaveLength(100);
  fireEvent.scroll(scroller, { target: { scrollTop: 3350 } });
  if (mode === 'paged') {
    expect(more).toHaveBeenCalledTimes(1);
    const viewport = { ...outer.getBoundingClientRect(), bottom: 600 };

    jest.spyOn(outer, 'getBoundingClientRect').mockReturnValue(viewport);
    const bounds = jest.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ ...viewport, bottom: 684 });

    rerender(page(true, true));
    expect(scroller.getAttribute('aria-busy')).toBe('true');
    const progress = within(scroller).getByRole('progressbar', { name: 'meetings.recent' });
    const footer = progress.closest<HTMLElement>('.sticky');

    expect(footer?.style.bottom).toBe('84px');
    bounds.mockReturnValue(viewport);
    fireEvent.scroll(outer);
    expect(footer?.style.bottom).toBe('0px');
    fireEvent.scroll(scroller, { target: { scrollTop: 3400 } });
    expect(scrollTo).not.toHaveBeenCalled();
    expect(outer.scrollTop).toBe(0);
    rerender(page(false));
    fireEvent.scroll(scroller, { target: { scrollTop: 3400 } });
    expect(more).toHaveBeenCalledTimes(1);
  }

  expect(scroller.getAttribute('aria-busy')).toBe('false');
  expect(screen.queryByRole('progressbar')).toBeNull();
  fireEvent.scroll(scroller, { target: { scrollTop: 3200 } });
  fireEvent.scroll(scroller, { target: { scrollTop: 3400 } });
  expect(scrollTo).toHaveBeenCalledTimes(1);
  expect(scrollTo).toHaveBeenCalledWith({ top: 850, behavior: 'smooth' });
  expect(screen.getAllByTestId(/^meeting-row-/)).toHaveLength(128);
  expect([...visible('Jan 2027'), ...visible('Dec 2026')]).toEqual(expected);
  expect(screen.queryByText('dashboard.picker.showMore')).toBeNull();
});

it('fills a short viewport and rechecks after collapse without spinning or auto-retrying blocked loads', () => {
  const more = jest.fn();
  const row = {
    rowId: '1', databaseId: 'db', viewId: 'tab', title: 'Note',
    attendees: [], filedIn: 'Roadmap', createdTime: 1, canTrash: false,
  };
  const table = (canLoadMore: boolean, grouping = false) => (
    <MeetingTable
      paging={{ more: canLoadMore ? more : undefined, grouping, hasMore: true, loadingMore: false }}
      groups={[{ id: 'new', label: 'New', rank: 1, rows: [row] }]}
      sources={[]}
      snapshot={{ sources: {}, settings: { columns: ['title'] }, widths: {}, filters: {} }}
      update={mockUpdate}
      searching={false}
      peek={mockPeek}
      onMove={mockToView}
      trash={jest.fn()}
    />
  );
  const { rerender } = render(table(false));
  const scroller = screen.getByTestId('meeting-aggregate-table');

  Object.defineProperties(scroller, { scrollHeight: { value: 90 }, clientHeight: { value: 90 } });
  fireEvent.scroll(scroller);
  expect(more).not.toHaveBeenCalled();
  expect(screen.queryByRole('progressbar')).toBeNull();
  // A new response arrived, but its second row is still being grouped off-thread.
  rerender(table(true, true));
  fireEvent.scroll(scroller);
  expect(more).not.toHaveBeenCalled();
  rerender(table(true));
  expect(more).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByLabelText('New 1'));
  expect(more).toHaveBeenCalledTimes(2);
  rerender(table(false));
  fireEvent.scroll(scroller);
  expect(more).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('progressbar')).toBeNull();
});

it('can expand the last group after a live insert fills the first page', () => {
  const rows = Array.from({ length: 101 }, (_, index) => ({
    rowId: String(index), databaseId: 'db', viewId: 'tab', title: `Note ${index}`,
    attendees: [], filedIn: 'Roadmap', createdTime: 1, canTrash: false,
  }));
  const table = (count: number) => (
    <MeetingTable
      groups={[
        { id: 'new', label: 'New', rank: 1, rows: rows.slice(0, count) },
        { id: 'old', label: 'Older', rank: 0, rows: rows.slice(100) },
      ]}
      sources={[]}
      snapshot={{ sources: {}, settings: { columns: ['title'] }, widths: {}, filters: {} }}
      update={mockUpdate}
      searching={false}
      peek={mockPeek}
      onMove={mockToView}
      trash={jest.fn()}
    />
  );
  const { rerender } = render(table(99));

  fireEvent.click(screen.getByLabelText('Older 1'));
  expect(screen.queryByText('Note 100')).toBeNull();
  rerender(table(100));
  fireEvent.click(screen.getByLabelText('Older 1'));
  expect(screen.getByText('Note 100')).toBeTruthy();
});

it('keeps search temporary, leaves source observers mounted and persists a sparse keyboard resize', async () => {
  render(view());
  fireEvent.keyDown(screen.getByTestId('meetings-resize-title'), { key: 'ArrowRight' });
  expect(mockUpdate).toHaveBeenCalledWith({ widths: { title: 328 } });
  fireEvent.click(screen.getByTestId('database-actions-search'));
  fireEvent.change(screen.getByTestId('database-actions-search-input'), { target: { value: 'different' } });
  await waitFor(() => expect(screen.queryByText('Source note')).toBeNull());
  expect(screen.getByText('Original source')).toBeTruthy();
  fireEvent.keyDown(screen.getByTestId('database-actions-search-input'), { key: 'Escape' });
  expect(await screen.findByText('Source note')).toBeTruthy();
  expect(mockUpdate).toHaveBeenCalledTimes(1);
});

it('previews a resize without rendering rows, cancels cleanly and commits only the final width', () => {
  jest.useFakeTimers();
  const rows = jest.spyOn(gridFrames, 'GridRowFrame');

  try {
    render(view());
    const handle = screen.getByTestId('meetings-resize-title');
    const table = screen.getByTestId('meeting-aggregate-table');
    const preview = () => table.style.getPropertyValue('--meeting-resize-title');
    const pointer = (type: string, clientX: number) =>
      fireEvent(handle, new MouseEvent(type, { bubbles: true, button: 0, clientX }));

    handle.setPointerCapture = jest.fn();
    handle.hasPointerCapture = () => false;
    expect(rows).toHaveBeenCalled();
    pointer('pointerdown', 10);
    rows.mockClear();
    pointer('pointermove', 20);
    pointer('pointermove', 35);
    act(() => { jest.advanceTimersByTime(32); });
    expect(preview()).toBe('345px');
    expect(rows).not.toHaveBeenCalled();
    pointer('pointermove', 40);
    fireEvent.keyDown(window, { key: 'Escape' });
    act(() => { jest.advanceTimersByTime(32); });
    expect(preview()).toBe('');
    expect(mockUpdate).not.toHaveBeenCalled();
    pointer('pointerdown', 10);
    pointer('pointermove', 90);
    pointer('pointerup', 90);
    act(() => { jest.advanceTimersByTime(32); });
    expect(preview()).toBe('');
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith({ widths: { title: 400 } });
  } finally {
    rows.mockRestore();
    jest.useRealTimers();
  }
});

it('shows a transcript-only match in the source Grid once the selected links are synced', async () => {
  const original = localStorage.getItem('token');

  localStorage.setItem('token', JSON.stringify({
    user: { id: 'member' }, access_token: 'access', refresh_token: 'refresh', expires_at: 4102444800,
  }));
  let finish!: (matches: MeetingMatches) => void;

  jest.mocked(searchMeetingRows).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  mockSynced = false;
  const { rerender, unmount } = render(view());

  try {
    fireEvent.click(screen.getByTestId('database-actions-search'));
    fireEvent.change(screen.getByTestId('database-actions-search-input'), { target: { value: 'transcript' } });
    await waitFor(() => expect(screen.queryByText('Source note')).toBeNull());
    expect(searchMeetingRows).not.toHaveBeenCalled();
    mockSynced = true;
    rerender(view());
    await waitFor(() => expect(searchMeetingRows).toHaveBeenCalledWith(
      'workspace', 'transcript', expect.objectContaining({ userId: 'member' }), expect.anything(), expect.any(String)
    ));
    expect(screen.queryByText('meetings.noResults')).toBeNull();
    await act(async () => finish(new Map([['db', new Set(['row', 'hidden'])]])));
    expect(await screen.findByText('Source note')).toBeTruthy();
    expect(screen.queryByTestId('meeting-row-hidden')).toBeNull();
    expect(mockUpdate).not.toHaveBeenCalled();
  } finally {
    unmount();
    if (original === null) localStorage.removeItem('token');
    else localStorage.setItem('token', original);
  }
});

it('only starts setup for a confirmed empty aggregate and never opens a page or creates a row', () => {
  mockEmpty = true;
  mockSynced = false;
  const { rerender } = render(view());

  expect(initializePrivateMeetingDatabase).not.toHaveBeenCalled();
  expect(screen.queryByText('meetings.emptyNotes')).toBeNull();
  expect(screen.getByTestId('meetings-new').hasAttribute('disabled')).toBe(true);
  mockSynced = true;
  rerender(view());
  rerender(view());
  expect(initializePrivateMeetingDatabase).toHaveBeenCalledTimes(1);
  expect(initializePrivateMeetingDatabase).toHaveBeenCalledWith('workspace', expect.any(AbortSignal));
  expect(screen.queryByText('meetings.emptyNotes')).toBeNull();
  mockEmpty = false;
  rerender(view());
  expect(screen.getByText('Source note')).toBeTruthy();
  expect(mockCreate).not.toHaveBeenCalled();
  expect(mockToView).not.toHaveBeenCalled();
});

it('recovers first-open setup on reconnect, without a button or a second pending request', async () => {
  mockEmpty = true;
  const setup = jest.mocked(initializePrivateMeetingDatabase);

  setup.mockRejectedValueOnce({ httpStatus: 408 });
  render(view());
  expect((await screen.findByRole('alert')).textContent).toBe('meetings.setupError');
  expect(screen.queryByText('button.retry')).toBeNull();
  await act(async () => {
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new Event('focus'));
  });
  expect(setup).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(mockCreate).not.toHaveBeenCalled();
  expect(mockToView).not.toHaveBeenCalled();
});

it('stops setup recovery when the source arrives or access is denied', async () => {
  mockEmpty = true;
  const setup = jest.mocked(initializePrivateMeetingDatabase);

  setup.mockRejectedValueOnce({ httpStatus: 503 }).mockRejectedValueOnce({ httpStatus: 403 });
  const { rerender } = render(view());

  await screen.findByRole('alert');
  mockEmpty = false;
  rerender(view());
  fireEvent.focus(window);
  expect(setup).toHaveBeenCalledTimes(1);
  mockEmpty = true;
  await act(async () => { rerender(view()); });
  fireEvent.focus(window);
  expect(setup).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('alert').textContent).toBe('meetings.setupError');
});

it('avoids provisioning on failure, filtered results, excluded sources, offline or unsupported servers', () => {
  mockEmpty = true;
  mockFailed = true;
  const { rerender } = render(view());

  mockWritable = false;
  mockFailed = false;
  mockFilters = { title: 'filtered' };
  rerender(view());
  expect(screen.getByText('meetings.noResults')).toBeTruthy();
  mockFilters = {};
  mockSettings = { selected: [] };
  rerender(view());
  mockSettings = {};
  const online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

  try {
    rerender(view());
  } finally {
    online.mockRestore();
  }

  mockSupported = false;
  rerender(view());
  expect(initializePrivateMeetingDatabase).not.toHaveBeenCalled();
});

it.each([true, false])('isolates minute updates from row renders with timestamps visible=%s', async (timestamps) => {
  jest.useFakeTimers();
  const frames = jest.spyOn(gridFrames, 'GridRowFrame');

  try {
    const rows = Array.from({ length: 3 }, (_, index) => ({
      rowId: String(index), databaseId: 'db', viewId: 'tab', title: `Note ${index}`,
      attendees: [], filedIn: 'Roadmap', createdTime: Date.now(), canTrash: false,
    }));
    const snapshot = {
      sources: { db: 'tab' }, settings: { columns: timestamps ? ['title', 'createdTime'] : ['title'] }, widths: {}, filters: {},
    };
    const table = (records: typeof rows, peek: (row: MeetingRecord, order: RowPeekOrder) => Promise<void> = mockPeek) => (
      <MeetingTable
        groups={[{ id: 'all', label: '', rank: 1, rows: records }]}
        sources={[]}
        snapshot={snapshot}
        update={mockUpdate}
        searching={false}
        peek={peek}
        onMove={mockToView}
        trash={jest.fn()}
      />
    );
    const { rerender } = render(table(rows));

    expect(screen.queryAllByText('time.justNow')).toHaveLength(timestamps ? 3 : 0);
    frames.mockClear();
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(screen.queryAllByText('1 minute ago')).toHaveLength(timestamps ? 3 : 0);
    expect(frames).not.toHaveBeenCalled();
    const peek = jest.fn(async () => undefined);

    // An appended page and worker queries return fresh copies of the old rows.
    const copies = rows.map((row) => ({ ...row, attendees: [...row.attendees] }));

    rerender(table([copies[0], { ...copies[1], title: 'Edited' }, copies[2]], peek));
    expect(screen.getByText('Edited')).toBeTruthy();
    expect(frames.mock.calls.filter(([props]) => 'data-meeting-row-id' in props)).toHaveLength(1);
    await act(async () => { fireEvent.click(screen.getByText('Note 0')); });
    expect(peek).toHaveBeenCalledWith(rows[0], expect.anything());
    expect(mockPeek).not.toHaveBeenCalled();
  } finally {
    frames.mockRestore();
    jest.useRealTimers();
  }
});
