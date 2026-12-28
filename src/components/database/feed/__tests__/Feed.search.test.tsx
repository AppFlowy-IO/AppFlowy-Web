import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import {
  DatabaseContext,
  DatabaseContextState,
  FieldType,
  FieldVisibility,
  useRowMetaSelector,
} from '@/application/database-yjs';
import { createField, createRowDoc } from '@/application/database-yjs/__tests__/test-helpers';
import {
  DatabaseViewLayout,
  RowCoverType,
  YDatabase,
  YDatabaseFieldOrders,
  YDatabaseFields,
  YDatabaseView,
  YDatabaseViews,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';
import {
  DatabaseSearchProvider,
  useDatabaseSearch,
} from '@/components/database/components/conditions/DatabaseSearchContext';
import { WidgetContext, WidgetContextValue } from '@/components/database/dashboard/WidgetContext';
import { getImageUrl } from '@/utils/authenticated-image';

import { Feed } from '../Feed';
import { useFeedRowData } from '../useFeedRowOrders';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs', () => ({
  ...jest.requireActual('@/application/database-yjs'),
  useRowMetaSelector: jest.fn(),
}));
jest.mock('@/utils/authenticated-image', () => ({
  getImageUrl: jest.fn(() => new Promise(() => undefined)),
  revokeBlobUrl: jest.fn(),
}));
jest.mock('@/utils/log', () => ({ Log: { debug: jest.fn(), info: jest.fn(), error: jest.fn(), warn: jest.fn() } }));
jest.mock('../FeedCardActions', () => ({ FeedCardActions: () => null }));
jest.mock('../FeedControls', () => ({
  FeedEmptyState: () => null,
  FeedLoadingIndicator: () => null,
  FeedLoadMore: ({ onLoadMore, remainingCount }: { onLoadMore: () => void; remainingCount: number }) => (
    <button onClick={onLoadMore}>Load more {remainingCount}</button>
  ),
  FeedNewRow: () => null,
}));
jest.mock('../useFeedRowOrders', () => ({ useFeedRowData: jest.fn() }));
jest.mock('../FeedMembersContext', () => ({
  FeedMembersProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useFeedMembers: () => ({
    resolveMember: () => undefined,
    canComment: true,
    currentCommentAuthorId: 'me',
    currentUser: { name: 'Me' },
    currentUid: null,
    mentionableUsers: [],
  }),
}));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => {
  const users = [{ uid: '42', person_id: 'alice', name: 'Alice', email: 'alice@example.com', avatar_url: null }];

  return { useMentionableUsersWithAutoFetch: () => ({ users, usersByUid: new Map([['42', users[0]]]) }) };
});

function Search() {
  const { setQuery } = useDatabaseSearch();

  return (
    <>
      <button onClick={() => setQuery('missing')}>Search missing</button>
      <button onClick={() => setQuery('alice')}>Search Alice</button>
      <button onClick={() => setQuery('')}>Clear search</button>
    </>
  );
}

