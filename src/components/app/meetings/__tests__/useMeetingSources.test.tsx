import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createContext } from 'react';
import { v4 as uuid } from 'uuid';
import * as Y from 'yjs';

import { prefetchDatabaseBlobDiff } from '@/application/database-blob';
import { FieldType } from '@/application/database-yjs/database.type';
import { storageViewId } from '@/application/database-yjs/row-placements-doc';
import { listMeetingNoteRows } from '@/application/integrations/meeting-rows';
import { ensureRowDocumentView, rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { AccessService } from '@/application/services/domains';
import { getCachedRowDoc } from '@/application/services/js-services/cache';
import { saveGoTrueAuth } from '@/application/session/token';
import { Types, ViewLayout } from '@/application/types';
import { RowPeekLayout } from '@/components/database/row-peek/RowPeekLayout';
import { database_blob } from '@/proto/database_blob';

import { MeetingPeekOrder } from '../meeting-peek-order';
import { useMeetingSources } from '../useMeetingSources';

jest.unmock('lodash-es/isEqual');
jest.mock('@/application/integrations/meeting-rows', () => ({ listMeetingNoteRows: jest.fn() }));

const mockLoad = jest.fn();
const mockMeta = jest.fn();
const mockRecording = jest.fn();
const mockBind = jest.fn((doc) => ({ doc }));
const mockCleanup = jest.fn();
const mockCreateRow = jest.fn();
const mockOpenEditor = jest.fn();
const mockDelete = jest.fn();
const mockToView = jest.fn();
const mockRight = jest.fn();
const mockOutline = jest.fn();
const mockCatalog = jest.fn();

jest.mock('@/components/database/dashboard/hooks/useWorkspaceDatabases', () => ({
  useWorkspaceDatabases: (workspaceId: string, enabled: boolean) => mockCatalog(workspaceId, enabled),
}));
const mockTrash = jest.fn();
const mockPermissionRevision = createContext(0);
let mockPeekOwner: symbol | null = null;
let mockPrepare: jest.Mock | undefined;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/database', () => ({ Database: jest.requireActual('@/components/database/Database').default }));
jest.mock('@/components/editor/components/blocks/ai-meeting/MeetingRecorderContext', () => ({
  MeetingRecorderContext: jest
    .requireActual('react')
    .createContext({ getSnapshot: () => ({ active: mockRecording() }) }),
}));
jest.mock('@/application/database-blob', () => ({
  getDatabaseRowDocFromSeed: jest.fn(),
  peekDatabaseRowDocSeed: jest.fn(),
  prefetchDatabaseBlobDiff: jest.fn(),
  releaseDatabaseRowDocSeedCache: jest.fn(),
  retainDatabaseRowDocSeedCache: jest.fn(),
}));
jest.mock('@/application/services/js-services/cache', () => ({ getCachedRowDoc: jest.fn(), openRowDoc: jest.fn() }));
jest.mock('@/components/app/app.hooks', () => ({
  useAppOperations: () => ({
    toView: mockToView,
    bindViewSync: mockBind,
    loadView: mockLoad,
    loadViewMeta: mockMeta,
    createRow: mockCreateRow,
    deletePage: mockDelete,
  }),
  useAppOutline: () => mockOutline(),
  useAppTrash: () => ({ trashList: mockTrash() }),
  useEventEmitterOptional: () => undefined,
  useLoadDatabaseRelations: () => undefined,
  useLoadViews: () => undefined,
  useScheduleDeferredCleanup: () => mockCleanup,
}));
jest.mock('@/components/app/view-actions/useViewActionPermissions', () => ({
  useViewActionPermissions: (_: unknown, __: unknown, view: string) => {
    jest.requireActual('react').useContext(mockPermissionRevision);
    return mockRight(view);
  },
}));
jest.mock('@/application/services/domains', () => ({ AccessService: { getObjectPermission: jest.fn() } }));
jest.mock('@/application/row-document/lifecycle', () => ({
  ...jest.requireActual('@/application/row-document/lifecycle'),
  ensureRowDocumentView: jest.fn(),
  syncRowDocumentViewName: jest.fn(),
}));
const mockUsers = [{ uid: '345', person_id: 'person', name: 'Alice' }];

jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => ({
  ...jest.requireActual('@/components/database/components/cell/person/useMentionableUsers'),
  useMentionableUsersWithAutoFetch: () => ({ users: mockUsers }),
}));
jest.mock('@/components/database/DatabaseViews', () => () => <div>Unexpected Grid</div>);
jest.mock('@/components/database/row-peek/RowPeekLayout', () => ({
  ...jest.requireActual('@/components/database/row-peek/RowPeekLayout'),
  useRowPeekLayout: () => jest.requireActual('@/components/database/row-peek/RowPeekLayout').useRowPeekLayout() ??
    { owner: mockPeekOwner },
}));
jest.mock('@/components/database/DatabaseRow', () => ({ DatabaseRow: () => <div>Unexpected page</div> }));
jest.mock('@/components/database/DatabaseRowModal', () => {
  const { useDatabaseContext } = jest.requireActual('@/application/database-yjs/context');
  const { ViewPermissionPendingContext } = jest.requireActual('@/components/app/contexts/AppNavigationContext');
  const { useContext, useLayoutEffect } = jest.requireActual('react');
  const { RowPeekHostContext } = jest.requireActual('@/components/database/row-peek/RowPeekGuards');
  const { RowPeekOrderContext } = jest.requireActual('@/components/database/row-peek/RowPeekOrder');

  return function TestRowModal({ rowId, initialMode, onOpenChange }: {
    rowId: string; initialMode: string; onOpenChange: (open: boolean) => void;
  }) {
    const { readOnly, canComment } = useDatabaseContext();
    const pending = useContext(ViewPermissionPendingContext);
    const { retain, suspended } = useContext(RowPeekHostContext);
    const next = useContext(RowPeekOrderContext)?.actions(rowId)?.next;

    useLayoutEffect(() => { mockOpenEditor(rowId); }, [rowId]);
    useLayoutEffect(() => mockPrepare ? undefined : retain(), [retain]);
    if (mockPrepare) {
      const { RowPeekSurface } = jest.requireActual('@/components/database/row-peek/RowPeekSurface');
      const close = () => onOpenChange(false);

      return (
        <RowPeekSurface open mode='side' prepare={mockPrepare} onClose={close} closeImmediately={close}>
          <input aria-label={rowId} />
          {next && <button onClick={next}>Next meeting</button>}
        </RowPeekSurface>
      );
    }

    return (
      <div hidden={suspended} data-read-only={readOnly} data-can-comment={canComment} data-pending={pending}>
        {initialMode}:{rowId}
        {readOnly ? <h1>Title</h1> : <input aria-label='Draft' />}
        {next && <button onClick={next}>Next meeting</button>}
        <button onClick={() => onOpenChange(false)}>Close editor</button>
      </div>
    );
  };
});

const map = (values: Record<string, unknown>) => new Y.Map(Object.entries(values));
const views = new Map<string, Y.Doc>();
const docs = new Map<string, Y.Doc>();
const rights = { hasLoadedViewActionPermissions: true, canRead: true, canWrite: true, canComment: true, canShare: false };
let result: ReturnType<typeof useMeetingSources>;

