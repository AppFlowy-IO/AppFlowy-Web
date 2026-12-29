import { act, renderHook } from '@testing-library/react';
import { type ReactNode } from 'react';

import { ERROR_CODE } from '@/application/constants';
import { PageService, ViewService } from '@/application/services/domains';
import { deleteView as clearViewCache } from '@/application/services/js-services/cache';
import { AccessLevel, Role, View, ViewLayout } from '@/application/types';
import { AuthInternalContext, AuthInternalContextType } from '@/components/app/contexts/AuthInternalContext';
import { Log } from '@/utils/log';

import { usePageOperations } from '../usePageOperations';

jest.mock('@/application/services/domains', () => ({
  BillingService: {},
  FileService: {},
  PageService: {
    deleteTrash: jest.fn(),
    moveToTrash: jest.fn(),
  },
  PublishService: {},
  ViewService: {
    getNavigation: jest.fn(),
    getTrash: jest.fn(),
    invalidateCache: jest.fn(),
    refreshWorkspaceDatabaseCatalog: jest.fn(),
  },
}));

jest.mock('@/application/services/js-services/cache', () => ({
  deleteView: jest.fn(),
}));

jest.mock('@/application/services/js-services/cached-api', () => ({
  clearPublishViewInfoCache: jest.fn(),
}));

jest.mock('@/application/services/js-services/http/publish-api', () => ({
  publishCollabs: jest.fn(),
}));

jest.mock('@/application/services/js-services/publish-database-data', () => ({
  gatherDatabasePublishData: jest.fn(),
}));

const workspaceId = 'workspace-id';
let mockRole = Role.Owner;

function createView(viewId: string, children: View[] = []): View {
  return {
    view_id: viewId,
    name: viewId,
    icon: null,
    layout: ViewLayout.Document,
    extra: null,
    children,
    is_published: false,
    is_private: false,
  };
}

function Wrapper({ children }: { children: ReactNode }) {
  const authContext: AuthInternalContextType = {
    currentWorkspaceId: workspaceId,
    isAuthenticated: true,
    onChangeWorkspace: jest.fn(),
    userWorkspaceInfo: {
      userId: 'user-id',
      selectedWorkspace: {
        id: workspaceId,
        databaseStorageId: 'database-storage-id',
        role: mockRole,
      },
    } as AuthInternalContextType['userWorkspaceInfo'],
  };

  return <AuthInternalContext.Provider value={authContext}>{children}</AuthInternalContext.Provider>;
}

function renderSharedDeletion(role = Role.Member) {
  mockRole = role;
  const child = { ...createView('shared-child'), parent_view_id: 'shared-page', access_level: AccessLevel.FullAccess };
  const sharedPage = {
    ...createView('shared-page', [child]),
    parent_view_id: workspaceId,
    access_level: AccessLevel.FullAccess,
  };
  // The inaccessible private space is absent; the page is projected beneath
  // the synthetic Shared with me root without changing its actual identity.
  const outlineRef = {
    current: [{ ...createView(workspaceId, [sharedPage]), extra: { is_space: true, is_hidden_space: true } }],
  };
  const loadOutline = jest.fn().mockResolvedValue(undefined);
  const loadTrash = jest.fn().mockResolvedValue(undefined);
  const rendered = renderHook(() => usePageOperations({ outlineRef, loadOutline, loadTrash }), { wrapper: Wrapper });

  return { ...rendered, loadOutline, loadTrash };
}

