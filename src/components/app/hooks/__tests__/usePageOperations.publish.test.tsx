import { act, renderHook, waitFor } from '@testing-library/react';

import { PageService, PublishService, ViewService } from '@/application/services/domains';
import { clearPublishViewInfoCache } from '@/application/services/js-services/cached-api';
import { handleAPIError } from '@/application/services/js-services/http/core';
import { publishCollabs } from '@/application/services/js-services/http/publish-api';
import { gatherDatabasePublishData } from '@/application/services/js-services/publish-database-data';
import { View, ViewLayout, CreateSpaceWithInitialPagePayload } from '@/application/types';
import { AuthInternalContext, AuthInternalContextType } from '@/components/app/contexts/AuthInternalContext';

import { usePageOperations } from '../usePageOperations';

import type { MutableRefObject } from 'react';

jest.mock('@/application/services/domains', () => ({
  BillingService: {},
  FileService: {},
  PageService: {
    add: jest.fn(),
    createSpaceWithInitialPage: jest.fn(),
    moveToTrash: jest.fn(),
  },
  PublishService: {
    publish: jest.fn(),
    unpublish: jest.fn(),
    updateConfig: jest.fn(),
  },
  ViewService: {
    invalidateDatabaseCatalog: jest.fn(),
    invalidateCache: jest.fn(),
    refreshWorkspaceDatabaseCatalog: jest.fn(),
  },
}));

jest.mock('@/application/services/js-services/cached-api', () => ({
  clearPublishViewInfoCache: jest.fn(),
}));

jest.mock('@/application/services/js-services/publish-database-data', () => ({
  gatherDatabasePublishData: jest.fn(async () => new Uint8Array([1, 2, 3])),
}));

jest.mock('@/application/services/js-services/http/publish-api', () => ({
  publishCollabs: jest.fn(async () => undefined),
}));

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

function createView(overrides: Partial<View>): View {
  return {
    view_id: 'view-id',
    name: 'View',
    icon: null,
    layout: ViewLayout.Document,
    extra: { is_space: false },
    children: [],
    is_published: false,
    is_private: false,
    ...overrides,
  };
}