function fixture(name: string) {
  const databaseId = uuid();
  const viewId = uuid();
  const doc = new Y.Doc({ guid: databaseId });
  const first = meetingRow(databaseId, name);
  const orders = Y.Array.from([{ id: first.rowId, height: 40 }]);
  const fields = map({
    title: map({ is_primary: true, ty: FieldType.RichText }),
    people: map({ name: 'Renamed', ty: FieldType.Person }),
    guests: map({ name: 'External attendees', ty: FieldType.RichText }),
  });
  const tab = map({
    id: viewId,
    database_id: databaseId,
    layout: 0,
    name,
    open_pages_in: 'full_page',
    row_orders: orders,
    filters: Y.Array.from([map({ field_id: 'title', content: 'non-matching' })]),
    sorts: new Y.Array(),
  });
  const database = map({
    id: databaseId,
    views: map({ [viewId]: tab }),
    fields,
    metas: map({ 'meeting_field:Attendees': 'people' }),
  });

  doc.getMap('data').set('database', database);
  views.set(viewId, doc);
  return { databaseId, viewId, doc, ...first, orders, tab, database, links: { [databaseId]: viewId } };
}

function meetingRow(databaseId: string, name: string) {
  const rowId = uuid();
  const row = new Y.Doc({ guid: databaseId + '_rows_' + rowId });
  const title = map({ field_type: FieldType.RichText, data: name + ' meeting' });
  const data = map({
    id: rowId,
    database_id: databaseId,
    created_at: 1000,
    last_modified: 1500,
    created_by: 345,
    last_edited_by: '345',
    cells: map({
      title,
      people: map({ field_type: FieldType.Person, data: '["person"]' }),
      guests: map({ field_type: FieldType.RichText, data: 'Joel, Danny' }),
    }),
  });

  row.getMap('data').set('data', data);
  docs.set(row.guid, row);
  return { rowId, row, data, title };
}

function Host({
  links,
  selected,
  workspace = 'workspace',
  paged,
}: {
  links: Record<string, string>;
  selected?: string[];
  workspace?: string;
  paged?: boolean;
}) {
  result = useMeetingSources(workspace, links, selected, paged ? 'paged' : 'local');
  return <>{result.sourceHosts}</>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPeekOwner = null;
  mockPrepare = undefined;
  mockOutline.mockReturnValue([]);
  mockCatalog.mockReturnValue({ databases: [] });
  mockTrash.mockReturnValue([]);
  mockLoad.mockImplementation(async (id) => views.get(id));
  mockRecording.mockReturnValue(undefined);
  mockMeta.mockImplementation(async (id) => ({ view_id: id, name: '', extra: { database_id: views.get(id)?.guid } }));
  mockRight.mockReturnValue(rights);
  mockCreateRow.mockImplementation(async (id) => docs.get(id));
  jest.mocked(getCachedRowDoc).mockImplementation((id) => docs.get(id));
  jest.mocked(prefetchDatabaseBlobDiff).mockImplementation(async (_workspace, _id, options) => {
    options?.onSeedsReady?.();
    return database_blob.DatabaseBlobDiffResponse.create();
  });
  jest.mocked(ensureRowDocumentView).mockResolvedValue(true);
  (AccessService.getObjectPermission as jest.Mock).mockImplementation(async (_: string, id: string) => ({
    object_id: id,
    collab_type: Types.Database,
    governing_view_id: 'view',
    access_level: 50,
    can_read: true,
    can_write: true,
    can_share: true,
    can_comment: true,
  }));
});
afterEach(() => {
  views.forEach((doc) => doc.destroy());
  docs.forEach((doc) => doc.destroy());
  views.clear();
  docs.clear();
  localStorage.removeItem('token');
});

function meetingPage(first: ReturnType<typeof fixture>, second: ReturnType<typeof fixture>) {
  saveGoTrueAuth(JSON.stringify({ access_token: 'test', refresh_token: 'test', expires_at: 2000000000, user: { id: 'user' } }));

  return {
    items: [first, second].map(({ databaseId, viewId, rowId }) => ({
      database_id: databaseId, view_id: viewId, row_id: rowId, view_name: 'Page', title: 'From page',
      created_at: 1000, last_modified: 1500, created_by: '345', last_edited_by: '345', can_write: true,
      attendee_ids: [], external_attendees: [],
    })),
    has_more: false,
    next_cursor: null,
  };
}

function pagedMeetings(first = fixture('First'), second = fixture('Second')) {
  const page = meetingPage(first, second);

  jest.mocked(listMeetingNoteRows).mockResolvedValue(page);
  render(<RowPeekLayout><Host links={{ ...first.links, ...second.links }} paged /></RowPeekLayout>);
  return { first, second, page };
}

it.each(['loaded', 'later', 'loading'])('can visit the next search result after clearing search (%s)', async (state) => {
  const first = fixture('First');
  const second = fixture('Second');
  const links = { ...first.links, ...second.links };
  const page = meetingPage(first, second);

  let release!: () => void;
  const response = new Promise<void>((resolve) => { release = resolve; });

  jest.mocked(listMeetingNoteRows).mockImplementation(async () => {
    if (state === 'loading') await response;
    return state === 'later' ? { items: page.items.slice(0, 1), has_more: true, next_cursor: 'later' } : page;
  });
  const view = render(<Host links={links} />);

  await waitFor(() => expect(result.rows).toHaveLength(2));
  const { peek, rows } = result;
  const failed = jest.fn();
  const order = new MeetingPeekOrder([{ id: 'all', label: '', rank: 1, rows }], () => false, Infinity, (row) => {
    void peek(row, order).catch(failed);
  });

  await act(() => peek(rows[0], order));
  expect(await screen.findByText('side:' + first.rowId)).toBeTruthy();
  view.rerender(<Host links={links} paged />);
  expect(result.paging).toBeDefined();
  if (state === 'loading') expect(result.rows).toHaveLength(0);
  else await waitFor(() => expect(result.rows).toHaveLength(state === 'later' ? 1 : 2));
  fireEvent.click(screen.getByText('Next meeting'));
  await act(async () => { release(); });
  await waitFor(() => expect(mockOpenEditor).toHaveBeenCalledWith(second.rowId));
  expect(failed).not.toHaveBeenCalled();
  expect(listMeetingNoteRows).toHaveBeenCalledTimes(1);
});

it('keeps the current navigation order when opening a filtered row fails', async () => {
  const first = fixture('First');
  const second = fixture('Second');

  render(<Host links={{ ...first.links, ...second.links }} />);
  await waitFor(() => expect(result.rows).toHaveLength(2));
  const { rows, peek } = result;
  const visit = jest.fn();
  const order = new MeetingPeekOrder([{ id: 'all', label: '', rank: 1, rows }], () => false, Infinity, visit);

  await act(() => peek(rows[0], order));
  expect(await screen.findByText('side:' + first.rowId)).toBeTruthy();
  const removed = { ...rows[1], rowId: uuid() };
  const filtered = new MeetingPeekOrder(
    [{ id: 'filtered', label: '', rank: 1, rows: [removed] }], () => false, Infinity, jest.fn()
  );

  await act(async () => { await expect(peek(removed, filtered)).rejects.toThrow(); });
  fireEvent.click(screen.getByText('Next meeting'));
  expect(visit).toHaveBeenCalledWith(rows[1]);
});