describe('usePageOperations trash refresh', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockRole = Role.Owner;
    (PageService.moveToTrash as jest.Mock).mockResolvedValue(undefined);
  });

  it('starts exactly one centralized trash refresh after a local move to trash', async () => {
    const loadTrash = jest.fn().mockResolvedValue(undefined);
    const loadOutline = jest.fn().mockResolvedValue(undefined);
    const outlineRef = {
      current: [createView('space-id', [createView('page-id')])],
    };

    const { result } = renderHook(
      () =>
        usePageOperations({
          outlineRef,
          loadOutline,
          loadTrash,
        }),
      { wrapper: Wrapper }
    );

    await act(async () => {
      await result.current.deletePage('page-id');
    });

    expect(PageService.moveToTrash).toHaveBeenCalledWith(workspaceId, 'page-id');
    expect(ViewService.invalidateCache).toHaveBeenCalledWith(workspaceId, 'page-id');
    expect(ViewService.invalidateCache).toHaveBeenCalledWith(workspaceId, 'space-id');
    expect(loadTrash).toHaveBeenCalledTimes(1);
    expect(loadTrash).toHaveBeenCalledWith(workspaceId, { ensureFreshAfterInFlight: true });
  });

  it.each([
    ['shared-page', workspaceId],
    ['shared-child', 'shared-page'],
  ])('allows a member to trash %s and refreshes the shared outline and trash', async (targetId, parentId) => {
    const { result, loadOutline, loadTrash } = renderSharedDeletion();

    await act(async () => {
      await result.current.deletePage(targetId);
    });

    expect(PageService.moveToTrash).toHaveBeenCalledTimes(1);
    expect(PageService.moveToTrash).toHaveBeenCalledWith(workspaceId, targetId);
    expect(ViewService.invalidateCache).toHaveBeenCalledTimes(2);
    expect(ViewService.invalidateCache).toHaveBeenCalledWith(workspaceId, targetId);
    expect(ViewService.invalidateCache).toHaveBeenCalledWith(workspaceId, parentId);
    expect(loadOutline).toHaveBeenCalledTimes(1);
    expect(loadOutline).toHaveBeenCalledWith(workspaceId, false);
    expect(loadTrash).toHaveBeenCalledTimes(1);
    expect(loadTrash).toHaveBeenCalledWith(workspaceId, { ensureFreshAfterInFlight: true });
  });

  it('keeps guest deletion denied even for a FullAccess shared page', async () => {
    const { result, loadOutline, loadTrash } = renderSharedDeletion(Role.Guest);

    await expect(result.current.deletePage('shared-page')).rejects.toThrow('Guest cannot delete pages');

    expect(PageService.moveToTrash).not.toHaveBeenCalled();
    expect(ViewService.invalidateCache).not.toHaveBeenCalled();
    expect(loadOutline).not.toHaveBeenCalled();
    expect(loadTrash).not.toHaveBeenCalled();
  });

  it('preserves a server permission denial without invalidating or refreshing shared content', async () => {
    const denial = Object.assign(new Error('Full access required to delete this page'), { code: 1012 });

    jest.mocked(PageService.moveToTrash).mockRejectedValueOnce(denial);
    const { result, loadOutline, loadTrash } = renderSharedDeletion();

    await expect(result.current.deletePage('shared-child')).rejects.toBe(denial);

    expect(PageService.moveToTrash).toHaveBeenCalledWith(workspaceId, 'shared-child');
    expect(ViewService.invalidateCache).not.toHaveBeenCalled();
    expect(loadOutline).not.toHaveBeenCalled();
    expect(loadTrash).not.toHaveBeenCalled();
  });

  it('does not turn background trash or outline refresh failures into a delete failure', async () => {
    const refreshError = new Error('refresh unavailable');
    const outlineError = new Error('outline unavailable');
    const loadTrash = jest.fn().mockRejectedValue(refreshError);
    const loadOutline = jest.fn().mockRejectedValue(outlineError);
    const warn = jest.spyOn(Log, 'warn').mockImplementation(() => undefined);
    const outlineRef = {
      current: [createView('space-id', [createView('page-id')])],
    };
    const { result } = renderHook(
      () =>
        usePageOperations({
          outlineRef,
          loadTrash,
          loadOutline,
        }),
      { wrapper: Wrapper }
    );

    await act(async () => {
      await expect(result.current.deletePage('page-id')).resolves.toBeUndefined();
    });
    expect(warn).toHaveBeenCalledWith('[Trash] Failed to refresh after moving a page to trash', refreshError);
    expect(warn).toHaveBeenCalledWith(expect.any(String), outlineError);
    warn.mockRestore();
  });
});

