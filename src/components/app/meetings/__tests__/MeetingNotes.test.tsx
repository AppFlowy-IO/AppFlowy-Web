import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import {
  initializePrivateMeetingDatabase,
  openPrivateMeetingDatabase,
} from '@/application/integrations/meeting-settings';
import { type MeetingMatches, searchMeetingRows } from '@/application/services/domains/search';
import * as gridFrames from '@/components/database/components/grid/GridFrames';
import { RowPeekProjectionContext } from '@/components/database/row-peek/RowPeekProjection';

import { queryMeetings } from '../meeting-query';
import type { MeetingRecord } from '../meeting-source-rows';
import { MeetingNotes } from '../MeetingNotes';
import { MeetingTable } from '../MeetingTable';

const mockPeek = jest.fn(async () => undefined);
const mockUpdate = jest.fn();
const mockCreate = jest.fn();
const mockToView = jest.fn();
const mockPrepare = jest.fn();
let mockFailed = false;
let mockSupported = true;
let mockSynced = true;
let mockSourceLoading = false;
let mockSourceFailed = false;
let mockEmpty = false;
let mockFilters = {};
let mockSettings = {};
let mockRows: MeetingRecord[];
let mockHost: React.ReactNode;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/hooks/useServerInfo', () => ({
  useServerInfoState: () => ({ status: 'available', info: { supports_meeting_grid: mockSupported } }),
}));
jest.mock('@/components/app/hooks/useMeetingDatabaseCreation', () => ({
  useMeetingDatabaseCreation: () => ({ enabled: true }),
}));
jest.mock('@/components/app/app.hooks', () => ({ useAppOperations: () => ({ toView: mockToView }) }));
jest.mock('@/components/database/row-peek/RowPeekLayout', () => ({
  ...jest.requireActual('@/components/database/row-peek/RowPeekLayout'),
  useRowPeekLayout: () => ({ owner: Symbol('row'), prepareNavigation: mockPrepare }),
}));
jest.mock('@/components/app/settings/MeetingDatabaseDialog', () => ({ MeetingDatabaseDialog: () => null }));
jest.mock('@/application/services/domains/search', () => ({ searchMeetingRows: jest.fn() }));
jest.mock('@/components/app/settings/MeetingDestinationPicker', () => ({
  MeetingDestinationOptions: ({ onChange }: { onChange: (value: { kind: string; id: string }) => void }) => (
    <button onClick={() => onChange({ kind: 'database', id: 'tab' })}>Open source</button>
  ),
}));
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
    rows: mockEmpty ? [] : mockRows,
    sources: mockEmpty ? [] : [{ databaseId: 'db', viewId: 'tab', name: 'Roadmap' }],
    searchScope: mockEmpty ? '' : 'db/tab',
    loading: mockSourceLoading,
    failed: mockSourceFailed,
    peek: mockPeek,
    sourceHosts: mockHost ?? <div>Original source</div>,
  }),
}));
jest.mock('@/i18n/useAppLocale', () => ({ useAppLocale: () => 'en' }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));

const view = () => <MeetingNotes workspaceId='workspace' busy={false} onCreate={mockCreate} />;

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
  mockFailed = false;
  mockSupported = true;
  mockSynced = true;
  mockSourceLoading = false;
  mockSourceFailed = false;
  mockEmpty = false;
  mockFilters = {};
  mockSettings = {};
  mockRows = [
    {
      rowId: 'row', databaseId: 'db', viewId: 'tab', title: 'Source note',
      attendees: [], filedIn: 'Roadmap', createdTime: 1, canTrash: false,
    },
  ];
  mockHost = undefined;
  jest.mocked(initializePrivateMeetingDatabase).mockResolvedValue({
    database_id: 'db',
    view_id: 'tab',
    container_id: 'parent',
    space_id: 'space',
  });
});

it('skips provisioning when a source exists, dispatches New without forcing a private Grid and peeks through the source', () => {
  render(view());
  expect(screen.getByText('Source note')).toBeTruthy();
  expect(openPrivateMeetingDatabase).not.toHaveBeenCalled();
  expect(initializePrivateMeetingDatabase).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('meetings-new'));
  expect(mockCreate).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByTestId('row-expand-button'));
  expect(mockPeek).toHaveBeenCalledWith(expect.objectContaining({ rowId: 'row', viewId: 'tab' }));
  expect(screen.queryByTestId('meeting-row-more-row')).toBeNull();
  expect(mockToView).not.toHaveBeenCalled();
});