it('defers the local move refresh for an editor opened while the move was in flight', async () => {
  const from = fixture('Sales');
  const to = fixture('Team');

  render(<Host links={{ ...from.links, ...to.links }} />);
  await waitFor(() => expect(result.rows).toHaveLength(2));
  const { refreshMove } = result;

  await act(() => result.peek(result.rows.find((row) => row.rowId === to.rowId)!));
  const draft = screen.getByRole('textbox');

  fireEvent.change(draft, { target: { value: 'Unsaved text' } });
  act(() => refreshMove(from.databaseId, to.databaseId));
  await waitFor(() => expect(mockCleanup).toHaveBeenCalledWith(from.databaseId));
  expect(mockCleanup).not.toHaveBeenCalledWith(to.databaseId);
  expect(screen.getByDisplayValue('Unsaved text')).toBe(draft);

  fireEvent.click(screen.getByText('Close editor'));
  await waitFor(() => expect(mockCleanup).toHaveBeenCalledWith(to.databaseId));
  await waitFor(() => expect(result.rows).toHaveLength(2));
  expect(mockLoad.mock.calls.filter(([id]) => id === to.viewId)).toHaveLength(2);
});

it('refreshes the moved identity in place without opening either database or losing its sibling', async () => {
  const { first, second, page } = pagedMeetings();

  await waitFor(() => expect(result.rows).toHaveLength(2));
  expect(result.rows[0].databaseId).toBe(first.databaseId);
  const moved = { ...page.items[0], database_id: second.databaseId, view_id: second.viewId, view_name: 'New source' };

  jest.mocked(listMeetingNoteRows).mockResolvedValue({ ...page, items: [moved, page.items[1]] });
  act(() => result.refreshMove(first.databaseId, second.databaseId));
  await waitFor(() => expect(result.rows[0]?.databaseId).toBe(second.databaseId));
  expect(result.rows.map((row) => row.rowId)).toEqual([first.rowId, second.rowId]);
  expect(result.rows[0].filedIn).toBe('New source');
  expect(mockLoad).not.toHaveBeenCalled();
  expect(mockCreateRow).not.toHaveBeenCalled();
});

it('excludes only the trashed tab or source Grid from local queries while keeping its link for restore', async () => {
  const first = fixture('First');
  const second = fixture('Second');
  const third = fixture('Third');
  const links = { ...first.links, ...second.links, ...third.links };
  const { rerender } = render(<Host links={links} />);
  const ids = () => result.rows.map(({ databaseId }) => databaseId);
  const all = [first.databaseId, second.databaseId, third.databaseId];

  await waitFor(() => expect(ids()).toEqual(all));
  mockTrash.mockReturnValue([
    { view_id: 'container', extra: { is_database_container: true, database_id: second.databaseId } },
    { view_id: 'other-tab', extra: { database_id: third.databaseId } },
  ]);
  rerender(<Host links={links} />);
  expect(ids()).toEqual([first.databaseId, third.databaseId]);
  expect(result.failed).toBe(false);
  mockTrash.mockReturnValue([{ view_id: first.viewId }]);
  rerender(<Host links={links} />);
  await waitFor(() => expect(ids()).toEqual([second.databaseId, third.databaseId]));
  mockTrash.mockReturnValue([]);
  rerender(<Host links={links} />);
  await waitFor(() => expect(ids()).toEqual(all));
  expect(listMeetingNoteRows).not.toHaveBeenCalled();
});

it('looks up collapsed database titles for paged meetings without opening documents or fetching individual views', async () => {
  const first = fixture('First');
  const tab = {
    view_id: first.viewId, parent_view_id: 'parent', name: 'Grid', layout: ViewLayout.Grid,
    icon: null, is_container: false, embedded: false,
  };
  const parent = {
    ...tab, view_id: 'parent', parent_view_id: 'space', name: 'My meetings', is_container: true, database_kind: 'meeting',
  };
  const databases = [{ database_id: first.databaseId, views: [tab, parent] }];

  mockOutline.mockReturnValue([{ ...tab, children: [] }]);
  mockCatalog.mockImplementation((_, enabled) => ({ databases: enabled ? databases : [] }));
  pagedMeetings(first);
  await waitFor(() => expect(result.rows[0]?.filedIn).toBe('My meetings'));
  expect(result.sources[0].display?.extra?.database_id).toBe(first.databaseId);
  expect(result.rows[1].filedIn).toBe('Page');
  expect(mockLoad).not.toHaveBeenCalled();
  expect(mockMeta).not.toHaveBeenCalled();
});

it('coalesces repeated peeks of a paged meeting while its source is loading', async () => {
  const { first } = pagedMeetings();
  let finish!: (doc: Y.Doc) => void;

  mockLoad.mockImplementationOnce(() => new Promise<Y.Doc>((resolve) => { finish = resolve; }));
  await waitFor(() => expect(result.rows).toHaveLength(2));
  let opening!: Promise<void>;
  let repeated!: Promise<void>;

  act(() => { opening = result.peek(result.rows[0]); });
  await waitFor(() => expect(mockLoad).toHaveBeenCalledTimes(1));
  act(() => { repeated = result.peek(result.rows[0]); });
  const outcomes = Promise.allSettled([opening, repeated]);

  expect(mockOpenEditor).not.toHaveBeenCalled();
  await act(async () => { finish(first.doc); });
  expect(await screen.findByText('side:' + first.rowId)).toBeTruthy();
  expect((await outcomes).map(({ status }) => status)).toEqual(['fulfilled', 'fulfilled']);
  expect(mockOpenEditor.mock.calls).toEqual([[first.rowId]]);
  expect(mockLoad).toHaveBeenCalledTimes(1);
});

it.each(['loaded', 'close', 'escape'])('shows pending feedback in the side peek until %s', async (outcome) => {
  mockPrepare = jest.fn().mockResolvedValue(true);
  const { first } = pagedMeetings();
  let finish!: (doc: Y.Doc) => void;

  mockLoad.mockImplementationOnce(() => new Promise<Y.Doc>((resolve) => { finish = resolve; }));
  await waitFor(() => expect(result.rows).toHaveLength(2));
  let opening!: Promise<void>;

  act(() => { opening = result.peek(result.rows[0]); });
  const side = screen.getByTestId('database-side-peek');

  expect((await within(side).findByRole('status')).textContent).toBe('loading');
  expect(side.hidden).toBe(false);
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(mockOpenEditor).not.toHaveBeenCalled();
  if (outcome === 'close') fireEvent.click(within(side).getByRole('button', { name: 'button.close' }));
  if (outcome === 'escape') fireEvent.keyDown(document, { key: 'Escape' });
  await act(async () => { finish(first.doc); });
  await opening;
  expect(within(side).queryByRole('status')).toBeNull();
  if (outcome === 'loaded') {
    expect(await within(side).findByLabelText(first.rowId)).toBeTruthy();
    expect(mockOpenEditor).toHaveBeenCalledTimes(1);
  } else {
    expect(side.hidden).toBe(true);
    expect(mockOpenEditor).not.toHaveBeenCalled();
  }
});