function fixture(count: number, showCreatedBy = false, holdView?: WidgetContextValue['holdView']) {
  const databaseDoc = new Y.Doc() as YDoc;
  const database = new Y.Map() as YDatabase;
  const fields = new Y.Map() as YDatabaseFields;
  const views = new Y.Map() as YDatabaseViews;
  const view = new Y.Map() as YDatabaseView;
  const fieldOrders = new Y.Array() as YDatabaseFieldOrders;

  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.id, 'database');
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);
  fields.set('title', createField('title', FieldType.RichText).clone());
  fields.get('title').set(YjsDatabaseKey.is_primary, true);
  if (showCreatedBy) fields.set('created-by', createField('created-by', FieldType.CreatedBy).clone());
  views.set('feed', view);
  view.set(YjsDatabaseKey.id, 'feed');
  view.set(YjsDatabaseKey.layout, DatabaseViewLayout.Feed);
  fieldOrders.push([...fields.keys()].map((id) => ({ id })));
  view.set(YjsDatabaseKey.field_orders, fieldOrders);
  const settings = new Y.Map();

  for (const id of fields.keys()) {
    const setting = new Y.Map();

    setting.set(YjsDatabaseKey.visibility, FieldVisibility.AlwaysShown);
    settings.set(id, setting);
  }

  view.set(YjsDatabaseKey.field_settings, settings as never);
  let rows: { id: string; height: number }[] = [];
  const rowMap: Record<string, YDoc> = {};
  const addPosts = (ids: string[]) => {
    for (const id of ids) {
      const doc = createRowDoc(id, 'database', { title: { fieldType: FieldType.RichText, data: 'Post' } });

      doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database_row)!.set(YjsDatabaseKey.created_by, '42');
      rowMap[id] = doc;
    }

    rows = [...ids.map((id) => ({ id, height: 36 })), ...rows];
    (useFeedRowData as jest.Mock).mockReturnValue({ rowOrders: rows, cachedRowDocs: {} });
  };

  addPosts(Array.from({ length: count }, (_, i) => `row-${i}`));
  const bindRowSync = jest.fn();
  const ensureRow = jest.fn();
  const context = {
    databaseDoc,
    activeViewId: 'feed',
    databasePageId: 'database',
    workspaceId: '',
    rowMap,
    bindRowSync,
    ensureRow,
    readOnly: false,
  } as unknown as DatabaseContextState;

  (useRowMetaSelector as jest.Mock).mockImplementation((rowId: string) => ({
    cover: showCreatedBy
      ? null
      : {
          cover_type: RowCoverType.FileCover,
          data: `https://example.test/api/file_storage/workspace/blob/${rowId}.png`,
        },
    isEmptyDocument: true,
    documentId: '',
    icon: '',
  }));
  const page = () => (
    <DatabaseContext.Provider value={context}>
      <DatabaseSearchProvider activeViewId='feed'>
        <Search />
        <WidgetContext.Provider value={holdView ? ({ holdView } as WidgetContextValue) : null}>
          <Feed />
        </WidgetContext.Provider>
      </DatabaseSearchProvider>
    </DatabaseContext.Provider>
  );
  const rendered = render(page());
  /** Somebody adds posts. The last one is the newest. */
  const arrive = (...ids: string[]) => {
    for (const id of ids) {
      addPosts([id]);
      rendered.rerender(page());
    }
  };

  return { ...rendered, arrive, bindRowSync, ensureRow };
}

beforeEach(() => jest.clearAllMocks());

it('does not hydrate hidden card covers, composers and sync on a no-results search', () => {
  const { bindRowSync } = fixture(1000);

  expect(getImageUrl).toHaveBeenCalledTimes(20);
  expect(bindRowSync).toHaveBeenCalledTimes(20);
  expect(screen.getAllByTestId(/^feed-add-comment-collapsed-/)).toHaveLength(20);
  fireEvent.click(screen.getByText('Search missing'));
  expect(bindRowSync).toHaveBeenCalledTimes(20);
  expect(screen.queryAllByTestId(/^feed-add-comment-collapsed-/)).toHaveLength(0);
  expect(document.querySelectorAll('article')).toHaveLength(0);
  expect(getImageUrl).toHaveBeenCalledTimes(20);
});

it('finds the visible CreatedBy property label', async () => {
  fixture(1, true);
  expect(screen.getByTestId('attribution-cell-row-0-created-by').textContent).toContain('Alice');
  fireEvent.click(screen.getByText('Search Alice'));
  await act(async () => undefined);
  expect(screen.getByTestId('attribution-cell-row-0-created-by').textContent).toContain('Alice');
  expect(screen.getByTestId('feed-card-row-0').hidden).toBe(false);
});

it('preserves only active drafts while repeated searches release other cards', async () => {
  fixture(35);
  fireEvent.click(screen.getByTestId('feed-add-comment-collapsed-row-0'));
  fireEvent.change(screen.getByTestId('feed-add-comment-input-row-0'), { target: { value: 'Keep this draft' } });
  fireEvent.click(screen.getByText('Search missing'));
  expect(screen.getByTestId('feed-card-row-0').hidden).toBe(true);
  expect(document.querySelectorAll('article')).toHaveLength(1);
  fireEvent.click(screen.getByText('Clear search'));
  await waitFor(() => expect(screen.getByTestId('feed-card-row-0').hidden).toBe(false));
  expect((screen.getByTestId('feed-add-comment-input-row-0')).value).toBe('Keep this draft');
  fireEvent.click(screen.getByText('Search Alice'));
  expect(document.querySelectorAll('article')).toHaveLength(1);
});