it('peeks in displayed meeting order across databases, skipping folded groups and unrelated rows', async () => {
  const note = (rowId: string, db: string, month: number, day: number) => ({
    rowId, databaseId: db, viewId: db + '-tab', title: rowId, createdTime: new Date(2026, month, day).getTime(),
    attendees: [], filedIn: db, canTrash: false,
  });
  const first = note('Launch', 'team', 10, 15);
  const hidden = note('Planning', 'team', 9, 12);
  const last = note('Sync', 'sales', 8, 22);

  mockRows = [last, hidden, first];
  mockSettings = { group: 'month' };
  mockHost = (
    <RowPeekProjectionContext.Consumer>
      {(order) => {
        const start = order?.(first.viewId, first.rowId);
        const end = order?.(last.viewId, last.rowId);

        return (
          <>
            {start?.property}
            {start?.next && <button onClick={start.next}>Next note</button>}
            {end?.previous && <button onClick={end.previous}>Previous note</button>}
            {start?.previous || end?.next || order?.('other-tab', first.rowId) ? 'Wrong order' : null}
          </>
        );
      }}
    </RowPeekProjectionContext.Consumer>
  );
  const { rerender } = render(view());

  fireEvent.click(screen.getByRole('button', { name: /Oct 2026/ }));
  expect(screen.queryByText(hidden.title)).toBeNull();
  fireEvent.click(screen.getByText(first.title));
  fireEvent.click(screen.getByText('Next note'));
  fireEvent.click(screen.getByText('Previous note'));
  expect(screen.queryByText('Wrong order')).toBeNull();
  expect(mockPeek.mock.calls).toEqual([[first], [last], [first]]);

  const source = screen.getByTestId('meeting-peek-source');

  expect(source.textContent).toBe('team');
  mockPrepare.mockResolvedValueOnce(false);
  await act(async () => { fireEvent.click(source); });
  expect(mockToView).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(source); });
  expect(mockToView).toHaveBeenCalledWith(first.viewId);

  mockRows = [hidden, first];
  rerender(view());
  expect(screen.queryByText('Next note')).toBeNull();
  expect(screen.queryByText('Previous note')).toBeNull();
});

it('keeps the current note open if a database navigation cannot save its draft', async () => {
  mockPrepare.mockResolvedValueOnce(false);
  render(view());
  const open = async () => {
    fireEvent.click(screen.getByTestId('meeting-filed-in-row'));
    const button = await screen.findByText('Open source');

    await act(async () => { fireEvent.click(button); });
  };

  await open();
  expect(mockPrepare).toHaveBeenCalledTimes(1);
  expect(mockToView).not.toHaveBeenCalled();
  await open();
  expect(mockToView).toHaveBeenCalledWith('tab');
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

it('shows all 128 meetings from four sources exactly once when Show more cuts across months', () => {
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
  const groups = queryMeetings(rows, snapshot, '', 'en', new Date(2027, 0, 16), 'Today', 'Yesterday');

  render(
    <MeetingTable
      groups={groups}
      sources={sources}
      snapshot={snapshot}
      update={mockUpdate}
      searching={false}
      peek={mockPeek}
      openDatabase={mockToView}
      trash={jest.fn()}
    />
  );

  const ordered = [...rows].sort((a, b) => b.createdTime - a.createdTime);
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
  fireEvent.click(screen.getAllByTestId('row-expand-button')[99]);
  expect(mockPeek).toHaveBeenCalledWith(ordered[99], ordered.slice(0, 100));
  fireEvent.click(screen.getByText('dashboard.picker.showMore'));
  expect(screen.getAllByTestId(/^meeting-row-/)).toHaveLength(128);
  expect([...visible('Jan 2027'), ...visible('Dec 2026')]).toEqual(expected);
  fireEvent.click(screen.getAllByTestId('row-expand-button')[100]);
  expect(mockPeek).toHaveBeenCalledWith(ordered[100], ordered);
  expect(screen.queryByText('dashboard.picker.showMore')).toBeNull();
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
      openDatabase={mockToView}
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

it('updates relative meeting times without rendering the grid again', () => {
  jest.useFakeTimers();
  const frames = jest.spyOn(gridFrames, 'GridRowFrame');

  try {
    const createdTime = Date.now();
    const row = {
      rowId: 'note', databaseId: 'db', viewId: 'tab', title: 'Review',
      attendees: [], filedIn: 'Roadmap', createdTime, canTrash: false,
    };

    render(
      <MeetingTable
        groups={[{ id: 'all', label: '', rank: 0, rows: [row] }]}
        sources={[]}
        snapshot={{ sources: {}, settings: { columns: ['title', 'createdTime'] }, widths: {}, filters: {} }}
        update={mockUpdate}
        searching={false}
        peek={mockPeek}
        openDatabase={mockToView}
        trash={jest.fn()}
      />
    );

    const stamp = screen.getByText('time.justNow');

    expect(frames).toHaveBeenCalled();
    frames.mockClear();
    act(() => { jest.advanceTimersByTime(60_000); });
    expect(stamp.textContent).toBe('1 minute ago');
    expect(frames).not.toHaveBeenCalled();
  } finally {
    frames.mockRestore();
    jest.useRealTimers();
  }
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