it('binds only the requested row and reuses the paged source when switching meetings', async () => {
  const first = fixture('First');
  const second = { ...first, ...meetingRow(first.databaseId, 'Second') };

  first.orders.push([{ id: second.rowId, height: 40 }]);
  pagedMeetings(first, second);
  await waitFor(() => expect(result.rows).toHaveLength(2));

  // Open the later row first so hydrating the start of the Grid is observable.
  const untouched = result.rows[0];

  act(() => { void result.peek(result.rows[1]); });
  expect(await screen.findByText('side:' + second.rowId)).toBeTruthy();
  await waitFor(() => expect(result.rows[1].title).toBe('Second meeting'));
  expect(result.rows[0].title).toBe('From page');
  expect(result.rows[0]).toBe(untouched);
  expect(new Set(mockCreateRow.mock.calls.map(([key]) => key))).toEqual(new Set([second.row.guid]));
  expect(prefetchDatabaseBlobDiff).not.toHaveBeenCalled();

  act(() => { void result.peek(result.rows[0]); });
  expect(await screen.findByText('side:' + first.rowId)).toBeTruthy();
  expect(screen.queryByText('side:' + second.rowId)).toBeNull();
  act(() => { first.title.set('data', 'Edited after switching'); });
  await waitFor(() => expect(result.rows[0].title).toBe('Edited after switching'));
  expect(listMeetingNoteRows).toHaveBeenCalledTimes(1);
  expect(mockLoad).toHaveBeenCalledTimes(1);
  expect(prefetchDatabaseBlobDiff).not.toHaveBeenCalled();
});

it('skips full order reads for metadata and live edits but follows inline tombstones in a paged peek', async () => {
  const first = fixture('First');
  const inline = uuid();
  const canonical = Y.Array.from([{ id: first.rowId, height: 40, is_deleted: false }]);

  first.orders.push(Array.from({ length: 1000 }, (_, index) => ({ id: 'sibling-' + index, height: 40 })));
  (first.database.get('views') as Y.Map<unknown>).set(
    inline, map({ id: inline, is_inline: true, row_orders: canonical })
  );
  pagedMeetings(first);
  await waitFor(() => expect(result.rows).toHaveLength(2));
  act(() => { void result.peek(result.rows[0]); });
  await screen.findByText('side:' + first.rowId);
  await waitFor(() => expect(result.rows[0].title).toBe('First meeting'));
  const serialize = jest.spyOn(first.orders, 'toJSON');

  act(() => {
    first.tab.set('name', 'New name');
    first.title.set('data', 'Edited in peek');
  });
  await waitFor(() => expect(result.rows[0].title).toBe('Edited in peek'));
  expect(serialize).not.toHaveBeenCalled();

  act(() => first.doc.transact(() => {
    canonical.delete(0, 1);
    canonical.insert(0, [{ id: first.rowId, height: 40, is_deleted: true }]);
  }));
  await waitFor(() => expect(result.rows[0].title).toBe('From page'));
  expect(serialize).toHaveBeenCalled();
  expect(mockOpenEditor).toHaveBeenCalledTimes(1);
});

it('keeps a paged peek alive when realtime supplies the initially empty row', async () => {
  const { first } = pagedMeetings();
  const update = Y.encodeStateAsUpdate(first.row);
  const reader = new Y.Doc({ guid: first.row.guid });
  const failed = jest.fn();

  first.row.destroy();
  docs.set(reader.guid, reader);
  await waitFor(() => expect(result.rows).toHaveLength(2));
  act(() => { void result.peek(result.rows[0]).catch(failed); });
  await waitFor(() => expect(mockCreateRow).toHaveBeenCalledWith(reader.guid));
  act(() => Y.applyUpdate(reader, update));
  expect(await screen.findByText('side:' + first.rowId)).toBeTruthy();
  await waitFor(() => expect(result.rows[0].title).toBe('First meeting'));
  expect(failed).not.toHaveBeenCalled();
  expect(prefetchDatabaseBlobDiff).not.toHaveBeenCalled();
});

it('rejects a paged peek when the source no longer grants read access', async () => {
  const { first } = pagedMeetings();

  await waitFor(() => expect(result.rows).toHaveLength(2));
  mockRight.mockReturnValue({ ...rights, canRead: false, canWrite: false });
  let opening!: Promise<void>;

  act(() => { opening = result.peek(result.rows[0]); });
  await expect(opening).rejects.toThrow();
  expect(screen.queryByText('side:' + first.rowId)).toBeNull();
  expect(mockLoad).not.toHaveBeenCalled();
  expect(mockCreateRow).not.toHaveBeenCalled();
});

it.each([true, false])('keeps both paged sources while the previous draft guard settles (saved=%s)', async (saved) => {
  let finish!: (ok: boolean) => void;

  mockPrepare = jest.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
  const { first, second } = pagedMeetings();

  await waitFor(() => expect(result.rows).toHaveLength(2));
  const visit = jest.fn();
  const order = new MeetingPeekOrder(
    [{ id: 'all', label: '', rank: 1, rows: result.rows }], () => false, Infinity, visit
  );

  act(() => { void result.peek(result.rows[0], order); });
  const draft = await screen.findByLabelText(first.rowId);

  fireEvent.change(draft, { target: { value: 'Unsaved' } });
  const previousTrash = result.trash;

  const filtered = new MeetingPeekOrder(
    [{ id: 'filtered', label: '', rank: 1, rows: [result.rows[1]] }], () => false, Infinity, jest.fn()
  );

  act(() => { void result.peek(result.rows[1], filtered); });
  await waitFor(() => expect(mockPrepare).toHaveBeenCalledTimes(1));
  const side = screen.getByTestId('database-side-peek');
  const panel = within(side);

  expect((await panel.findByRole('status')).textContent).toBe('loading');
  await expect(previousTrash(result.rows[0])).rejects.toThrow();
  expect(mockDelete).not.toHaveBeenCalled();
  expect(mockCleanup).not.toHaveBeenCalledWith(second.databaseId);
  expect(screen.getByLabelText(first.rowId)).toBe(draft);
  const visibilityChanged = jest.fn();
  const observer = new MutationObserver(visibilityChanged);

  observer.observe(side, { attributeFilter: ['hidden'] });
  await act(async () => { finish(saved); });
  observer.disconnect();
  expect(visibilityChanged).not.toHaveBeenCalled();
  expect(panel.queryByRole('status')).toBeNull();
  if (saved) {
    expect(await screen.findByLabelText(second.rowId)).toBeTruthy();
    expect(screen.queryByText('Next meeting')).toBeNull();
    await waitFor(() => expect(mockCleanup).toHaveBeenCalledWith(first.databaseId));
  } else {
    await waitFor(() => expect(mockCleanup).toHaveBeenCalledWith(second.databaseId));
    expect(screen.getByDisplayValue('Unsaved')).toBe(draft);
    fireEvent.click(screen.getByText('Next meeting'));
    expect(visit).toHaveBeenCalledWith(expect.objectContaining({ rowId: second.rowId }));
  }
});