function deferredPublish() {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

function renderUsePageOperations(options?: {
  auth?: AuthInternalContextType;
  outlineRef?: MutableRefObject<View[] | undefined>;
  loadOutline?: (workspaceId: string, force?: boolean) => Promise<void>;
  getDatabaseIdForViewId?: (viewId: string) => Promise<string | null | undefined>;
  ensureViewVisibleInOutline?: (id: string) => Promise<string[]>;
  flushAllSync?: () => Promise<boolean>;
  syncAllToServer?: (workspaceId: string) => Promise<void>;
}) {
  const workspaceId = 'workspace-id';
  const authContextValue: AuthInternalContextType = options?.auth ?? {
    currentWorkspaceId: workspaceId,
    isAuthenticated: true,
    onChangeWorkspace: () => Promise.resolve(),
  };
  const loadOutline = jest.fn(options?.loadOutline ?? (async () => undefined));
  const outlineRef = options?.outlineRef ?? { current: undefined };

  const rendered = renderHook(
    () =>
      usePageOperations({
        outlineRef,
        loadOutline,
        getDatabaseIdForViewId: options?.getDatabaseIdForViewId,
        flushAllSync: options?.flushAllSync,
        syncAllToServer: options?.syncAllToServer,
        ensureViewVisibleInOutline: options?.ensureViewVisibleInOutline,
      }),
    {
      wrapper: ({ children }) => (
        <AuthInternalContext.Provider value={authContextValue}>{children}</AuthInternalContext.Provider>
      ),
    }
  );

  return {
    ...rendered,
    loadOutline,
    workspaceId,
  };
}

describe('usePageOperations publish', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(PublishService.publish).mockResolvedValue(undefined);
  });

  it('flushes document state before server-side publishing', async () => {
    const calls: string[] = [];
    const flushAllSync = jest.fn(async () => {
      calls.push('flush');
      return true;
    });
    const syncAllToServer = jest.fn(async () => {
      calls.push('sync');
    });

    jest.mocked(PublishService.publish).mockImplementation(async () => {
      calls.push('publish');
    });

    const { result, workspaceId } = renderUsePageOperations({ flushAllSync, syncAllToServer });

    await act(async () => {
      await result.current.publish(createView({ view_id: 'document-view-id' }));
    });

    expect(flushAllSync).toHaveBeenCalledTimes(1);
    expect(syncAllToServer).not.toHaveBeenCalled();
    expect(PublishService.publish).toHaveBeenCalledWith(workspaceId, 'document-view-id', {
      publish_name: undefined,
      visible_database_view_ids: undefined,
    });
    expect(calls).toEqual(['flush', 'publish']);
  });

  it('passes explicit configuration to document publishing', async () => {
    const { result, workspaceId } = renderUsePageOperations();

    await act(async () => {
      await result.current.publish(createView({ view_id: 'document-view-id' }), undefined, undefined, {
        comments_enabled: false,
        duplicate_enabled: false,
      });
    });

    expect(PublishService.publish).toHaveBeenCalledWith(workspaceId, 'document-view-id', {
      publish_name: undefined,
      visible_database_view_ids: undefined,
      comments_enabled: false,
      duplicate_enabled: false,
    });
  });

  it('uses full HTTP sync when the document outbox does not drain', async () => {
    const flushAllSync = jest.fn(async () => false);
    const syncAllToServer = jest.fn(async () => undefined);
    const { result, workspaceId } = renderUsePageOperations({ flushAllSync, syncAllToServer });

    await act(async () => {
      await result.current.publish(createView({ view_id: 'document-view-id' }));
    });

    expect(flushAllSync).toHaveBeenCalledTimes(1);
    expect(syncAllToServer).toHaveBeenCalledWith(workspaceId);
    expect(PublishService.publish).toHaveBeenCalledTimes(1);
  });

  it('shares an in-flight publish for the same page until the operation finishes', async () => {
    const pendingPublish = deferredPublish();

    jest.mocked(PublishService.publish).mockReturnValue(pendingPublish.promise);
    const { result, loadOutline } = renderUsePageOperations();
    const view = createView({ view_id: 'document-view-id' });
    const firstPublish = result.current.publish(view);
    const repeatedPublish = result.current.publish(view);

    try {
      await act(async () => {
        await Promise.resolve();
      });

      expect(PublishService.publish).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => {
        pendingPublish.resolve();
        await Promise.all([firstPublish, repeatedPublish]);
      });
    }

    expect(loadOutline).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.publish(view);
    });

    expect(PublishService.publish).toHaveBeenCalledTimes(2);
  });

  it('waits for each publish request to finish before starting its retry delay', async () => {
    jest.useFakeTimers();
    const firstAttempt = deferredPublish();
    const retryAttempt = deferredPublish();

    jest
      .mocked(PublishService.publish)
      .mockReturnValueOnce(firstAttempt.promise)
      .mockReturnValueOnce(retryAttempt.promise);

    const { result } = renderUsePageOperations();
    const publishPromise = result.current.publish(createView({ view_id: 'document-view-id' }));

    try {
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30000);
      });
      expect(PublishService.publish).toHaveBeenCalledTimes(1);

      await act(async () => {
        firstAttempt.reject({ code: -2, message: 'Record not found: view is not projected yet' });
        await jest.advanceTimersByTimeAsync(249);
      });
      expect(PublishService.publish).toHaveBeenCalledTimes(1);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1);
      });
      expect(PublishService.publish).toHaveBeenCalledTimes(2);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(30000);
      });
      expect(PublishService.publish).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => {
        firstAttempt.resolve();
        retryAttempt.resolve();
        await jest.runAllTimersAsync();
        await publishPromise;
      });
      jest.useRealTimers();
    }
  });

  it.each([
    undefined,
    { schema_version: 1, reason: 'CONTENT_NOT_FOUND', message: 'This page is still syncing.', locale: 'en' },
  ])('retries document publishing after presentation normalizes a pending projection error: %j', async (user_error) => {
    jest.useFakeTimers();

    const syncAllToServer = jest.fn(async () => undefined);

    jest
      .mocked(PublishService.publish)
      .mockRejectedValueOnce(handleAPIError({ code: -2, message: 'Record not found: view is not projected yet', user_error }))
      .mockResolvedValueOnce(undefined);

    try {
      const { result, workspaceId } = renderUsePageOperations({ syncAllToServer });

      await act(async () => {
        const publishPromise = result.current.publish(createView({ view_id: 'document-view-id' }));

        await jest.advanceTimersByTimeAsync(250);
        await publishPromise;
      });

      expect(PublishService.publish).toHaveBeenCalledTimes(2);
      expect(syncAllToServer).toHaveBeenCalledTimes(1);
      expect(syncAllToServer).toHaveBeenCalledWith(workspaceId);
    } finally {
      jest.useRealTimers();
    }
  });

  it('reuses the same full sync across repeated folder projection retries', async () => {
    jest.useFakeTimers();
    const syncAllToServer = jest.fn(async () => undefined);

    jest
      .mocked(PublishService.publish)
      .mockRejectedValueOnce({ code: -2, message: 'Record not exist in db' })
      .mockRejectedValueOnce({ code: -2, message: 'Record not exist in db' })
      .mockResolvedValueOnce(undefined);

    try {
      const { result } = renderUsePageOperations({ syncAllToServer });

      await act(async () => {
        const publishPromise = result.current.publish(createView({ view_id: 'document-view-id' }));

        await jest.advanceTimersByTimeAsync(750);
        await publishPromise;
      });

      expect(PublishService.publish).toHaveBeenCalledTimes(3);
      expect(syncAllToServer).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does not retry non-projection publish failures', async () => {
    const publishError = { code: -3, message: 'Not enough permissions' };

    jest.mocked(PublishService.publish).mockRejectedValueOnce(publishError);
    const { result } = renderUsePageOperations();

    await act(async () => {
      await expect(result.current.publish(createView({ view_id: 'document-view-id' }))).rejects.toBe(publishError);
    });

    expect(PublishService.publish).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.publish(createView({ view_id: 'document-view-id' }));
    });

    expect(PublishService.publish).toHaveBeenCalledTimes(2);
  });

  it('resolves canonical database id before publishing legacy database views', async () => {
    const viewId = 'grid-view-id';
    const databaseId = 'canonical-database-id';
    const getDatabaseIdForViewId = jest.fn(async () => databaseId);
    const { result } = renderUsePageOperations({ getDatabaseIdForViewId });

    await act(async () => {
      await result.current.publish(
        createView({
          view_id: viewId,
          name: 'Legacy Grid',
          layout: ViewLayout.Grid,
          extra: { is_space: false },
        })
      );
    });

    expect(getDatabaseIdForViewId).toHaveBeenCalledWith(viewId);
    expect(gatherDatabasePublishData).toHaveBeenCalledWith(viewId, undefined, databaseId);
    expect(publishCollabs).toHaveBeenCalledTimes(1);
    expect(clearPublishViewInfoCache).toHaveBeenCalledWith(viewId);
    expect(PublishService.publish).not.toHaveBeenCalled();
  });

  it('uses database id from view metadata without workspace mapping lookup', async () => {
    const viewId = 'grid-view-id';
    const databaseId = 'metadata-database-id';
    const getDatabaseIdForViewId = jest.fn(async () => 'mapping-database-id');
    const { result } = renderUsePageOperations({ getDatabaseIdForViewId });

    await act(async () => {
      await result.current.publish(
        createView({
          view_id: viewId,
          name: 'Grid',
          layout: ViewLayout.Grid,
          extra: { is_space: false, database_id: databaseId },
        })
      );
    });

    expect(getDatabaseIdForViewId).not.toHaveBeenCalled();
    expect(gatherDatabasePublishData).toHaveBeenCalledWith(viewId, undefined, databaseId);
  });

  it('publishes database content and explicit settings in one request', async () => {
    const viewId = 'grid-view-id';
    const { result, workspaceId } = renderUsePageOperations();

    await act(async () => {
      await result.current.publish(
        createView({
          view_id: viewId,
          name: 'Grid',
          layout: ViewLayout.Grid,
          extra: { is_space: false, database_id: 'database-id' },
        }),
        undefined,
        undefined,
        { comments_enabled: false, duplicate_enabled: false }
      );
    });

    expect(publishCollabs).toHaveBeenCalledWith(workspaceId, [
      expect.objectContaining({
        meta: expect.objectContaining({
          view_id: viewId,
          publish_name: 'Grid-grid-vie',
          use_default_publish_name: true,
          config: { comments_enabled: false, duplicate_enabled: false },
        }),
      }),
    ]);
    expect(PublishService.updateConfig).not.toHaveBeenCalled();
  });

  it.each([
    [' Project  - Roadmap! ', 'Project-Roadmap'],
    ['🌱', 'untitled'],
    ['A'.repeat(50), 'A'.repeat(40)],
  ])('recreates the previous database address for "%s" when the unpublished view has no saved name', async (name, slug) => {
    const { result } = renderUsePageOperations();
    const view = createView({
      view_id: '7606c233-07c2-49eb-8b22-14dab887ce63',
      name,
      layout: ViewLayout.Grid,
      extra: { database_id: 'database-id' },
    });

    await act(async () => {
      await result.current.publish(view);
    });

    const [{ meta }] = jest.mocked(publishCollabs).mock.calls[0][1];

    expect(meta.publish_name).toBe(`${slug}-7606c233`);
    expect(meta.use_default_publish_name).toBe(true);
  });

  it.each([
    { requested: undefined, expected: 'existing-address', automatic: true },
    { requested: 'Chosen_名前', expected: 'Chosen_名前', automatic: undefined },
  ])('keeps a usable link for legacy servers when publishing with $requested', async ({
    requested,
    expected,
    automatic,
  }) => {
    const { result } = renderUsePageOperations();
    const view = createView({
      view_id: '7606c233-07c2-49eb-8b22-14dab887ce63',
      name: 'A renamed page',
      publish_name: 'existing-address',
      layout: ViewLayout.Grid,
      extra: { is_space: false, database_id: 'database-id' },
    });

    await act(async () => {
      await result.current.publish(view, requested);
    });

    const [{ meta, data }] = jest.mocked(publishCollabs).mock.calls[0][1];

    expect(meta.publish_name).toBe(expected);
    expect(meta.use_default_publish_name).toBe(automatic);
    expect(meta.metadata.view.name).toBe(view.name);
    expect(data).toEqual(new Uint8Array([1, 2, 3]));
    expect(view.publish_name).toBe('existing-address');
  });

  it('publishes Chart views through the client-side database endpoint', async () => {
    const viewId = 'chart-view-id';
    const databaseId = 'chart-database-id';
    const { result } = renderUsePageOperations();

    await act(async () => {
      await result.current.publish(
        createView({
          view_id: viewId,
          name: 'Chart',
          layout: ViewLayout.Chart,
          extra: { is_space: false, database_id: databaseId },
        })
      );
    });

    expect(gatherDatabasePublishData).toHaveBeenCalledWith(viewId, undefined, databaseId);
    expect(publishCollabs).toHaveBeenCalledTimes(1);
    expect(PublishService.publish).not.toHaveBeenCalled();
  });

  it('publishes metadata for visible database views under a database container', async () => {
    const containerViewId = 'database-container-id';
    const gridViewId = 'grid-view-id';
    const boardViewId = 'board-view-id';
    const calendarViewId = 'calendar-view-id';
    const databaseId = 'database-id';
    const gridView = createView({
      view_id: gridViewId,
      name: 'Grid',
      layout: ViewLayout.Grid,
      extra: { is_space: false, database_id: databaseId },
    });
    const boardView = createView({
      view_id: boardViewId,
      name: 'Board',
      layout: ViewLayout.Board,
      extra: { is_space: false, database_id: databaseId },
    });
    const calendarView = createView({
      view_id: calendarViewId,
      name: 'Calendar',
      layout: ViewLayout.Calendar,
      extra: { is_space: false, database_id: databaseId },
    });
    const containerView = createView({
      view_id: containerViewId,
      name: 'Publish database',
      layout: ViewLayout.Grid,
      extra: { is_space: false, database_id: databaseId, is_database_container: true },
      children: [gridView, boardView, calendarView],
    });
    const { result, workspaceId } = renderUsePageOperations();

    await act(async () => {
      await result.current.publish(containerView, undefined, [containerViewId, calendarViewId, boardViewId, gridViewId]);
    });

    expect(gatherDatabasePublishData).toHaveBeenCalledWith(
      containerViewId,
      [containerViewId, gridViewId, boardViewId, calendarViewId],
      databaseId
    );
    expect(publishCollabs).toHaveBeenCalledWith(workspaceId, [
      expect.objectContaining({
        meta: expect.objectContaining({
          view_id: containerViewId,
          metadata: expect.objectContaining({
            child_views: [
              expect.objectContaining({
                view_id: gridViewId,
                name: 'Grid',
                layout: ViewLayout.Grid,
              }),
              expect.objectContaining({
                view_id: boardViewId,
                name: 'Board',
                layout: ViewLayout.Board,
              }),
              expect.objectContaining({
                view_id: calendarViewId,
                name: 'Calendar',
                layout: ViewLayout.Calendar,
              }),
            ],
          }),
        }),
      }),
    ]);
  });

  it('publishes a database child view using its container view order', async () => {
    const databaseId = 'database-id';
    const gridView = createView({
      view_id: 'grid-view-id',
      name: 'Grid',
      layout: ViewLayout.Grid,
      extra: { is_space: false, database_id: databaseId },
    });
    const boardView = createView({
      view_id: 'board-view-id',
      name: 'Board',
      layout: ViewLayout.Board,
      extra: { is_space: false, database_id: databaseId },
    });
    const calendarView = createView({
      view_id: 'calendar-view-id',
      name: 'Calendar',
      layout: ViewLayout.Calendar,
      extra: { is_space: false, database_id: databaseId },
    });
    const containerView = createView({
      view_id: 'database-container-id',
      name: 'Publish database',
      layout: ViewLayout.Grid,
      extra: { is_space: false, database_id: databaseId, is_database_container: true },
      children: [gridView, boardView, calendarView],
    });
    const spaceView = createView({
      view_id: 'space-id',
      name: 'General',
      extra: { is_space: true },
      children: [containerView],
    });
    const { result } = renderUsePageOperations({ outlineRef: { current: [spaceView] } });

    await act(async () => {
      await result.current.publish(boardView, undefined, [calendarView.view_id, boardView.view_id, gridView.view_id]);
    });

    expect(gatherDatabasePublishData).toHaveBeenCalledWith(
      boardView.view_id,
      [gridView.view_id, boardView.view_id, calendarView.view_id],
      databaseId
    );
  });
});