describe('new posts arrive while somebody writes a comment in the last card', () => {
  const field = (id: string) => screen.getByTestId<HTMLTextAreaElement>(`feed-add-comment-input-${id}`);
  const openField = (id: string) => fireEvent.click(screen.getByTestId(`feed-add-comment-collapsed-${id}`));
  const cards = () => Array.from(document.querySelectorAll('article'));
  const shown = () => cards().filter((card) => !card.hidden).map((card) => card.dataset.rowId);
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `row-${from + i}`);

  it('its card stays at its place, also after the comment is sent', async () => {
    const { arrive } = fixture(25);

    openField('row-19');
    const input = field('row-19');

    fireEvent.change(input, { target: { value: 'Unsent' } });
    arrive('new-0', 'new-1', 'new-2');
    expect(shown()).toEqual(['new-2', 'new-1', 'new-0', ...range(0, 16), 'row-19']);
    expect(field('row-19')).toBe(input);
    expect(input.value).toBe('Unsent');
    expect(document.activeElement).toBe(input);
    expect(screen.getByText('Load more 7')).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByTestId('feed-add-comment-submit-row-19')); });
    expect(shown()).toContain('row-19');
    expect(screen.getByTestId('feed-comment-summary-row-19')).toBeTruthy();

    // It is shown once when the list gets longer.
    fireEvent.click(screen.getByText('Load more 7'));
    expect(shown()).toEqual(['new-2', 'new-1', 'new-0', ...range(0, 24)]);
  });

  it('its card stays before the first letter is typed', () => {
    const { arrive } = fixture(25);

    openField('row-19');
    const input = field('row-19');

    arrive('new-0');
    expect(field('row-19')).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it('the number of cards does not grow with the number of posts', () => {
    const { arrive } = fixture(25);

    openField('row-19');
    fireEvent.change(field('row-19'), { target: { value: 'Unsent' } });
    openField('row-18');
    arrive(...Array.from({ length: 30 }, (_, i) => `new-${i}`));
    // The 20 newest posts, the unsent comment and the field that has the focus.
    expect(cards()).toHaveLength(22);
    expect(shown().slice(-2)).toEqual(['row-18', 'row-19']);

    // Nothing was typed in row-18, so it goes when another card gets the focus.
    openField('new-29');
    expect(shown().slice(-2)).toEqual(['new-10', 'row-19']);
  });

  it('a search still hides its card', async () => {
    const { arrive } = fixture(25);

    openField('row-19');
    fireEvent.change(field('row-19'), { target: { value: 'Unsent' } });
    arrive('new-0');
    fireEvent.click(screen.getByText('Search missing'));
    expect(shown()).toEqual([]);
    fireEvent.click(screen.getByText('Clear search'));
    await waitFor(() => expect(shown()).toContain('row-19'));
    expect(field('row-19').value).toBe('Unsent');
  });
});

it('holds the view of its widget from the first unsent comment to the last one', async () => {
  const release = jest.fn();
  const holdView = jest.fn(() => release);
  const type = (id: string) => {
    fireEvent.click(screen.getByTestId(`feed-add-comment-collapsed-${id}`));
    fireEvent.change(screen.getByTestId(`feed-add-comment-input-${id}`), { target: { value: 'Unsent' } });
  };

  const send = (id: string) =>
    act(async () => {
      fireEvent.click(screen.getByTestId(`feed-add-comment-submit-${id}`));
    });

  fixture(3, false, holdView);
  expect(holdView).not.toHaveBeenCalled();
  type('row-0');
  type('row-1');
  await send('row-0');
  expect(holdView).toHaveBeenCalledTimes(1);
  expect(release).not.toHaveBeenCalled();
  await send('row-1');
  expect(release).toHaveBeenCalledTimes(1);
});