it.each([true, false])('waits for the off-outline lock before trashing and rejects competing actions (locked=%s)', async (locked) => {
  let finish!: () => void;
  const { first } = pagedMeetings();

  mockMeta.mockImplementationOnce((id) => new Promise((resolve) => {
    finish = () => resolve({ view_id: id, is_locked: locked, extra: { database_id: first.databaseId } });
  }));
  await waitFor(() => expect(result.rows).toHaveLength(2));
  let done!: Promise<void>;
  const failed = jest.fn();

  act(() => { done = result.trash(result.rows[0]).catch(failed); });
  await waitFor(() => expect(result.rows[0].title).toBe('First meeting'));
  expect(failed).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
  await expect(result.trash(result.rows[1])).rejects.toThrow();
  await expect(result.peek(result.rows[1])).rejects.toThrow();
  await act(async () => { finish(); });
  await done;
  if (locked) {
    expect(failed).toHaveBeenCalledTimes(1);
    expect(mockDelete).not.toHaveBeenCalled();
    return;
  }

  expect(failed).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockDelete).toHaveBeenCalledWith(rowDocumentIdFromRowId(first.rowId));
});

it('renders authorized page summaries and opens just the requested source for a live peek', async () => {
  saveGoTrueAuth(JSON.stringify({ access_token: 'test', refresh_token: 'test', expires_at: 2000000000, user: { id: 'user' } }));
  const team = fixture('Team');
  const privateDb = fixture('Private');
  const item = {
    database_id: team.databaseId,
    view_id: team.viewId,
    view_name: 'Team',
    row_id: team.rowId,
    title: 'Meeting from page',
    created_at: 1000,
    last_modified: 1500,
    created_by: '345',
    last_edited_by: '345',
    can_write: true,
    attendee_ids: ['person'],
    external_attendees: ['John, Jr.'],
  };

  jest.mocked(listMeetingNoteRows).mockResolvedValue({
    items: [item, { ...item, row_id: 'stale', view_id: 'unlinked' }],
    has_more: false,
    next_cursor: null,
  });
  render(<Host links={{ ...team.links, ...privateDb.links }} paged />);
  await waitFor(() => expect(result.rows).toEqual([{
    databaseId: team.databaseId,
    viewId: team.viewId,
    rowId: team.rowId,
    title: 'Meeting from page',
    attendees: ['Alice', 'John, Jr.'],
    createdTime: 1000000,
    editedTime: 1500000,
    filedIn: 'Team',
    createdBy: 'Alice',
    editedBy: 'Alice',
    canTrash: true,
  }]));
  expect(mockLoad).not.toHaveBeenCalled();
  expect(prefetchDatabaseBlobDiff).not.toHaveBeenCalled();
  let opened!: Promise<void>;

  act(() => { opened = result.peek(result.rows[0]); });
  expect(await screen.findByText('side:' + team.rowId)).toBeTruthy();
  await opened;
  expect(mockLoad).toHaveBeenCalledTimes(1);
  expect(mockLoad.mock.calls[0][0]).toBe(team.viewId);
  act(() => { team.title.set('data', 'Edited in peek'); });
  await waitFor(() => expect(result.rows[0]?.title).toBe('Edited in peek'));
  fireEvent.click(screen.getByText('Close editor'));
  await waitFor(() => expect(mockCleanup).toHaveBeenCalledWith(team.databaseId));
});

it('restores write actions after an off-outline metadata lookup failed offline', async () => {
  const source = fixture('Team');

  mockMeta.mockRejectedValueOnce(new Error('offline'));
  render(<Host links={source.links} />);
  await waitFor(() => expect(result.rows[0]?.canTrash).toBe(false));
  await act(() => result.peek(result.rows[0]));
  const peek = screen.getByText('side:' + source.rowId);

  expect(peek.getAttribute('data-pending')).toBe('true');
  act(() => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect(result.rows[0]?.canTrash).toBe(true));
  expect(peek.getAttribute('data-pending')).toBe('false');
  expect(peek.getAttribute('data-read-only')).toBe('false');
  expect(mockLoad).toHaveBeenCalledTimes(1);
  expect(mockMeta).toHaveBeenCalledTimes(2);
});

it('projects the live unfiltered source and opens its own row in side peek', async () => {
  const source = fixture('Team');
  const { rerender, unmount } = render(<Host links={source.links} />);

  await waitFor(() => expect(result.loading).toBe(false));
  expect(result.failed).toBe(false);
  expect(result.rows).toEqual([
    expect.objectContaining({
      rowId: source.rowId,
      databaseId: source.databaseId,
      viewId: source.viewId,
      filedIn: 'Team',
      title: 'Team meeting',
      attendees: ['Alice', 'Joel', 'Danny'],
      createdTime: 1000000,
      editedTime: 1500000,
      createdBy: 'Alice',
      editedBy: 'Alice',
      canTrash: true,
    }),
  ]);
  expect(screen.queryByText('Unexpected Grid')).toBeNull();
  const previous = result.rows;

  rerender(<Host links={{ ...source.links }} />);
  expect(result.rows).toBe(previous);
  // A real Yjs update to view geometry refreshes the source but leaves
  // the worker's inputs unchanged.
  const previousResult = result;

  act(() => { source.tab.set('width', 350); });
  await waitFor(() => expect(result).not.toBe(previousResult));
  expect(result.rows).toBe(previous);
  await act(() => result.peek(result.rows[0]));
  expect(screen.getByText('side:' + source.rowId)).toBeTruthy();
  expect(mockToView).not.toHaveBeenCalled();
  expect(source.tab.get('open_pages_in')).toBe('full_page');
  act(() => {
    source.title.set('data', 'Edited');
  });
  await waitFor(() => expect(result.rows[0].title).toBe('Edited'));
  expect(mockLoad).toHaveBeenCalledTimes(1);
  unmount();
  expect(mockCleanup).toHaveBeenCalledWith(source.databaseId);
});

it.each(['tab', 'container', 'commenter'])('honors a %s restriction when opening a row from Meetings', async (reason) => {
  const source = fixture('Team');

  mockRight.mockReturnValue({ ...rights, canWrite: reason !== 'commenter' });
  mockMeta.mockImplementation(async (id) => id === 'parent'
    ? { view_id: id, is_locked: reason === 'container', extra: { is_database_container: true } }
    : { view_id: id, parent_view_id: 'parent', is_locked: reason === 'tab', extra: { database_id: source.databaseId } }
  );
  render(<Host links={source.links} />);
  await waitFor(() => expect(result.rows).toHaveLength(1));
  expect(result.rows[0].canTrash).toBe(false);
  await act(() => result.peek(result.rows[0]));
  const peek = screen.getByText('side:' + source.rowId);

  expect(peek.getAttribute('data-read-only')).toBe('true');
  expect(peek.getAttribute('data-pending')).toBe('false');
  expect(peek.getAttribute('data-can-comment')).toBe('true');
});

it('keeps a collapsed meeting database’s custom icon on the source, outside the query rows', async () => {
  const source = fixture('Team');
  const icon = { ty: 0, value: '📌' };
  const container = {
    view_id: 'parent',
    name: 'Team meetings',
    icon,
    extra: { database_id: source.databaseId, is_database_container: true, database_kind: 'meeting' },
  };

  mockMeta.mockImplementation(async (id) => (id === 'parent' ? container : { view_id: id, parent_view_id: 'parent' }));
  render(<Host links={source.links} />);
  await waitFor(() => expect(result.rows[0]?.filedIn).toBe('Team meetings'));
  expect(result.sources[0].display).toEqual(container);
  expect(result.rows[0]).not.toHaveProperty('display');
});

