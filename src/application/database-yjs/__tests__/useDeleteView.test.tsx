import { expect } from '@jest/globals';
import { act, renderHook, waitFor } from '@testing-library/react';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState, useDeleteView, useUpdateDatabaseView } from '@/application/database-yjs';
import { DASHBOARD_LAYOUT_KEY } from '@/application/database-yjs/dashboard.type';
import { DATABASE_VIEW_LAYOUT_TO_VIEW_LAYOUT } from '@/application/database-yjs/database-view-doc-ops';
import { getOrCreateDatabaseHistoryManager, runDatabaseAction } from '@/application/database-yjs/history';
import { patchFormShare } from '@/application/services/js-services/http/form-share-api';
import { DatabaseViewLayout, UpdatePagePayload, View, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { Log } from '@/utils/log';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));
jest.mock('@/application/services/js-services/http/form-share-api', () => ({ patchFormShare: jest.fn() }));

function createDatabaseDoc(viewId: string): YDoc {
  const doc = new Y.Doc() as unknown as YDoc;
  const sharedRoot = doc.getMap(YjsEditorKey.data_section);
  const database = new Y.Map<unknown>();
  const views = new Y.Map<unknown>();

  views.set(viewId, new Y.Map<unknown>());
  database.set(YjsDatabaseKey.views, views);
  sharedRoot.set(YjsEditorKey.database, database);

  return doc;
}

function getViewsMap(doc: YDoc): Y.Map<unknown> {
  const sharedRoot = doc.getMap(YjsEditorKey.data_section);
  const database = sharedRoot.get(YjsEditorKey.database) as Y.Map<unknown>;

  return database.get(YjsDatabaseKey.views) as Y.Map<unknown>;
}

function createContextValue(databaseDoc: YDoc, deletePage: DatabaseContextState['deletePage']): DatabaseContextState {
  return {
    readOnly: false,
    databaseDoc,
    databasePageId: 'database-page-id',
    activeViewId: 'active-view-id',
    rowMap: {},
    workspaceId: 'workspace-id',
    deletePage,
  };
}

function prepareRedo(databaseDoc: YDoc) {
  const sharedRoot = databaseDoc.getMap(YjsEditorKey.data_section);
  const database = sharedRoot.get(YjsEditorKey.database) as Y.Map<unknown>;
  const manager = getOrCreateDatabaseHistoryManager(databaseDoc);

  runDatabaseAction(databaseDoc, { type: 'database.test-marker' }, () => {
    database.set('history-marker', true);
  });
  manager.undo();
  expect(manager.canRedo()).toBe(true);
  return { database, manager };
}

describe('useDeleteView', () => {
  it('proceeds with Yjs deletion when deletePage fails with broken space ancestry', async () => {
    const viewId = 'view-broken-ancestry';
    const databaseDoc = createDatabaseDoc(viewId);
    // Matches the actual server error: AppError::Internal (code 1017) with
    // "unable to find space correponds to {view_id}" message.
    const deletePage = jest.fn().mockRejectedValue({
      code: 1017,
      message: `unable to find space correponds to ${viewId} when deleting snapshot [/api/workspace/ws/page-view/${viewId}/move-to-trash]`,
    });
    const contextValue = createContextValue(databaseDoc, deletePage);
    const { database, manager } = prepareRedo(databaseDoc);
    const { result } = renderHook(() => useDeleteView(), {
      wrapper: ({ children }) => <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>,
    });

    await act(async () => {
      await result.current(viewId);
    });

    expect(deletePage).toHaveBeenCalledWith(viewId);
    expect(getViewsMap(databaseDoc).has(viewId)).toBe(false);
    expect(manager.canUndo()).toBe(false);
    expect(manager.canRedo()).toBe(true);
    void act(() => manager.redo());
    expect(database.get('history-marker')).toBe(true);
    expect(getViewsMap(databaseDoc).has(viewId)).toBe(false);
  });

  it('proceeds with Yjs deletion even when deletePage fails with other errors', async () => {
    const viewId = 'view-other-error';
    const databaseDoc = createDatabaseDoc(viewId);
    const deletePage = jest.fn().mockRejectedValue({
      code: 1012,
      message: 'user is not allowed to delete this view',
    });
    const contextValue = createContextValue(databaseDoc, deletePage);
    const { result } = renderHook(() => useDeleteView(), {
      wrapper: ({ children }) => <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>,
    });

    await act(async () => {
      await result.current(viewId);
    });

    expect(deletePage).toHaveBeenCalledWith(viewId);
    expect(getViewsMap(databaseDoc).has(viewId)).toBe(false);
    expect(getOrCreateDatabaseHistoryManager(databaseDoc).canUndo()).toBe(false);
  });
});