describe('usePageOperations permanent deletion', () => {
  const pageIds = Array.from({ length: 30 }, (_, index) => `page-${index}`);

  function renderDeletion() {
    const loadOutline = jest.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => usePageOperations({ outlineRef: { current: [] }, loadOutline }), {
      wrapper: Wrapper,
    });

    return { deletePages: result.current.deleteTrash, loadOutline };
  }

  const requestedIds = () => jest.mocked(PageService.deleteTrash).mock.calls.map(([, viewId]) => viewId);

  beforeEach(() => {
    jest.clearAllMocks();
    mockRole = Role.Owner;
    jest.mocked(PageService.deleteTrash).mockReset().mockResolvedValue(undefined);
    jest.mocked(ViewService.refreshWorkspaceDatabaseCatalog).mockResolvedValue({} as never);
  });

  it('asks for every given page and never for the whole Trash', async () => {
    const { deletePages } = renderDeletion();

    await deletePages(pageIds);
    expect(jest.mocked(PageService.deleteTrash).mock.calls).toEqual(pageIds.map((id) => [workspaceId, id]));
    expect(jest.mocked(clearViewCache).mock.calls).toEqual(pageIds.map((id) => [id]));
  });

  it('deletes many pages a few at a time and refreshes the sidebar once', async () => {
    let running = 0;
    let mostAtOnce = 0;

    jest.mocked(PageService.deleteTrash).mockImplementation(async () => {
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
    });
    const { deletePages, loadOutline } = renderDeletion();

    await deletePages(pageIds);
    expect(requestedIds()).toHaveLength(pageIds.length);
    expect(mostAtOnce).toBeGreaterThan(1);
    expect(mostAtOnce).toBeLessThanOrEqual(4);
    expect(loadOutline.mock.calls).toEqual([[workspaceId, false]]);
    expect(ViewService.refreshWorkspaceDatabaseCatalog).toHaveBeenCalledTimes(1);
  });

  it('starts with the pages of the next list only when the ones before are gone', async () => {
    const events: string[] = [];

    jest.mocked(PageService.deleteTrash).mockImplementation(async (_workspaceId, viewId) => {
      events.push(`start ${viewId}`);
      await new Promise((resolve) => setTimeout(resolve, 1));
      events.push(`end ${viewId}`);
    });
    const { deletePages, loadOutline } = renderDeletion();

    await deletePages(['row-page', 'other-row-page'], ['database-page']);
    expect(events).toEqual([
      'start row-page',
      'start other-row-page',
      'end row-page',
      'end other-row-page',
      'start database-page',
      'end database-page',
    ]);
    expect(jest.mocked(clearViewCache).mock.calls.flat()).toEqual(['row-page', 'other-row-page', 'database-page']);
    expect(loadOutline).toHaveBeenCalledTimes(1);
  });

  describe('when a page is refused', () => {
    // The same answer comes for a page that is gone and for one that the person may not delete.
    const refusal = { code: ERROR_CODE.NOT_HAS_PERMISSION, message: 'not allowed', sourceDomain: 'appflowy.server' };
    const missing = { code: ERROR_CODE.RECORD_NOT_FOUND, message: 'not found', sourceDomain: 'appflowy.server' };
    const otherPages = Object.fromEntries(pageIds.map((id) => [id, {}]));

    function mockTrash(pages: Record<string, { parent?: string; locked?: boolean; lost?: boolean }>) {
      const inTrash = new Set(Object.keys(pages));

      jest.mocked(PageService.deleteTrash).mockImplementation(async (_workspaceId, viewId = '') => {
        if (!inTrash.has(viewId) || pages[viewId].locked || pages[viewId].lost) throw refusal;
        inTrash.delete(viewId);
        Object.keys(pages).forEach((id) => pages[id].parent === viewId && inTrash.delete(id));
      });
      // The list has only the pages that the person can still see.
      jest.mocked(ViewService.getTrash).mockImplementation(async () =>
        [...inTrash].filter((id) => !pages[id].lost).map((id) => createView(id))
      );
      jest.mocked(ViewService.getNavigation).mockImplementation(async (_workspaceId, viewId) => {
        if (!inTrash.has(viewId)) throw missing;
        if (pages[viewId].lost) throw refusal;
        return createView(viewId);
      });
      return inTrash;
    }

    it('counts a page as deleted that has gone together with the page above it', async () => {
      const inTrash = mockTrash({ parent: {}, child: { parent: 'parent' }, ...otherPages });
      const { deletePages, loadOutline } = renderDeletion();

      await expect(deletePages(['parent', 'child', ...pageIds])).resolves.toBeUndefined();
      expect([...inTrash]).toEqual([]);
      expect(new Set(jest.mocked(clearViewCache).mock.calls.flat())).toEqual(new Set(['parent', 'child', ...pageIds]));
      expect(loadOutline).toHaveBeenCalledTimes(1);
    });

    it('reports a page that is still in Trash after deleting the others', async () => {
      const inTrash = mockTrash({ locked: { locked: true }, ...otherPages });
      const { deletePages, loadOutline } = renderDeletion();

      await expect(deletePages(['locked', ...pageIds])).rejects.toBe(refusal);
      expect([...inTrash]).toEqual(['locked']);
      expect(clearViewCache).not.toHaveBeenCalledWith('locked');
      expect(loadOutline).toHaveBeenCalledTimes(1);
    });

    it('counts a page as deleted that is refused at first and goes together with the page above it later', async () => {
      const inTrash = mockTrash({ child: { parent: 'parent', locked: true }, parent: {}, ...otherPages });
      const { deletePages } = renderDeletion();

      await expect(deletePages(['child', ...pageIds, 'parent'])).resolves.toBeUndefined();
      expect([...inTrash]).toEqual([]);
    });

    it.each([
      ['a single page', []],
      ['one of many pages', pageIds],
    ])('says that %s was not deleted when the access to it is lost and the list no longer has it', async (_name, others) => {
      const inTrash = mockTrash({ lost: { lost: true }, ...otherPages });
      const { deletePages } = renderDeletion();

      await expect(deletePages(['lost', ...others])).rejects.toBe(refusal);
      expect(inTrash).toContain('lost');
      expect(requestedIds()).toEqual(['lost', ...others]);
      expect(clearViewCache).not.toHaveBeenCalledWith('lost');
    });

    it('still deletes the pages of the next list', async () => {
      const inTrash = mockTrash({ locked: { locked: true }, ...otherPages });
      const { deletePages } = renderDeletion();

      await expect(deletePages(['locked'], pageIds)).rejects.toBe(refusal);
      expect([...inTrash]).toEqual(['locked']);
    });

    it('reports the refusal when the server does not say whether the page is gone', async () => {
      mockTrash({ parent: {}, child: { parent: 'parent' } });
      jest.mocked(ViewService.getNavigation).mockRejectedValue(new Error('offline'));
      const { deletePages } = renderDeletion();

      await expect(deletePages(['parent', 'child'])).rejects.toBe(refusal);
    });

    it('asks about many refused pages a few at a time', async () => {
      let running = 0;
      let mostAtOnce = 0;

      jest.mocked(PageService.deleteTrash).mockRejectedValue(refusal);
      jest.mocked(ViewService.getNavigation).mockImplementation(async () => {
        running += 1;
        mostAtOnce = Math.max(mostAtOnce, running);
        await new Promise((resolve) => setTimeout(resolve, 1));
        running -= 1;
        throw missing;
      });
      const { deletePages } = renderDeletion();

      await expect(deletePages(pageIds)).resolves.toBeUndefined();
      expect(jest.mocked(ViewService.getNavigation).mock.calls).toEqual(pageIds.map((id) => [workspaceId, id]));
      expect(mostAtOnce).toBeGreaterThan(1);
      expect(mostAtOnce).toBeLessThanOrEqual(4);
    });
  });

  it('starts no more deletions after any other error', async () => {
    const error = new Error('offline');

    jest.mocked(PageService.deleteTrash).mockImplementation(async (_workspaceId, viewId) => {
      if (viewId === 'page-5') throw error;
    });
    const { deletePages, loadOutline } = renderDeletion();

    await expect(deletePages(pageIds, ['database-page'])).rejects.toBe(error);
    expect(requestedIds()).toContain('page-0');
    expect(requestedIds()).not.toContain('page-29');
    expect(requestedIds()).not.toContain('database-page');
    expect(loadOutline).toHaveBeenCalledTimes(1);
  });
});