it('observes batched remote edits to a row added after an empty source has settled', async () => {
  const source = fixture('New');
  const reader = new Y.Doc({ guid: source.row.guid });

  source.orders.delete(0, 1);
  docs.set(reader.guid, reader);
  render(<Host links={source.links} />);
  await waitFor(() => expect(result.loading).toBe(false));
  expect(result.rows).toEqual([]);

  act(() => source.orders.push([{ id: source.rowId, height: 40 }]));
  await waitFor(() => expect(mockCreateRow).toHaveBeenCalledWith(reader.guid));
  act(() => Y.applyUpdate(reader, Y.encodeStateAsUpdate(source.row)));
  await waitFor(() => expect(result.rows[0]?.title).toBe('New meeting'));

  const edits: Uint8Array[] = [];
  const title = 'Title edited from a second browser';

  source.row.on('update', (update: Uint8Array) => edits.push(update));
  for (let i = 1; i <= title.length; i++) source.title.set('data', title.slice(0, i));
  act(() => Y.applyUpdate(reader, Y.mergeUpdates(edits)));
  await waitFor(() => expect(result.rows[0]?.title).toBe(title));
  expect(result.rows).toHaveLength(1);
  expect(mockLoad).toHaveBeenCalledTimes(1);
  source.row.destroy();
});

it('admits only two sources through the row pass and keeps successful subscriptions live', async () => {
  const sources = Array.from({ length: 10 }, (_, i) => fixture('Team ' + i));
  const links = Object.assign({}, ...sources.map((s) => s.links));
  const pending = new Map<string, () => void>();
  let peak = 0;

  jest.mocked(prefetchDatabaseBlobDiff).mockImplementation(
    async (_workspace, id, options) =>
      new Promise<database_blob.DatabaseBlobDiffResponse>((resolve) => {
        pending.set(id, () => {
          pending.delete(id);
          options?.onSeedsReady?.();
          resolve(database_blob.DatabaseBlobDiffResponse.create());
        });
        peak = Math.max(peak, pending.size);
      })
  );
  render(<Host links={links} />);
  for (let i = 0; i < sources.length; i++) {
    await waitFor(() => expect(pending.has(sources[i].databaseId)).toBe(true));
    expect(mockLoad.mock.calls.length).toBeLessThanOrEqual(i + 2);
    act(() => pending.get(sources[i].databaseId)?.());
  }

  await waitFor(() => expect(result.loading).toBe(false));
  expect(peak).toBe(2);
  expect(result.rows).toHaveLength(10);
  expect(mockLoad).toHaveBeenCalledTimes(10);
  act(() => {
    sources[0].title.set('data', 'Still live');
  });
  await waitFor(() => expect(result.rows[0].title).toBe('Still live'));
});

