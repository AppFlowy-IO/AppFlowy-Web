import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createContext } from 'react';
import { v4 as uuid } from 'uuid';
import * as Y from 'yjs';

import { prefetchDatabaseBlobDiff } from '@/application/database-blob';
import { FieldType } from '@/application/database-yjs/database.type';
import { storageViewId } from '@/application/database-yjs/row-placements-doc';
import { ensureRowDocumentView, rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { AccessService } from '@/application/services/domains';
import { getCachedRowDoc } from '@/application/services/js-services/cache';
import { Types } from '@/application/types';

import { useMeetingSources } from '../useMeetingSources';

jest.unmock('lodash-es/isEqual');

const mockLoad = jest.fn();
const mockMeta = jest.fn();
const mockRecording = jest.fn();
const mockBind = jest.fn((doc) => ({ doc }));
const mockCleanup = jest.fn();
const mockCreateRow = jest.fn();
const mockDelete = jest.fn();
const mockToView = jest.fn();
const mockRight = jest.fn();
const mockOutline = jest.fn();
const mockPermissionRevision = createContext(0);
let mockPeekOwner: symbol | null = null;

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
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => ({
  ...jest.requireActual('@/components/database/components/cell/person/useMentionableUsers'),
  useMentionableUsersWithAutoFetch: () => ({ users: [{ uid: '345', person_id: 'person', name: 'Alice' }] }),
}));
jest.mock('@/components/database/DatabaseViews', () => () => <div>Unexpected Grid</div>);
jest.mock('@/components/database/row-peek/RowPeekLayout', () => ({
  ...jest.requireActual('@/components/database/row-peek/RowPeekLayout'),
  useRowPeekLayout: () => ({ owner: mockPeekOwner }),
}));
jest.mock('@/components/database/DatabaseRow', () => ({ DatabaseRow: () => <div>Unexpected page</div> }));
jest.mock('@/components/database/DatabaseRowModal', () => {
  const { useDatabaseContext } = jest.requireActual('@/application/database-yjs/context');
  const { ViewPermissionPendingContext } = jest.requireActual('@/components/app/contexts/AppNavigationContext');
  const { useContext, useLayoutEffect } = jest.requireActual('react');
  const { RowPeekHostContext } = jest.requireActual('@/components/database/row-peek/RowPeekGuards');

  return function TestRowModal({ rowId, initialMode, onOpenChange }: {
    rowId: string; initialMode: string; onOpenChange: (open: boolean) => void;
  }) {
    const { readOnly, canComment } = useDatabaseContext();
    const pending = useContext(ViewPermissionPendingContext);
    const { retain, suspended } = useContext(RowPeekHostContext);

    useLayoutEffect(retain, [retain]);

    return (
      <div hidden={suspended} data-read-only={readOnly} data-can-comment={canComment} data-pending={pending}>
        {initialMode}:{rowId}
        {readOnly ? <h1>Title</h1> : <input aria-label='Draft' />}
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
  const rowId = uuid();
  const doc = new Y.Doc({ guid: databaseId });
  const row = new Y.Doc({ guid: databaseId + '_rows_' + rowId });
  const orders = Y.Array.from([{ id: rowId, height: 40 }]);
  const title = map({ field_type: FieldType.RichText, data: name + ' meeting' });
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
  views.set(viewId, doc);
  return { databaseId, viewId, rowId, doc, row, data, title, orders, tab, database, links: { [databaseId]: viewId } };
}

function Host({
  links,
  selected,
  workspace = 'workspace',
}: {
  links: Record<string, string>;
  selected?: string[];
  workspace?: string;
}) {
  result = useMeetingSources(workspace, links, selected);
  return <>{result.sourceHosts}</>;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockPeekOwner = null;
  mockOutline.mockReturnValue([]);
  mockLoad.mockImplementation(async (id) => views.get(id));
  mockRecording.mockReturnValue(undefined);
  mockMeta.mockImplementation(async (id) => ({ view_id: id, name: '', extra: { database_id: views.get(id)?.guid } }));
  mockRight.mockReturnValue(rights);
  mockCreateRow.mockImplementation(async (id) => docs.get(id));
  jest.mocked(getCachedRowDoc).mockImplementation((id) => docs.get(id));
  jest.mocked(prefetchDatabaseBlobDiff).mockImplementation(async (_workspace, _id, options) => {
    options?.onSeedsReady?.();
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

  source.row.on('update', (update) => edits.push(update));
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
      new Promise<void>((resolve) => {
        pending.set(id, () => {
          pending.delete(id);
          options?.onSeedsReady?.();
          resolve();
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