describe('deleting a dashboard tab', () => {
  interface StoredView {
    layout: DatabaseViewLayout;
    owner?: string;
    /** The views its widgets show, each with its database. */
    widgets?: [viewId: string, databaseId: string][];
    /** The grid that shows the answers of a Form. */
    responses?: string;
  }

  const { Grid, Board, Form, Dashboard } = DatabaseViewLayout;
  const refusal = (code: number) => Object.assign(new Error('Refused'), { code });

  /** Two databases with these views, a folder that knows them all, and the tab bar of "projects". */
  function setup(projects: Record<string, StoredView>, tasks: Record<string, StoredView> = {}) {
    const folder = new Map<string, View>();
    const createDoc = (databaseId: string, stored: Record<string, StoredView>) => {
      const doc = new Y.Doc({ guid: databaseId }) as unknown as YDoc;
      const database = new Y.Map<unknown>();
      const views = new Y.Map<unknown>();

      database.set(YjsDatabaseKey.id, databaseId);
      database.set(YjsDatabaseKey.views, views);
      doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
      Object.entries(stored).forEach(([viewId, { layout, owner, widgets, responses }]) => {
        const view = new Y.Map<unknown>();
        const settings = new Y.Map<unknown>();

        view.set(YjsDatabaseKey.id, viewId);
        view.set(YjsDatabaseKey.layout, layout);
        if (owner) view.set(YjsDatabaseKey.dashboard_owner, owner);
        if (widgets) {
          const setting = new Y.Map<unknown>();

          setting.set(YjsDatabaseKey.dashboard_rows, [{
            id: 'row', height: 360,
            widgets: widgets.map(([view_id, database_id], index) => ({ id: `w${index}`, view_id, database_id, width: 6 })),
          }]);
          settings.set(DASHBOARD_LAYOUT_KEY, setting);
        }

        view.set(YjsDatabaseKey.layout_settings, settings);
        views.set(viewId, view);
        folder.set(viewId, {
          view_id: viewId, name: viewId, parent_view_id: `${databaseId}-page`,
          layout: DATABASE_VIEW_LAYOUT_TO_VIEW_LAYOUT[layout],
          extra: { database_id: databaseId, dashboard_owner: owner, form_responses_view_id: responses },
        } as unknown as View);
      });
      return doc;
    };

    const docs: Record<string, YDoc> = { projects: createDoc('projects', projects), tasks: createDoc('tasks', tasks) };
    const deletePage = jest.fn(async (viewId: string) => {
      folder.delete(viewId);
    });
    const contextValue: DatabaseContextState = {
      ...createContextValue(docs.projects, deletePage),
      loadViewMeta: jest.fn(async (viewId: string) => {
        const view = folder.get(viewId);

        if (!view) throw refusal(-2);
        return view;
      }) as DatabaseContextState['loadViewMeta'],
      loadView: jest.fn(async (_viewId, _isSubDocument, _loadAwareness, options) =>
        docs[options?.databaseId ?? '']) as DatabaseContextState['loadView'],
      updatePage: jest.fn(async (viewId: string, { extra }: UpdatePagePayload) => {
        folder.set(viewId, { ...folder.get(viewId)!, extra: extra as View['extra'] });
      }),
    };
    const { result } = renderHook(() => useDeleteView(), {
      wrapper: ({ children }) => <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>,
    });

    return {
      deleteTab: (viewId: string) => act(() => result.current(viewId)),
      deletePage,
      /** What is left in both databases, and in the folder. */
      viewsLeft: () => [...getViewsMap(docs.projects).keys(), ...getViewsMap(docs.tasks).keys()].sort(),
      pagesLeft: () => Array.from(folder.keys()).sort(),
      contextValue,
    };
  }

  beforeEach(() => {
    jest.spyOn(Log, 'warn').mockImplementation(() => undefined);
    jest.mocked(patchFormShare).mockReset().mockResolvedValue(null);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('deletes the views that belong to it, with the answers of its Forms', async () => {
    const { deleteTab, deletePage, viewsLeft, pagesLeft } = setup({
      table: { layout: Grid },
      dashboard: { layout: Dashboard, widgets: [['table', 'projects'], ['board', 'projects'], ['form', 'projects']] },
      board: { layout: Board, owner: 'dashboard' },
      answers: { layout: Grid, owner: 'dashboard' },
      form: { layout: Form, owner: 'dashboard', responses: 'answers' },
      // Its widget was removed a moment ago.
      removed: { layout: Grid, owner: 'dashboard' },
    });

    await deleteTab('dashboard');

    expect(deletePage.mock.calls[0]).toEqual(['dashboard']);
    await waitFor(() => expect(viewsLeft()).toEqual(['table']));
    await waitFor(() => expect(pagesLeft()).toEqual(['table']));
    // The link of the Form ends with the Form.
    expect(patchFormShare).not.toHaveBeenCalled();
  });

  it('keeps its views in other databases, because the dashboard of a copied page may show them', async () => {
    const { deleteTab, deletePage, viewsLeft, pagesLeft, contextValue } = setup({
      dashboard: { layout: Dashboard, widgets: [['task-board', 'tasks'], ['task-form', 'tasks'], ['own', 'projects']] },
      own: { layout: Board, owner: 'dashboard' },
    }, {
      tasks: { layout: Grid },
      'task-board': { layout: Board, owner: 'dashboard' },
      'task-answers': { layout: Grid, owner: 'dashboard' },
      'task-form': { layout: Form, owner: 'dashboard', responses: 'task-answers' },
      'task-dashboard': { layout: Dashboard, widgets: [['task-board', 'tasks']] },
    });

    await deleteTab('dashboard');
    await waitFor(() => expect(viewsLeft()).not.toContain('own'));
    // Other databases came after its own one.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));

    expect(viewsLeft()).toEqual(['task-answers', 'task-board', 'task-dashboard', 'task-form', 'tasks']);
    expect(pagesLeft()).toEqual(viewsLeft());
    expect(deletePage.mock.calls).toEqual([['dashboard'], ['own']]);
    // Nobody else becomes their owner either: they would be deleted with that dashboard.
    expect(contextValue.updatePage).not.toHaveBeenCalled();
    expect(contextValue.loadView).not.toHaveBeenCalled();
    // The Form stays, but no longer takes answers.
    expect(jest.mocked(patchFormShare).mock.calls).toEqual([['workspace-id', 'tasks', 'task-form', { tier: 'closed' }]]);
  });

  it('keeps ordinary tabs, the views of another dashboard, and a view that another dashboard shows too', async () => {
    const { deleteTab, viewsLeft, pagesLeft } = setup({
      dashboard: { layout: Dashboard, widgets: [['table', 'projects'], ['other-board', 'projects'], ['both', 'projects'], ['own', 'projects'], ['tasks', 'tasks']] },
      other: { layout: Dashboard, widgets: [['other-board', 'projects'], ['both', 'projects']] },
      table: { layout: Grid },
      'other-board': { layout: Board, owner: 'other' },
      both: { layout: Board, owner: 'dashboard' },
      own: { layout: Board, owner: 'dashboard' },
    }, { tasks: { layout: Grid } });

    await deleteTab('dashboard');

    await waitFor(() => expect(viewsLeft()).not.toContain('own'));
    expect(viewsLeft()).toEqual(['both', 'other', 'other-board', 'table', 'tasks']);
    expect(pagesLeft()).toEqual(['both', 'other', 'other-board', 'table', 'tasks']);
  });

  it('deletes the views that two dashboards showed with the second one', async () => {
    const shared: [string, string][] = [['both', 'projects'], ['form', 'projects']];
    const { deleteTab, viewsLeft, pagesLeft } = setup({
      table: { layout: Grid },
      dashboard: { layout: Dashboard, widgets: [...shared, ['own', 'projects']] },
      second: { layout: Dashboard, widgets: shared },
      both: { layout: Board, owner: 'dashboard' },
      answers: { layout: Grid, owner: 'dashboard' },
      form: { layout: Form, owner: 'dashboard', responses: 'answers' },
      own: { layout: Grid, owner: 'dashboard' },
    });

    await deleteTab('dashboard');
    await waitFor(() => expect(viewsLeft()).toEqual(['answers', 'both', 'form', 'second', 'table']));

    await deleteTab('second');
    await waitFor(() => expect(viewsLeft()).toEqual(['table']));
    expect(pagesLeft()).toEqual(['table']);
  });

  it('keeps the answers of a Form that another dashboard shows too, also when the folder cannot be read', async () => {
    const { deleteTab, viewsLeft, contextValue } = setup({
      dashboard: { layout: Dashboard, widgets: [['form', 'projects'], ['own', 'projects']] },
      second: { layout: Dashboard, widgets: [['form', 'projects']] },
      answers: { layout: Grid, owner: 'dashboard' },
      form: { layout: Form, owner: 'dashboard', responses: 'answers' },
      own: { layout: Board, owner: 'dashboard' },
    });
    const loadPage = jest.mocked(contextValue.loadViewMeta!).getMockImplementation()!;
    let hasAskedForAnswers = false;

    jest.mocked(contextValue.loadViewMeta!).mockImplementation(async (viewId, ...rest) => {
      hasAskedForAnswers ||= viewId === 'answers';
      if (viewId === 'form') throw refusal(1017);
      return loadPage(viewId, ...rest);
    });
    await deleteTab('dashboard');

    await waitFor(() => expect(hasAskedForAnswers).toBe(true));
    await waitFor(() => expect(viewsLeft()).toEqual(['answers', 'form', 'second']));
  });

  it('does not wait for the views, and deletes the others when the server refuses one', async () => {
    const { deleteTab, deletePage, viewsLeft } = setup({
      table: { layout: Grid },
      dashboard: { layout: Dashboard, widgets: [['board', 'projects'], ['second-board', 'projects']] },
      board: { layout: Board, owner: 'dashboard' },
      'second-board': { layout: Board, owner: 'dashboard' },
    });
    let answer: () => void = () => undefined;

    // The server takes its time, and refuses the first view.
    deletePage.mockImplementation(async (viewId) => {
      if (viewId === 'dashboard') return;
      await new Promise<void>((resolve) => { answer = resolve; });
      if (viewId === 'board') throw refusal(1012);
    });

    await deleteTab('dashboard');
    expect(viewsLeft()).toEqual(['board', 'second-board', 'table']);

    await waitFor(() => {
      answer();
      expect(viewsLeft()).toEqual(['table']);
    });
    expect(deletePage.mock.calls).toEqual([['dashboard'], ['board'], ['second-board']]);
  });
});

describe('useUpdateDatabaseView', () => {
  it('updates the local Yjs tab name without adding database history', async () => {
    const viewId = 'view-to-rename';
    const databaseDoc = createDatabaseDoc(viewId);
    const updatePage = jest.fn().mockResolvedValue(undefined);
    const { database, manager } = prepareRedo(databaseDoc);
    const contextValue: DatabaseContextState = {
      ...createContextValue(databaseDoc, undefined),
      updatePage,
    };
    const { result } = renderHook(() => useUpdateDatabaseView(), {
      wrapper: ({ children }) => <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>,
    });

    await act(async () => {
      await result.current(viewId, { name: 'Renamed view' });
    });

    expect(updatePage).toHaveBeenCalledWith(viewId, { name: 'Renamed view' });
    expect((getViewsMap(databaseDoc).get(viewId) as Y.Map<unknown>).get(YjsDatabaseKey.name)).toBe('Renamed view');
    expect(manager.canUndo()).toBe(false);
    expect(manager.canRedo()).toBe(true);
    void act(() => manager.redo());
    expect(database.get('history-marker')).toBe(true);
    expect((getViewsMap(databaseDoc).get(viewId) as Y.Map<unknown>).get(YjsDatabaseKey.name)).toBe('Renamed view');
  });

  it('preserves an explicitly empty view name', async () => {
    const viewId = 'empty-name-view';
    const databaseDoc = createDatabaseDoc(viewId);
    const view = getViewsMap(databaseDoc).get(viewId) as Y.Map<unknown>;

    view.set(YjsDatabaseKey.name, 'Previous name');
    const updatePage = jest.fn().mockResolvedValue(undefined);
    const contextValue: DatabaseContextState = {
      ...createContextValue(databaseDoc, undefined),
      updatePage,
    };
    const { result } = renderHook(() => useUpdateDatabaseView(), {
      wrapper: ({ children }) => <DatabaseContext.Provider value={contextValue}>{children}</DatabaseContext.Provider>,
    });

    await act(async () => {
      await result.current(viewId, { name: '' });
    });

    expect(updatePage).toHaveBeenCalledWith(viewId, { name: '' });
    expect(view.get(YjsDatabaseKey.name)).toBe('');
  });
});