it.each(['filter', 'unlink'])('retains a draft when a remote %s removes its source from the table', async (change) => {
  const source = fixture('Team');
  const { rerender } = render(<Host links={source.links} />);

  await waitFor(() => expect(result.rows).toHaveLength(1));
  await act(() => result.peek(result.rows[0]));
  const draft = screen.getByRole('textbox');
  const previous = result;

  fireEvent.change(draft, { target: { value: 'Unsaved text' } });
  rerender(change === 'filter' ? <Host links={source.links} selected={[]} /> : <Host links={{}} />);
  expect(result.rows).toEqual([]);
  expect(result.searchScope).toBe('');
  expect(screen.getByDisplayValue('Unsaved text')).toBe(draft);
  await expect(previous.trash(previous.rows[0])).rejects.toThrow();
  await expect(previous.peek(previous.rows[0])).rejects.toThrow();
  expect(mockDelete).not.toHaveBeenCalled();
  expect(mockCleanup).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Close editor'));
  await waitFor(() => expect(mockCleanup).toHaveBeenCalledWith(source.databaseId));
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('preserves a rejected title while the source parent and permissions reload', async () => {
  const source = fixture('Team');
  const tab = { view_id: source.viewId, parent_view_id: 'parent', name: 'Table', children: [] };
  const outline = [{ view_id: 'parent', name: 'Team', extra: { is_database_container: true }, children: [tab] }];
  const tree = (revision: number) => (
    <mockPermissionRevision.Provider value={revision}><Host links={source.links} /></mockPermissionRevision.Provider>
  );

  mockOutline.mockReturnValue(outline);
  mockMeta.mockReturnValue(new Promise(() => undefined));
  const { rerender } = render(tree(0));

  await waitFor(() => expect(result.rows[0]?.canTrash).toBe(true));
  await act(() => result.peek(result.rows[0]));
  const title = screen.getByRole('textbox');

  fireEvent.change(title, { target: { value: 'Rejected draft' } });
  mockOutline.mockReturnValue([]);
  mockRight.mockReturnValue({ ...rights, hasLoadedViewActionPermissions: false, canRead: false, canWrite: false });
  rerender(tree(1));
  mockRight.mockReturnValue(rights);
  rerender(tree(2));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(result.rows).toEqual([]);
  mockOutline.mockReturnValue(outline);
  rerender(tree(3));
  expect(await screen.findByRole('textbox')).toBe(title);
  expect(screen.getByDisplayValue('Rejected draft')).toBe(title);
  expect(mockLoad).toHaveBeenCalledTimes(1);
});

it('releases a suspended editor if the source is confirmed missing', async () => {
  const source = fixture('Team');

  mockOutline.mockReturnValue([{ view_id: source.viewId, name: 'Team', children: [] }]);
  const { rerender } = render(<Host links={source.links} />);

  await waitFor(() => expect(result.rows[0]?.canTrash).toBe(true));
  await act(() => result.peek(result.rows[0]));
  const draft = screen.getByRole('textbox');
  let confirmMissing!: () => void;
  const lookup = new Promise<void>((resolve) => { confirmMissing = resolve; });

  mockOutline.mockReturnValue([]);
  mockMeta.mockReturnValueOnce(lookup);
  rerender(<Host links={source.links} />);
  expect(result.failed).toBe(false);
  expect(result.rows).toEqual([]);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByLabelText('Draft')).toBe(draft);

  await act(async () => {
    confirmMissing();
    await lookup;
  });
  await waitFor(() => expect(result.failed).toBe(true));
  expect(result.rows).toEqual([]);
  expect(screen.queryByLabelText('Draft')).toBeNull();
});

it('keeps all settled sources mounted during a workspace-wide permission check', async () => {
  const links = { ...fixture('First').links, ...fixture('Second').links, ...fixture('Third').links };
  const tree = (revision: number) => (
    <mockPermissionRevision.Provider value={revision}><Host links={links} /></mockPermissionRevision.Provider>
  );
  const { rerender } = render(tree(0));

  await waitFor(() => expect(result.rows).toHaveLength(3));
  mockRight.mockReturnValue({ ...rights, hasLoadedViewActionPermissions: false, canRead: false, canWrite: false });
  rerender(tree(1));
  expect(result.rows).toEqual([]);
  expect(mockCleanup).not.toHaveBeenCalled();
  mockRight.mockReturnValue(rights);
  rerender(tree(2));
  await waitFor(() => expect(result.rows).toHaveLength(3));
  expect(mockLoad).toHaveBeenCalledTimes(3);
});

it('keeps loading slots free while previously readable sources wait to retry permissions', async () => {
  const first = fixture('First');
  const second = fixture('Second');
  const third = fixture('Third');
  const links = { ...first.links, ...second.links };
  const tree = (revision: number, routes: Record<string, string>) => (
    <mockPermissionRevision.Provider value={revision}><Host links={routes} /></mockPermissionRevision.Provider>
  );
  const { rerender } = render(tree(0, links));

  await waitFor(() => expect(result.rows).toHaveLength(2));
  const retryPermission = jest.fn();

  mockRight.mockImplementation((id) => id === third.viewId ? rights : {
    ...rights, canRead: false, canWrite: false, retryPermission,
  });
  rerender(tree(1, links));
  expect(result.rows).toEqual([]);
  rerender(tree(1, { ...links, ...third.links }));
  await waitFor(() => expect(result.rows.map((row) => row.databaseId)).toEqual([third.databaseId]));
  expect(result.loading).toBe(false);
});

it('rechecks an initial permission timeout on focus before opening the database', async () => {
  const source = fixture('Team');
  const retryPermission = jest.fn();
  const tree = (revision: number) => (
    <mockPermissionRevision.Provider value={revision}><Host links={source.links} /></mockPermissionRevision.Provider>
  );

  mockRight.mockReturnValue({ ...rights, canRead: false, canWrite: false, retryPermission });
  const { rerender } = render(tree(0));

  expect(mockLoad).not.toHaveBeenCalled();
  fireEvent.focus(window);
  expect(retryPermission).toHaveBeenCalledTimes(1);
  mockRight.mockReturnValue(rights);
  rerender(tree(1));
  await waitFor(() => expect(result.rows).toHaveLength(1));
  fireEvent.focus(window);
  expect(retryPermission).toHaveBeenCalledTimes(1);
});

it('hides a pending source, restores the same draft on grant and unmounts on denial', async () => {
  const source = fixture('Team');
  const tree = (revision: number) => (
    <mockPermissionRevision.Provider value={revision}><Host links={source.links} /></mockPermissionRevision.Provider>
  );
  const { rerender } = render(tree(0));

  await waitFor(() => expect(result.rows).toHaveLength(1));
  await act(() => result.peek(result.rows[0]));
  const draft = screen.getByRole('textbox');
  const previous = result;

  fireEvent.change(draft, { target: { value: 'In progress' } });
  mockRight.mockReturnValue({ ...rights, hasLoadedViewActionPermissions: false, canRead: false, canWrite: false });
  rerender(tree(1));
  expect(result.rows).toEqual([]);
  expect(result.searchScope).toBe('');
  expect(screen.queryByRole('textbox')).toBeNull();
  await expect(previous.trash(previous.rows[0])).rejects.toThrow();
  const retryPermission = jest.fn();

  mockRight.mockReturnValue({ ...rights, canRead: false, canWrite: false, retryPermission });
  rerender(tree(2));
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.focus(window);
  expect(retryPermission).toHaveBeenCalledTimes(1);
  mockRight.mockReturnValue(rights);
  rerender(tree(3));
  await waitFor(() => expect(result.rows).toHaveLength(1));
  expect(screen.getByDisplayValue('In progress')).toBe(draft);
  expect(mockLoad).toHaveBeenCalledTimes(1);
  mockRight.mockReturnValue({ ...rights, canRead: false, canWrite: false });
  rerender(tree(4));
  expect(screen.queryByDisplayValue('In progress')).toBeNull();
  expect(result.rows).toEqual([]);
  expect(mockCleanup).toHaveBeenCalledWith(source.databaseId);
});

it('stops reading deselected sources, including an explicit empty selection, and rejects stale actions', async () => {
  const left = fixture('Left');
  const right = fixture('Right');
  const links = { ...left.links, ...right.links };
  const { rerender } = render(<Host links={links} selected={[left.databaseId]} />);

  await waitFor(() => expect(result.rows).toHaveLength(1));
  expect(mockLoad).toHaveBeenCalledTimes(1);
  const stale = result;

  rerender(<Host links={links} selected={[]} />);
  expect(result.rows).toEqual([]);
  expect(result.searchScope).toBe('');
  expect(result.sources).toHaveLength(2);
  expect(result.loading).toBe(false);
  await expect(stale.trash(stale.rows[0])).rejects.toThrow();
  expect(mockDelete).not.toHaveBeenCalled();
  rerender(<Host links={links} workspace='other' selected={[right.databaseId]} />);
  expect(result.rows).toEqual([]);
  await waitFor(() => expect(result.rows[0]?.title).toEqual('Right meeting'));
});

it('keeps a permission-denied source out of the document loader, and retries it without reopening siblings', async () => {
  const left = fixture('Left');
  const right = fixture('Right');
  let denied = true;

  mockRight.mockImplementation((viewId) =>
    viewId === right.viewId && denied ? { ...rights, canRead: false } : { ...rights, canWrite: false }
  );
  render(<Host links={{ ...left.links, ...right.links }} />);
  await waitFor(() => expect(result.loading).toBe(false));
  expect(result.failed).toBe(true);
  expect(result.rows).toHaveLength(1);
  expect(result.searchScope).not.toContain(right.databaseId);
  expect(result.rows[0].canTrash).toBe(false);
  expect(mockLoad).toHaveBeenCalledTimes(1);
  await expect(result.trash(result.rows[0])).rejects.toThrow();
  denied = false;
  act(() => result.retry());
  await waitFor(() => expect(result.rows).toHaveLength(2));
  expect(result.failed).toBe(false);
  expect(result.searchScope).toContain(right.databaseId);
  expect(mockLoad).toHaveBeenCalledTimes(2);
});

it('clears the source warning once every ordered row has loaded individually', async () => {
  const source = fixture('QA');

  jest.mocked(prefetchDatabaseBlobDiff).mockRejectedValueOnce(new Error('busy'));
  render(<Host links={source.links} />);
  await waitFor(() => expect(result.loading).toBe(false));
  expect(result.rows.map(({ databaseId, rowId }) => [databaseId, rowId])).toEqual([[source.databaseId, source.rowId]]);
  expect(result.failed).toBe(false);

  // The bulk refresh is still retried to reconcile remote changes.
  act(() => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect(prefetchDatabaseBlobDiff).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.loading).toBe(false));
  expect(result.failed).toBe(false);
});