describe('usePageOperations addPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('refuses default creation without an outline owner before any mutation', async () => {
    const { result } = renderUsePageOperations();

    await expect(result.current.addPage('parent', { layout: ViewLayout.Document })).rejects.toThrow('navigation');
    expect(PageService.add).not.toHaveBeenCalled();
  });

  it('waits for current sidebar membership before completing a default creation', async () => {
    const outlineRef: MutableRefObject<View[] | undefined> = { current: [] };
    const held = deferredPublish();
    const ensureVisible = jest.fn(async () => {
      await held.promise;
      outlineRef.current = [createView({ view_id: 'created' })];
      return ['created'];
    });

    jest.mocked(PageService.add).mockImplementationOnce(async (_workspace, _parent, _payload, activation) => {
      await activation?.activate?.({ view_id: 'created' });
      return { view_id: 'created' };
    });
    const { result, loadOutline } = renderUsePageOperations({ outlineRef, ensureViewVisibleInOutline: ensureVisible });
    let completed = false;
    const creation = result.current.addPage('parent', { layout: ViewLayout.Document }).then(() => { completed = true; });

    await waitFor(() => expect(ensureVisible).toHaveBeenCalledWith('created'));
    expect(completed).toBe(false);
    await act(async () => { held.resolve(); await creation; });
    expect(completed).toBe(true);
    expect(loadOutline).not.toHaveBeenCalled();
  });

  it('retains failure when a navigation response does not install the created page', async () => {
    jest.mocked(PageService.add).mockImplementationOnce(async (_workspace, _parent, _payload, activation) => {
      await activation?.activate?.({ view_id: 'created' });
      return { view_id: 'created' };
    });
    const { result } = renderUsePageOperations({ ensureViewVisibleInOutline: async () => [] });

    await expect(result.current.addPage('parent', { layout: ViewLayout.Document })).rejects.toThrow('navigation');
  });

  it('does not refresh the sidebar outline when creation fails', async () => {
    const createError = new Error('create failed');

    jest.mocked(PageService.add).mockRejectedValueOnce(createError);
    const { result, loadOutline } = renderUsePageOperations();

    await act(async () => {
      await expect(
        result.current.addPage('parent-view-id', {
          layout: ViewLayout.AIChat,
          name: 'New chat',
        })
      ).rejects.toBe(createError);
    });

    expect(loadOutline).not.toHaveBeenCalled();
  });

  it('refreshes the shared catalog after moving a database view to trash', async () => {
    jest.mocked(PageService.moveToTrash).mockResolvedValue(undefined);
    jest.mocked(ViewService.refreshWorkspaceDatabaseCatalog).mockResolvedValue([]);
    const databaseView = createView({
      view_id: 'database-view-id',
      layout: ViewLayout.Grid,
      extra: { database_id: 'database-id', is_space: false },
    });
    const parentView = createView({
      view_id: 'parent-view-id',
      children: [databaseView],
    });
    const { result, workspaceId } = renderUsePageOperations({ outlineRef: { current: [parentView] } });

    await act(async () => {
      await result.current.deletePage(databaseView.view_id);
    });

    expect(PageService.moveToTrash).toHaveBeenCalledWith(workspaceId, databaseView.view_id);
    expect(ViewService.invalidateDatabaseCatalog).toHaveBeenCalledWith(workspaceId);
    expect(ViewService.refreshWorkspaceDatabaseCatalog).toHaveBeenCalledWith(workspaceId);
    expect(jest.mocked(ViewService.invalidateDatabaseCatalog).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(ViewService.refreshWorkspaceDatabaseCatalog).mock.invocationCallOrder[0]
    );
  });
});

describe('structured space atomic initial Document activation', () => {
  const payload: CreateSpaceWithInitialPagePayload = {
    name: 'Space', permission: {} as never, initial_page: { layout: ViewLayout.Document, view_id: 'created' },
  };

  beforeEach(() => jest.clearAllMocks());

  it('holds the initial page result until its current sidebar membership is installed', async () => {
    const outlineRef: MutableRefObject<View[] | undefined> = { current: [] };
    const held = deferredPublish();
    const ensureVisible = jest.fn(async () => {
      await held.promise;
      outlineRef.current = [createView({ view_id: 'created' })];
      return ['space'];
    });

    jest.mocked(PageService.createSpaceWithInitialPage).mockImplementationOnce(async (_workspace, _payload, activation) => {
      await activation?.activate?.({ view_id: 'created' });
      return { space: { view_id: 'space' }, page: { view_id: 'created' } };
    });
    const { result, loadOutline } = renderUsePageOperations({ outlineRef, ensureViewVisibleInOutline: ensureVisible });
    let completed = false;
    const creation = result.current.createSpaceWithInitialPage(payload).then(() => { completed = true; });

    await waitFor(() => expect(ensureVisible).toHaveBeenCalledWith('created'));
    expect(completed).toBe(false);
    await act(async () => { held.resolve(); await creation; });
    expect(completed).toBe(true);
    expect(loadOutline).not.toHaveBeenCalled();
  });

  it.each(['workspace', 'account'])('refuses a late initial-page result after the owning %s changes', async (changed) => {
    const held = deferredPublish();
    const auth: AuthInternalContextType = { currentWorkspaceId: 'workspace-id', isAuthenticated: true,
      onChangeWorkspace: jest.fn().mockResolvedValue(undefined) };
    const outlineRef: MutableRefObject<View[] | undefined> = { current: [createView({ view_id: 'created' })] };

    jest.mocked(PageService.createSpaceWithInitialPage).mockImplementationOnce(async (_workspace, _payload, activation) => {
      await held.promise;
      await activation?.activate?.({ view_id: 'created' });
      return { space: { view_id: 'space' }, page: { view_id: 'created' } };
    });
    const ensureVisible = jest.fn(async () => ['space']);
    const { result, rerender, loadOutline } = renderUsePageOperations({ auth, outlineRef, ensureViewVisibleInOutline: ensureVisible });
    const creation = result.current.createSpaceWithInitialPage(payload);
    const rejected = expect(creation).rejects.toThrow('workspace changed');

    if (changed === 'workspace') auth.currentWorkspaceId = 'replacement-workspace';
    else auth.userWorkspaceInfo = { userId: 'replacement-user', selectedWorkspace: { role: 1 } } as never;
    rerender();
    await act(async () => { held.resolve(); await rejected; });
    expect(ensureVisible).not.toHaveBeenCalled();
    expect(loadOutline).not.toHaveBeenCalled();
  });

  it('keeps the existing authored initial-page refresh path', async () => {
    jest.mocked(PageService.createSpaceWithInitialPage).mockResolvedValueOnce({ space: { view_id: 'space' }, page: { view_id: 'created' } });
    const authored = { ...payload, initial_page: { ...payload.initial_page, page_data: { children: [] } } };
    const { result, loadOutline } = renderUsePageOperations();

    await result.current.createSpaceWithInitialPage(authored);
    expect(PageService.createSpaceWithInitialPage).toHaveBeenCalledWith('workspace-id', authored, undefined);
    expect(loadOutline).toHaveBeenCalledWith('workspace-id', false);
  });
});