it('recovers a failed row download on reconnect without reopening healthy or denied sources', async () => {
  const left = fixture('Left');
  const right = fixture('Right');
  const denied = fixture('Denied');
  const prefetch = jest.mocked(prefetchDatabaseBlobDiff);

  prefetch.mockRejectedValueOnce(new Error('Offline'));
  mockRight.mockImplementation((viewId) => viewId === denied.viewId ? { ...rights, canRead: false } : rights);
  const { rerender } = render(<Host links={{ ...left.links, ...right.links, ...denied.links }} />);

  await waitFor(() => expect(result.loading).toBe(false));
  expect(result.failed).toBe(true);
  expect(prefetch).toHaveBeenCalledTimes(2);
  const failedId = prefetch.mock.calls[0][1];
  const deniedChecks = () => mockRight.mock.calls.filter(([id]) => id === denied.viewId).length;
  const before = deniedChecks();

  act(() => { window.dispatchEvent(new Event('online')); });
  await waitFor(() => expect(prefetch).toHaveBeenCalledTimes(3));
  expect(prefetch.mock.calls[2][1]).toBe(failedId);
  expect(deniedChecks()).toBe(before);
  rerender(<Host links={{ ...left.links, ...right.links }} />);
  await waitFor(() => expect(result.rows).toHaveLength(2));
  expect(result.failed).toBe(false);
});

it('defers a failed download retry until the open note has closed', async () => {
  const source = fixture('Team');
  const prefetch = jest.mocked(prefetchDatabaseBlobDiff);

  prefetch.mockRejectedValueOnce(new Error('Offline'));
  const { rerender } = render(<Host links={source.links} />);

  await waitFor(() => expect(result.loading).toBe(false));
  await act(() => result.peek(result.rows[0]));
  mockPeekOwner = Symbol();
  rerender(<Host links={source.links} />);
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(screen.getByText('side:' + source.rowId)).toBeTruthy();
  expect(prefetch).toHaveBeenCalledTimes(1);
  mockPeekOwner = null;
  rerender(<Host links={source.links} />);
  await waitFor(() => expect(prefetch).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(result.loading).toBe(false));
});

it('finishes both pending downloads before retrying an earlier failed source', async () => {
  const [left, middle, right] = ['Left', 'Middle', 'Right'].map(fixture);
  const prefetch = jest.mocked(prefetchDatabaseBlobDiff);
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });

  const waitForSeeds: typeof prefetchDatabaseBlobDiff = async (_workspace, _id, options) => {
    await pending;
    options?.onSeedsReady?.();
    return database_blob.DatabaseBlobDiffResponse.create();
  };

  prefetch.mockRejectedValueOnce(new Error('Offline')).mockImplementationOnce(waitForSeeds).mockImplementationOnce(waitForSeeds);
  render(<Host links={{ ...left.links, ...middle.links, ...right.links }} />);
  await waitFor(() => expect(prefetch).toHaveBeenCalledTimes(3));
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(mockCleanup).not.toHaveBeenCalledWith(right.databaseId);
  await act(async () => { finish(); });
  await waitFor(() => expect(prefetch).toHaveBeenCalledTimes(4));
  expect(prefetch.mock.calls[3][1]).toBe(left.databaseId);
  expect(mockCleanup).not.toHaveBeenCalledWith(right.databaseId);
});

it('keeps the row visible when trash fails, and soft-deletes only the matching row after success', async () => {
  const left = fixture('Left');
  const right = fixture('Right');

  render(<Host links={{ ...left.links, ...right.links }} />);
  await waitFor(() => expect(result.rows).toHaveLength(2));
  const row = result.rows[0];

  await expect(result.trash({ ...row, viewId: right.viewId })).rejects.toThrow();
  mockRecording.mockReturnValueOnce({ viewId: rowDocumentIdFromRowId(left.rowId) });
  await expect(result.trash(row)).rejects.toThrow('currently recording');
  mockMeta.mockResolvedValueOnce({ view_id: row.viewId, extra: { database_id: uuid() } });
  await expect(result.trash(row)).rejects.toThrow('access changed');
  expect(ensureRowDocumentView).not.toHaveBeenCalled();
  mockDelete.mockRejectedValueOnce(new Error('forbidden'));
  await expect(result.trash(row)).rejects.toThrow('forbidden');
  expect(left.orders.get(0)).not.toHaveProperty('is_deleted');
  await act(() => result.trash(row));
  expect(mockDelete).toHaveBeenLastCalledWith(rowDocumentIdFromRowId(left.rowId));
  expect(left.orders.get(0)).toHaveProperty('is_deleted', true);
  expect(right.orders.get(0)).not.toHaveProperty('is_deleted');
  await waitFor(() => expect(result.rows).toHaveLength(1));
  expect(result.rows[0].databaseId).toBe(right.databaseId);
});

it('omits unrelated documents and waits for real creation time before declaring success', async () => {
  const source = fixture('Private');

  source.data.delete('created_at');
  render(<Host links={source.links} />);
  await waitFor(() => expect(result.loading).toBe(false));
  expect(result.failed).toBe(true);
  expect(result.rows).toEqual([]);
  act(() => {
    source.data.set('created_at', 321);
  });
  await waitFor(() => expect(result.rows[0]?.createdTime).toBe(321000));
  expect(result.failed).toBe(false);

  act(() => {
    source.data.set('database_id', uuid());
  });
  await waitFor(() => expect(result.rows).toEqual([]));
  expect(result.failed).toBe(true);
  expect(mockLoad).toHaveBeenCalledTimes(1);
});

it.each(['anchored', 'inherited'])('opens canonical notes in a linked %s tab and observes their removal', async (mode) => {
  const source = fixture('Team');
  const storageId = storageViewId(source.databaseId);
  const canonical = Y.Array.from([{ id: source.rowId, height: 40 }]);

  source.orders.delete(0, 1);
  if (mode === 'anchored') source.tab.set('row_placements', new Y.Map());
  (source.database.get('views') as Y.Map<unknown>).set(
    storageId,
    map({ id: storageId, database_id: source.databaseId, is_inline: true, row_orders: canonical })
  );
  render(<Host links={source.links} />);
  await waitFor(() => expect(result.rows.map((row) => row.rowId)).toEqual([source.rowId]));
  await act(() => result.peek(result.rows[0]));
  expect(screen.getByText('side:' + source.rowId)).toBeTruthy();
  act(() => canonical.delete(0, 1));
  await waitFor(() => expect(result.rows).toEqual([]));
});

it('observes remote membership changes and the inline view’s tombstone without reloading', async () => {
  const source = fixture('Private');
  const inline = uuid();
  const canonical = Y.Array.from([{ id: source.rowId, height: 40, is_deleted: true }]);

  (source.database.get('views') as Y.Map<unknown>).set(
    inline,
    map({ id: inline, is_inline: true, row_orders: canonical })
  );
  render(<Host links={source.links} />);
  await waitFor(() => expect(result.loading).toBe(false));
  expect(result.rows).toEqual([]);
  act(() => {
    source.doc.transact(() => {
      canonical.delete(0, 1);
      canonical.insert(0, [{ id: source.rowId, height: 40, is_deleted: false }]);
    });
  });
  await waitFor(() => expect(result.rows).toHaveLength(1));
  act(() => source.orders.delete(0, 1));
  await waitFor(() => expect(result.rows).toEqual([]));
  expect(mockLoad).toHaveBeenCalledTimes(1);
});

it('rejects a mismatched source route before opening any rows', async () => {
  const source = fixture('Wrong route');

  render(<Host links={{ [uuid()]: source.viewId }} />);
  await waitFor(() => expect(result.loading).toBe(false));
  expect(result.failed).toBe(true);
  expect(result.rows).toEqual([]);
  expect(prefetchDatabaseBlobDiff).not.toHaveBeenCalled();
});
