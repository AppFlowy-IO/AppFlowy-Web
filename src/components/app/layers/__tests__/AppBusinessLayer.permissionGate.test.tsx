import EventEmitter from 'events';

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useContext, useState, type MutableRefObject, type ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';

import { APP_EVENTS, ERROR_CODE } from '@/application/constants';
import { deleteCollabDB } from '@/application/db';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { AccessService, ViewService } from '@/application/services/domains';
import { handleAPIError } from '@/application/services/js-services/http/core';
import {
  getCachedWorkspaceViewMetadata,
  invalidateWorkspaceViewMetadata,
  resolveWorkspaceViewMetadata,
} from '@/application/services/js-services/workspace-view-metadata';
import { getTokenParsed } from '@/application/session/token';
import { AccessLevel, type CollabObjectPermission, Types, type View, ViewLayout } from '@/application/types';
import type { AppEventEmitter } from '@/components/app/contexts/AppEventEmitterContext';
import { AppNavigationContext } from '@/components/app/contexts/AppNavigationContext';
import { AppOperationsContext } from '@/components/app/contexts/AppOperationsContext';
import { useAuthInternal } from '@/components/app/contexts/AuthInternalContext';
import { useSyncInternal } from '@/components/app/contexts/SyncInternalContext';
import { useDatabaseOperations } from '@/components/app/hooks/useDatabaseOperations';
import { usePageOperations } from '@/components/app/hooks/usePageOperations';
import { useRowOperations } from '@/components/app/hooks/useRowOperations';
import { useViewOperations } from '@/components/app/hooks/useViewOperations';
import { useWorkspaceData } from '@/components/app/hooks/useWorkspaceData';
import RecentViews from '@/components/app/search/RecentViews';
import {
  clearMentionLocalIndex,
  EMPTY_MENTION_LOCAL_SNAPSHOT,
  getMentionLocalSnapshot,
} from '@/components/editor/components/panels/mention-panel/mentionLocalIndex';

import { AppBusinessLayer } from '../AppBusinessLayer';

jest.mock('@/application/db', () => ({
  deleteCollabDB: jest.fn(),
}));

jest.mock('@/application/services/domains', () => ({
  AccessService: {
    getObjectPermission: jest.fn(),
    invalidateObjectPermissionRequests: jest.fn(),
  },
  ViewService: {
    get: jest.fn(),
    refresh: jest.fn(),
    getCached: jest.fn(),
    getCachedFromDisk: jest.fn(),
    getDatabaseIdFromWorkspaceCatalog: jest.fn(),
    invalidateCache: jest.fn(),
  },
}));

jest.mock('@/application/session/token', () => ({
  getTokenParsed: jest.fn(),
}));

jest.mock('@/application/services/js-services/workspace-view-metadata', () => ({
  getCachedWorkspaceViewMetadata: jest.fn(),
  invalidateWorkspaceViewMetadata: jest.fn(),
  resolveWorkspaceViewMetadata: jest.fn(),
}));

jest.mock('@/components/app/components/AppContextConsumer', () => ({
  AppContextConsumer: ({ children }: { children: ReactNode }) => children,
}));

jest.mock('@/components/app/contexts/AuthInternalContext', () => ({
  ...jest.requireActual('@/components/app/contexts/AuthInternalContext'),
  useAuthInternal: jest.fn(),
}));

jest.mock('@/components/app/contexts/SyncInternalContext', () => ({
  useSyncInternal: jest.fn(),
  useSyncInternalOptional: () => undefined,
}));

jest.mock('@/components/app/hooks/useDatabaseOperations', () => ({
  useDatabaseOperations: jest.fn(),
}));

jest.mock('@/components/app/hooks/usePageOperations', () => ({
  usePageOperations: jest.fn(),
}));

jest.mock('@/components/app/hooks/useRowOperations', () => ({
  useRowOperations: jest.fn(),
}));

jest.mock('@/components/app/hooks/useViewOperations', () => ({
  useViewOperations: jest.fn(),
}));

jest.mock('@/components/app/hooks/useWorkspaceData', () => ({
  useWorkspaceData: jest.fn(),
}));

const loadOutline = jest.fn();
const loadFavoriteViews = jest.fn();
const loadViewChildren = jest.fn();
const workspaceId = '00000000-0000-4000-8000-000000000000';
const routeViewId = '00000000-0000-4000-8000-000000000001';
const modalViewId = '00000000-0000-4000-8000-000000000002';
const parentViewId = '00000000-0000-4000-8000-000000000003';
const effectiveModalViewId = '00000000-0000-4000-8000-000000000004';
const modalDatabaseId = '00000000-0000-4000-8000-000000000005';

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

function createObjectPermission(
  objectId: string,
  collabType: Types = Types.Document,
  overrides: Partial<CollabObjectPermission> = {}
): CollabObjectPermission {
  return {
    object_id: objectId,
    collab_type: collabType,
    governing_view_id: objectId,
    access_level: AccessLevel.FullAccess,
    can_read: true,
    can_write: true,
    can_comment: true,
    can_share: true,
    ...overrides,
  };
}

function resolveObjectPermission(overrides: Partial<CollabObjectPermission> = {}) {
  return (_workspaceId: string, objectId: string, collabType: Types = Types.Document) =>
    Promise.resolve(createObjectPermission(objectId, collabType, overrides));
}

function NavigationProbe({ modalTargetId, effectiveTargetId }: { modalTargetId: string; effectiveTargetId?: string }) {
  const navigation = useContext(AppNavigationContext);

  if (!navigation) throw new Error('Missing navigation context');

  return (
    <>
      <button type={'button'} onClick={() => navigation.openPageModal?.(modalTargetId)}>
        open modal
      </button>
      {effectiveTargetId && (
        <button
          type={'button'}
          onClick={() => navigation.setOpenPageModalEffectiveViewId?.(modalTargetId, effectiveTargetId)}
        >
          report effective modal
        </button>
      )}
      <span data-testid={'modal-view-id'}>{navigation.openPageModalViewId ?? ''}</span>
      <span data-testid={'no-access'}>{String(navigation.viewNoAccess)}</span>
      <span data-testid={'view-not-found'}>{String(navigation.notFound)}</span>
      <span data-testid={'breadcrumbs'}>{JSON.stringify(navigation.breadcrumbs?.map((view) => view.view_id))}</span>
      <span data-testid={'object-permission'}>
        {JSON.stringify(navigation.objectPermissions?.[routeViewId] ?? null)}
      </span>
      <span data-testid={'effective-modal-permission'}>
        {JSON.stringify(effectiveTargetId ? navigation.objectPermissions?.[effectiveTargetId] ?? null : null)}
      </span>
    </>
  );
}

function OperationsProbe({
  targetViewId,
  authoritative = false,
  metadataOnly = false,
  onError,
}: {
  targetViewId: string;
  authoritative?: boolean;
  metadataOnly?: boolean;
  onError?: (error: unknown) => void;
}) {
  const operations = useContext(AppOperationsContext);
  const [loadedName, setLoadedName] = useState('');
  const [callbackName, setCallbackName] = useState('');
  const [relations, setRelations] = useState('');
  const [childIds, setChildIds] = useState('');

  if (!operations) throw new Error('Missing operations context');

  return (
    <>
      <button
        type={'button'}
        onClick={() => {
          void operations
            .loadViewMeta(
              targetViewId,
              (view) => setCallbackName(view?.name ?? ''),
              metadataOnly || authoritative
                ? { authoritative, ...(metadataOnly ? { metadataOnly: true } : {}) }
                : undefined
            )
            .then((view) => {
              setLoadedName(view?.name ?? '');
              setRelations(JSON.stringify(view?.database_relations));
              setChildIds(JSON.stringify(view?.children.map((child) => child.view_id) ?? []));
            })
            .catch((error) => {
              onError?.(error);
              setLoadedName('View unavailable');
            });
        }}
      >
        load metadata
      </button>
      <span data-testid={'loaded-metadata-name'}>{loadedName}</span>
      <span data-testid={'callback-metadata-name'}>{callbackName}</span>
      <span data-testid={'loaded-metadata-relations'}>{relations}</span>
      <span data-testid={'loaded-metadata-child-ids'}>{childIds}</span>
    </>
  );
}

function LocationProbe() {
  const { pathname, search } = useLocation();

  return <span data-testid={'location'}>{pathname + search}</span>;
}

function renderBusinessLayer(
  eventEmitter: EventEmitter,
  outline: View[],
  modalTargetId = modalViewId,
  child: ReactNode = <NavigationProbe modalTargetId={modalTargetId} />,
  trashList: View[] = [],
  favoriteViews: View[] = [],
  search = ''
) {
  const stableOutlineRef = { current: outline } as MutableRefObject<View[]>;

  const workspaceData = {
    outline,
    favoriteViews,
    loadOutline,
    loadFavoriteViews,
    loadViewChildren,
    recentViews: [],
    trashList,
    workspaceDatabases: {},
    stableOutlineRef,
    loadedViewIds: new Set<string>(),
  };

  (useWorkspaceData as jest.Mock).mockReturnValue(workspaceData);
  (useSyncInternal as jest.Mock).mockReturnValue({
    eventEmitter,
    awarenessMap: {},
    flushAllSync: jest.fn(),
    revertCollabVersion: jest.fn(),
    scheduleDeferredCleanup: jest.fn(),
    syncAllToServer: jest.fn(),
  });

  render(
    <MemoryRouter initialEntries={[`/${routeViewId}${search}`]}>
      <Routes>
        <Route path={'/:viewId'} element={<AppBusinessLayer>{child}</AppBusinessLayer>} />
        <Route path={'/app/:workspaceId/:viewId'} element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  );

  return workspaceData;
}

describe('AppBusinessLayer permission gates', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    (getTokenParsed as jest.Mock).mockReturnValue({ user: { id: 'requester-id' } });
    (useAuthInternal as jest.Mock).mockReturnValue({
      currentWorkspaceId: workspaceId,
      isAuthenticated: true,
      onChangeWorkspace: jest.fn(),
      userWorkspaceInfo: { userId: 'requester-id' },
    });
    (useDatabaseOperations as jest.Mock).mockReturnValue({});
    (usePageOperations as jest.Mock).mockReturnValue({});
    (useRowOperations as jest.Mock).mockReturnValue({});
    (useViewOperations as jest.Mock).mockReturnValue({ awarenessMap: {} });
    (ViewService.getCached as jest.Mock).mockReturnValue(undefined);
    (ViewService.getCachedFromDisk as jest.Mock).mockResolvedValue(undefined);
    (ViewService.getDatabaseIdFromWorkspaceCatalog as jest.Mock).mockResolvedValue(null);
    (getCachedWorkspaceViewMetadata as jest.Mock).mockReturnValue(undefined);
    (resolveWorkspaceViewMetadata as jest.Mock).mockImplementation(
      (_workspaceId: string, _viewId: string, loader: () => Promise<View | null | undefined>) => loader()
    );
    (deleteCollabDB as jest.Mock).mockResolvedValue(undefined);
    (AccessService.getObjectPermission as jest.Mock).mockImplementation(resolveObjectPermission());
  });

  it('recognizes old-server missing routes after HTTP error presentation', async () => {
    (ViewService.get as jest.Mock).mockRejectedValue(handleAPIError({
      code: -2, message: 'Record not found: view no longer exists',
    }));
    renderBusinessLayer(new EventEmitter(), []);

    await waitFor(() => expect(screen.getByTestId('view-not-found').textContent).toBe('true'));
  });

  it('does not let public wording mark an existing route as missing', async () => {
    (ViewService.get as jest.Mock).mockRejectedValue(handleAPIError({
      code: 1017,
      message: 'Worker unavailable',
      user_error: { schema_version: 1, reason: 'ACTION_PROBLEM', message: 'A worker was not found. Try again later.', locale: 'en' },
    }));
    renderBusinessLayer(new EventEmitter(), []);

    await act(async () => { await Promise.resolve(); });
    expect(ViewService.get).toHaveBeenCalled();
    expect(screen.getByTestId('view-not-found').textContent).toBe('false');
  });

  it('exposes all canonical object capabilities to active page consumers', async () => {
    const eventEmitter = new EventEmitter();
    const permission = createObjectPermission(routeViewId, Types.Document, {
      access_level: AccessLevel.FullAccess,
      can_write: false,
      can_comment: true,
      can_share: false,
    });

    (AccessService.getObjectPermission as jest.Mock).mockResolvedValue(permission);
    renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

    await waitFor(() => {
      expect(JSON.parse(screen.getByTestId('object-permission').textContent || 'null')).toEqual(permission);
    });
  });

  it('probes a containerless legacy database through its canonical database identity', async () => {
    const eventEmitter = new EventEmitter();
    const legacyDatabaseView: View = {
      ...createView(routeViewId),
      layout: ViewLayout.Grid,
      extra: { legacy_database_container_fixture: true },
    };
    const permission = createObjectPermission(modalDatabaseId, Types.Database);

    (ViewService.getDatabaseIdFromWorkspaceCatalog as jest.Mock).mockResolvedValue(modalDatabaseId);
    (AccessService.getObjectPermission as jest.Mock).mockResolvedValue(permission);
    renderBusinessLayer(eventEmitter, [legacyDatabaseView]);

    await waitFor(() => {
      expect(AccessService.getObjectPermission).toHaveBeenCalledWith(workspaceId, modalDatabaseId, Types.Database);
      expect(JSON.parse(screen.getByTestId('object-permission').textContent || 'null')).toEqual(permission);
    });
    expect(ViewService.getDatabaseIdFromWorkspaceCatalog).toHaveBeenCalledWith(workspaceId, routeViewId);
  });

  it.each([ERROR_CODE.NOT_HAS_PERMISSION, 403])(
    'treats object-permission error code %s as a definitive denial',
    async (code) => {
      const eventEmitter = new EventEmitter();

      (AccessService.getObjectPermission as jest.Mock).mockRejectedValue({ code });
      renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

      await waitFor(() => expect(screen.getByTestId('no-access').textContent).toBe('true'));
      expect(deleteCollabDB).toHaveBeenCalledWith(routeViewId, { destroyDoc: true });
    }
  );

  it.each([ERROR_CODE.NOT_LOGGED_IN, ERROR_CODE.USER_UNAUTHORIZED, 401])(
    'does not purge local data for authentication error code %s',
    async (code) => {
      const eventEmitter = new EventEmitter();

      (AccessService.getObjectPermission as jest.Mock).mockRejectedValue({ code });
      renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

      await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(1));
      expect(screen.getByTestId('no-access').textContent).toBe('false');
      expect(screen.getByTestId('object-permission').textContent).toBe('null');
      expect(deleteCollabDB).not.toHaveBeenCalled();
    }
  );

  it('retries an unknown permission result and recovers capabilities', async () => {
    const eventEmitter = new EventEmitter();
    const permission = createObjectPermission(routeViewId);

    (AccessService.getObjectPermission as jest.Mock)
      .mockRejectedValueOnce({ code: -1 })
      .mockResolvedValueOnce(permission);
    renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(2), { timeout: 1500 });
    await waitFor(() => {
      expect(JSON.parse(screen.getByTestId('object-permission').textContent || 'null')).toEqual(permission);
    });
    expect(deleteCollabDB).not.toHaveBeenCalled();
  });

  it.each([
    [false, ERROR_CODE.RECORD_NOT_FOUND],
    [true, ERROR_CODE.RECORD_NOT_FOUND],
    [false, ERROR_CODE.NOT_HAS_PERMISSION],
    [true, ERROR_CODE.NOT_HAS_PERMISSION],
    [false, ERROR_CODE.SERVICE_TEMPORARY_UNAVAILABLE],
    [true, ERROR_CODE.SERVICE_TEMPORARY_UNAVAILABLE],
  ])('preserves lookup failures (metadataOnly=%s, code=%s)', async (metadataOnly, code) => {
    const error = handleAPIError({ code, message: 'Database metadata lookup failed', httpStatus: 200 });
    const onError = jest.fn();

    (ViewService.get as jest.Mock).mockImplementation((_workspaceId: string, viewId: string) =>
      viewId === modalViewId ? Promise.reject(error) : Promise.resolve(undefined)
    );
    renderBusinessLayer(
      new EventEmitter(),
      [createView(routeViewId)],
      modalViewId,
      <OperationsProbe targetViewId={modalViewId} metadataOnly={Boolean(metadataOnly)} onError={onError} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'load metadata' }));

    await waitFor(() => expect(onError).toHaveBeenCalledWith(error));
    expect(onError.mock.calls[0][0]).toBe(error);
  });

  it('loads materialized metadata through the recursively primed flat index', async () => {
    const eventEmitter = new EventEmitter();
    const outlineView = { ...createView(modalViewId), name: 'Materialized database view' };

    (getCachedWorkspaceViewMetadata as jest.Mock).mockReturnValue(outlineView);
    renderBusinessLayer(
      eventEmitter,
      [createView(routeViewId), outlineView],
      modalViewId,
      <OperationsProbe targetViewId={modalViewId} metadataOnly />
    );

    fireEvent.click(screen.getByRole('button', { name: 'load metadata' }));

    await waitFor(() => {
      expect(screen.getByTestId('loaded-metadata-name').textContent).toBe(outlineView.name);
      expect(screen.getByTestId('callback-metadata-name').textContent).toBe(outlineView.name);
    });
    expect(getCachedWorkspaceViewMetadata).toHaveBeenCalledWith(workspaceId, modalViewId);
    expect(resolveWorkspaceViewMetadata).not.toHaveBeenCalled();
    expect((ViewService.get as jest.Mock).mock.calls.some(([, viewId]) => viewId === modalViewId)).toBe(false);
  });

  it('identifies an empty metadata result without inventing a permission denial', async () => {
    const onError = jest.fn();

    (ViewService.get as jest.Mock).mockResolvedValue(undefined);
    renderBusinessLayer(
      new EventEmitter(),
      [createView(routeViewId)],
      modalViewId,
      <OperationsProbe targetViewId={modalViewId} onError={onError} />
    );
    fireEvent.click(screen.getByRole('button', { name: 'load metadata' }));

    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError.mock.calls[0][0]).toBeInstanceOf(ViewMetadataError);
    expect(onError.mock.calls[0][0].reason).toBe('not_found');
  });

  it('does not promote a stale stable-outline value after the flat permission cache was cleared', async () => {
    const eventEmitter = new EventEmitter();
    const staleOutlineView = { ...createView(modalViewId), name: 'Stale outline name' };
    const freshRemoteView = { ...createView(modalViewId), name: 'Fresh server name' };

    (getCachedWorkspaceViewMetadata as jest.Mock).mockReturnValue(undefined);
    (ViewService.get as jest.Mock).mockImplementation((_workspaceId: string, viewId: string) =>
      Promise.resolve(viewId === modalViewId ? freshRemoteView : undefined)
    );

    renderBusinessLayer(
      eventEmitter,
      [createView(routeViewId), staleOutlineView],
      modalViewId,
      <OperationsProbe targetViewId={modalViewId} metadataOnly />
    );

    fireEvent.click(screen.getByRole('button', { name: 'load metadata' }));

    await waitFor(() => {
      expect(screen.getByTestId('loaded-metadata-name').textContent).toBe(freshRemoteView.name);
    });
    expect(getCachedWorkspaceViewMetadata).toHaveBeenCalledWith(workspaceId, modalViewId);
    expect(resolveWorkspaceViewMetadata).toHaveBeenCalledWith(workspaceId, modalViewId, expect.any(Function));
    expect(ViewService.get).toHaveBeenCalledWith(workspaceId, modalViewId);
  });

  it('preserves immediate children for a default off-outline load and bypasses the flat resolver', async () => {
    const eventEmitter = new EventEmitter();
    const child = createView(parentViewId);
    const remoteView = { ...createView(modalViewId, [child]), name: 'Remote database container' };

    (ViewService.get as jest.Mock).mockImplementation((_workspaceId: string, viewId: string) =>
      Promise.resolve(viewId === modalViewId ? remoteView : undefined)
    );

    renderBusinessLayer(
      eventEmitter,
      [createView(routeViewId)],
      modalViewId,
      <OperationsProbe targetViewId={modalViewId} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'load metadata' }));

    await waitFor(() => {
      expect(screen.getByTestId('loaded-metadata-name').textContent).toBe(remoteView.name);
      expect(screen.getByTestId('loaded-metadata-child-ids').textContent).toBe(JSON.stringify([child.view_id]));
    });
    expect(getCachedWorkspaceViewMetadata).not.toHaveBeenCalled();
    expect(resolveWorkspaceViewMetadata).not.toHaveBeenCalled();
    expect(ViewService.get).toHaveBeenCalledWith(workspaceId, modalViewId);
  });

  it('force-refreshes an authoritative full metadata load without flattening its children', async () => {
    const eventEmitter = new EventEmitter();
    const child = createView(parentViewId);
    const freshRemoteView = { ...createView(modalViewId, [child]), name: 'Fresh database parent' };

    (ViewService.refresh as jest.Mock).mockImplementation((_workspaceId: string, viewId: string) =>
      Promise.resolve(viewId === modalViewId ? freshRemoteView : undefined)
    );

    renderBusinessLayer(
      eventEmitter,
      [createView(routeViewId)],
      modalViewId,
      <OperationsProbe targetViewId={modalViewId} authoritative />
    );

    fireEvent.click(screen.getByRole('button', { name: 'load metadata' }));

    await waitFor(() => {
      expect(screen.getByTestId('loaded-metadata-name').textContent).toBe(freshRemoteView.name);
      expect(screen.getByTestId('loaded-metadata-child-ids').textContent).toBe(JSON.stringify([child.view_id]));
    });
    expect(resolveWorkspaceViewMetadata).not.toHaveBeenCalled();
    expect(ViewService.get).not.toHaveBeenCalledWith(workspaceId, modalViewId);
    expect(ViewService.refresh).toHaveBeenCalledWith(workspaceId, modalViewId);
  });

  it.each([false, true])('only bypasses the rendered trash cache for authoritative lookups (%s)', async (authoritative) => {
    const restoredView = { ...createView(modalViewId), name: 'Restored page' };
    const onError = jest.fn();

    (ViewService.refresh as jest.Mock).mockResolvedValue(restoredView);
    renderBusinessLayer(
      new EventEmitter(),
      [createView(routeViewId)],
      modalViewId,
      <OperationsProbe targetViewId={modalViewId} authoritative={authoritative} onError={onError} />,
      [createView(modalViewId)]
    );

    fireEvent.click(screen.getByRole('button', { name: 'load metadata' }));

    await waitFor(() => {
      expect(screen.getByTestId('loaded-metadata-name').textContent).toBe(authoritative ? 'Restored page' : 'View unavailable');
    });
    if (authoritative) {
      expect(ViewService.refresh).toHaveBeenCalledWith(workspaceId, modalViewId);
      expect(onError).not.toHaveBeenCalled();
    } else {
      expect(ViewService.refresh).not.toHaveBeenCalledWith(workspaceId, modalViewId);
      expect(onError.mock.calls[0][0]).toBeInstanceOf(ViewMetadataError);
      expect(onError.mock.calls[0][0].reason).toBe('in_trash');
    }
  });

  it('loads metadata-only off-outline values from the global index before using the network resolver', async () => {
    const eventEmitter = new EventEmitter();
    const cachedView = { ...createView(modalViewId), name: 'Cached database view' };

    (getCachedWorkspaceViewMetadata as jest.Mock).mockImplementation((_workspaceId: string, viewId: string) =>
      viewId === modalViewId ? cachedView : undefined
    );

    renderBusinessLayer(
      eventEmitter,
      [createView(routeViewId)],
      modalViewId,
      <OperationsProbe targetViewId={modalViewId} metadataOnly />
    );

    fireEvent.click(screen.getByRole('button', { name: 'load metadata' }));

    await waitFor(() => {
      expect(screen.getByTestId('loaded-metadata-name').textContent).toBe(cachedView.name);
      expect(screen.getByTestId('callback-metadata-name').textContent).toBe(cachedView.name);
      expect(screen.getByTestId('loaded-metadata-relations').textContent).toBe('{}');
    });
    expect(getCachedWorkspaceViewMetadata).toHaveBeenCalledWith(workspaceId, modalViewId);
    expect(resolveWorkspaceViewMetadata).not.toHaveBeenCalled();
    expect((ViewService.get as jest.Mock).mock.calls.some(([, viewId]) => viewId === modalViewId)).toBe(false);
    expect(cachedView).not.toHaveProperty('database_relations');
  });

  it('uses the shared resolver for a metadata-only cache miss', async () => {
    const eventEmitter = new EventEmitter();
    const remoteView = { ...createView(modalViewId), name: 'Resolved database view' };

    (ViewService.get as jest.Mock).mockImplementation((_workspaceId: string, viewId: string) =>
      Promise.resolve(viewId === modalViewId ? remoteView : undefined)
    );

    renderBusinessLayer(
      eventEmitter,
      [createView(routeViewId)],
      modalViewId,
      <OperationsProbe targetViewId={modalViewId} metadataOnly />
    );

    fireEvent.click(screen.getByRole('button', { name: 'load metadata' }));

    await waitFor(() => {
      expect(screen.getByTestId('loaded-metadata-name').textContent).toBe(remoteView.name);
    });
    expect(getCachedWorkspaceViewMetadata).toHaveBeenCalledWith(workspaceId, modalViewId);
    expect(resolveWorkspaceViewMetadata).toHaveBeenCalledWith(workspaceId, modalViewId, expect.any(Function));
    expect(ViewService.get).toHaveBeenCalledWith(workspaceId, modalViewId);
  });

  it('bypasses stale outline and flat metadata for an authoritative metadata-only load', async () => {
    const eventEmitter = new EventEmitter();
    const staleOutlineView = { ...createView(modalViewId), name: 'Stale outline name' };
    const freshRemoteView = { ...createView(modalViewId), name: 'Fresh server name' };

    (getCachedWorkspaceViewMetadata as jest.Mock).mockReturnValue({
      ...staleOutlineView,
      name: 'Stale flat-cache name',
    });
    (ViewService.refresh as jest.Mock).mockImplementation((_workspaceId: string, viewId: string) =>
      Promise.resolve(viewId === modalViewId ? freshRemoteView : undefined)
    );

    renderBusinessLayer(
      eventEmitter,
      [createView(routeViewId), staleOutlineView],
      modalViewId,
      <OperationsProbe targetViewId={modalViewId} metadataOnly authoritative />
    );

    fireEvent.click(screen.getByRole('button', { name: 'load metadata' }));

    await waitFor(() => {
      expect(screen.getByTestId('loaded-metadata-name').textContent).toBe(freshRemoteView.name);
    });
    expect(getCachedWorkspaceViewMetadata).not.toHaveBeenCalled();
    expect(resolveWorkspaceViewMetadata).toHaveBeenCalledWith(workspaceId, modalViewId, expect.any(Function), {
      refresh: true,
    });
    expect(ViewService.get).not.toHaveBeenCalledWith(workspaceId, modalViewId);
    expect(ViewService.refresh).toHaveBeenCalledWith(workspaceId, modalViewId);
  });

  it('closes the meeting peek on a different workspace page even when neither page has a view ID', async () => {
    function PeekProbe() {
      const navigation = useContext(AppNavigationContext);
      const navigate = useNavigate();

      return (
        <>
          <button onClick={() => navigate('/meetings')}>Meetings</button>
          <button onClick={() => navigation?.openPageModal?.(modalViewId, {
            placement: 'side', rowId: 'row', rowPeek: true,
          })}>Peek</button>
          <button onClick={() => navigate('?setting=meeting')}>Settings</button>
          <button onClick={() => navigate('/trash')}>Trash</button>
          <output>{navigation?.openPageModalViewId}</output>
        </>
      );
    }

    renderBusinessLayer(new EventEmitter(), [createView(routeViewId), createView(modalViewId)], modalViewId, <PeekProbe />);
    fireEvent.click(screen.getByText('Meetings'));
    fireEvent.click(screen.getByText('Peek'));
    fireEvent.click(screen.getByText('Settings'));
    expect(screen.getByRole('status').textContent).toBe(modalViewId);
    fireEvent.click(screen.getByText('Trash'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe(''));
  });

  it('probes and closes a denied modal whose view differs from the route', async () => {
    const eventEmitter = new EventEmitter();
    const routeView = createView(routeViewId);
    const modalView = createView(modalViewId);

    (AccessService.getObjectPermission as jest.Mock).mockImplementation(
      (_workspaceId: string, objectId: string, collabType: Types) =>
        Promise.resolve(createObjectPermission(objectId, collabType, { can_read: objectId !== modalViewId }))
    );
    renderBusinessLayer(eventEmitter, [routeView, modalView]);

    await waitFor(() => {
      expect(AccessService.getObjectPermission).toHaveBeenCalledWith(workspaceId, routeViewId, Types.Document);
    });

    fireEvent.click(screen.getByRole('button', { name: 'open modal' }));

    await waitFor(() => {
      expect(AccessService.getObjectPermission).toHaveBeenCalledWith(workspaceId, modalViewId, Types.Document);
      expect(screen.getByTestId('modal-view-id').textContent).toBe('');
    });
    expect(ViewService.invalidateCache).toHaveBeenCalledWith(workspaceId, modalViewId);
    expect(invalidateWorkspaceViewMetadata).toHaveBeenCalledWith(workspaceId, modalViewId);
    expect(deleteCollabDB).toHaveBeenCalledWith(modalViewId, { destroyDoc: true });
    expect(screen.getByTestId('no-access').textContent).toBe('false');
  });

  it('stores and revalidates the effective database child permission for a container modal', async () => {
    const eventEmitter = new EventEmitter();
    let childCanRead = true;
    const databaseChild: View = {
      ...createView(effectiveModalViewId),
      layout: ViewLayout.Grid,
      extra: { database_id: modalDatabaseId, is_space: false },
      parent_view_id: modalViewId,
    };
    const modalContainer: View = {
      ...createView(modalViewId, [databaseChild]),
      layout: ViewLayout.Grid,
      extra: { database_id: modalDatabaseId, is_database_container: true, is_space: false },
    };

    (AccessService.getObjectPermission as jest.Mock).mockImplementation(
      (_workspaceId: string, objectId: string, collabType: Types) =>
        Promise.resolve(
          createObjectPermission(objectId, collabType, {
            can_read: objectId !== modalDatabaseId || childCanRead,
            can_write: objectId !== modalDatabaseId,
          })
        )
    );
    renderBusinessLayer(
      eventEmitter,
      [createView(routeViewId), modalContainer],
      modalViewId,
      <NavigationProbe modalTargetId={modalViewId} effectiveTargetId={effectiveModalViewId} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'open modal' }));
    await waitFor(() => expect(screen.getByTestId('modal-view-id').textContent).toBe(modalViewId));
    fireEvent.click(screen.getByRole('button', { name: 'report effective modal' }));

    await waitFor(() => {
      expect(AccessService.getObjectPermission).toHaveBeenCalledWith(workspaceId, modalDatabaseId, Types.Database);
      expect(JSON.parse(screen.getByTestId('effective-modal-permission').textContent || 'null')).toEqual(
        createObjectPermission(modalDatabaseId, Types.Database, { can_read: true, can_write: false })
      );
    });

    childCanRead = false;
    act(() => {
      eventEmitter.emit(APP_EVENTS.PERMISSION_CHANGED, { objectId: modalDatabaseId });
    });

    await waitFor(() => expect(screen.getByTestId('modal-view-id').textContent).toBe(''));
    expect(ViewService.invalidateCache).toHaveBeenCalledWith(workspaceId, effectiveModalViewId);
    expect(deleteCollabDB).toHaveBeenCalledWith(effectiveModalViewId, { destroyDoc: true });
    expect(deleteCollabDB).toHaveBeenCalledWith(modalDatabaseId, { destroyDoc: true });
  });

  it('keeps the child permission when the database already open is opened again', async () => {
    const databaseChild: View = {
      ...createView(effectiveModalViewId),
      layout: ViewLayout.Grid,
      extra: { database_id: modalDatabaseId, is_space: false },
      parent_view_id: modalViewId,
    };
    const modalContainer: View = {
      ...createView(modalViewId, [databaseChild]),
      layout: ViewLayout.Grid,
      extra: { database_id: modalDatabaseId, is_database_container: true, is_space: false },
    };
    const childPermission = () => JSON.parse(screen.getByTestId('effective-modal-permission').textContent || 'null');

    renderBusinessLayer(
      new EventEmitter(),
      [createView(routeViewId), modalContainer],
      modalViewId,
      <NavigationProbe modalTargetId={modalViewId} effectiveTargetId={effectiveModalViewId} />
    );

    fireEvent.click(screen.getByRole('button', { name: 'open modal' }));
    await waitFor(() => expect(screen.getByTestId('modal-view-id').textContent).toBe(modalViewId));
    fireEvent.click(screen.getByRole('button', { name: 'report effective modal' }));
    const permission = createObjectPermission(modalDatabaseId, Types.Database);

    await waitFor(() => expect(childPermission()).toEqual(permission));
    // The open page is not mounted again, so it does not report its child again.
    fireEvent.click(screen.getByRole('button', { name: 'open modal' }));
    expect(childPermission()).toEqual(permission);
  });

  it('closes an exactly revoked modal even when it has the route view id', async () => {
    const eventEmitter = new EventEmitter();

    renderBusinessLayer(eventEmitter, [createView(routeViewId)], routeViewId);

    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: 'open modal' }));
    expect(screen.getByTestId('modal-view-id').textContent).toBe(routeViewId);

    act(() => {
      eventEmitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: routeViewId });
    });

    await waitFor(() => {
      expect(screen.getByTestId('modal-view-id').textContent).toBe('');
      expect(screen.getByTestId('no-access').textContent).toBe('true');
    });
  });

  it('discards the active child TTL verdict and re-probes after an ancestor access change', async () => {
    const eventEmitter = new EventEmitter();
    const childView = createView(routeViewId);

    (AccessService.getObjectPermission as jest.Mock)
      .mockResolvedValueOnce(createObjectPermission(routeViewId))
      .mockResolvedValueOnce(createObjectPermission(routeViewId, Types.Document, { can_read: false }));
    renderBusinessLayer(eventEmitter, [createView(parentViewId, [childView])]);

    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('no-access').textContent).toBe('false');

    act(() => {
      eventEmitter.emit(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: parentViewId });
    });

    await waitFor(() => {
      expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('no-access').textContent).toBe('true');
    });
    expect(AccessService.getObjectPermission).toHaveBeenLastCalledWith(workspaceId, routeViewId, Types.Document);
    expect(deleteCollabDB).toHaveBeenCalledWith(routeViewId, { destroyDoc: true });
  });

  it('re-probes and purges the active route after a broad permission change', async () => {
    const eventEmitter = new EventEmitter();

    (AccessService.getObjectPermission as jest.Mock)
      .mockResolvedValueOnce(createObjectPermission(routeViewId))
      .mockResolvedValueOnce(createObjectPermission(routeViewId, Types.Document, { can_read: false }));
    renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('no-access').textContent).toBe('false');

    act(() => {
      eventEmitter.emit(APP_EVENTS.PERMISSION_CHANGED, { objectId: 'workspace-group-id' });
    });

    await waitFor(() => {
      expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('no-access').textContent).toBe('true');
    });
    expect(ViewService.invalidateCache).toHaveBeenCalledWith(workspaceId, routeViewId);
    expect(deleteCollabDB).toHaveBeenCalledWith(routeViewId, { destroyDoc: true });
  });

  it('drops stale capabilities while a broad permission revalidation is pending', async () => {
    const eventEmitter = new EventEmitter();
    let resolveRevalidation!: (permission: CollabObjectPermission) => void;
    const pendingRevalidation = new Promise<CollabObjectPermission>((resolve) => {
      resolveRevalidation = resolve;
    });

    (AccessService.getObjectPermission as jest.Mock)
      .mockResolvedValueOnce(createObjectPermission(routeViewId))
      .mockReturnValueOnce(pendingRevalidation);
    renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

    await waitFor(() => expect(screen.getByTestId('object-permission').textContent).not.toBe('null'));

    act(() => {
      eventEmitter.emit(APP_EVENTS.PERMISSION_CHANGED, { objectId: 'workspace-group-id' });
    });

    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('object-permission').textContent).toBe('null');

    await act(async () => {
      resolveRevalidation(createObjectPermission(routeViewId, Types.Document, { can_write: false }));
      await pendingRevalidation;
    });

    expect(JSON.parse(screen.getByTestId('object-permission').textContent || 'null')).toEqual(
      createObjectPermission(routeViewId, Types.Document, { can_write: false })
    );
  });

  it('re-probes active permissions after reconnect, visibility recovery, and coming online', async () => {
    const eventEmitter = new EventEmitter() as AppEventEmitter;
    const visibilityState = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');

    eventEmitter.webSocketReadyState = WebSocket.OPEN;
    (AccessService.getObjectPermission as jest.Mock)
      .mockResolvedValueOnce(createObjectPermission(routeViewId))
      .mockResolvedValueOnce(createObjectPermission(routeViewId, Types.Document, { can_write: false }))
      .mockResolvedValueOnce(createObjectPermission(routeViewId, Types.Document, { can_comment: false }))
      .mockResolvedValueOnce(createObjectPermission(routeViewId, Types.Document, { can_share: false }));
    renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(1));

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(1);

    visibilityState.mockReturnValue('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(2));
    expect(AccessService.invalidateObjectPermissionRequests).toHaveBeenCalledWith(workspaceId);

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(3));

    act(() => {
      eventEmitter.webSocketReadyState = WebSocket.CONNECTING;
      eventEmitter.emit(APP_EVENTS.WEBSOCKET_STATUS, WebSocket.CONNECTING);
      eventEmitter.webSocketReadyState = WebSocket.OPEN;
      eventEmitter.emit(APP_EVENTS.WEBSOCKET_STATUS, WebSocket.OPEN);
    });
    await waitFor(() => {
      expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(4);
      expect(JSON.parse(screen.getByTestId('object-permission').textContent || 'null')).toEqual(
        createObjectPermission(routeViewId, Types.Document, { can_share: false })
      );
    });
    expect(AccessService.invalidateObjectPermissionRequests).toHaveBeenCalledTimes(3);
    visibilityState.mockRestore();
  });

  it.each<[string, (eventEmitter: AppEventEmitter) => void]>([
    ['a return to the tab', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['coming online', () => window.dispatchEvent(new Event('online'))],
    [
      'a websocket reconnect',
      (eventEmitter) => {
        eventEmitter.webSocketReadyState = WebSocket.CONNECTING;
        eventEmitter.emit(APP_EVENTS.WEBSOCKET_STATUS, WebSocket.CONNECTING);
        eventEmitter.webSocketReadyState = WebSocket.OPEN;
        eventEmitter.emit(APP_EVENTS.WEBSOCKET_STATUS, WebSocket.OPEN);
      },
    ],
  ])('keeps verified capabilities while re-probing after %s', async (_trigger, revalidate) => {
    const eventEmitter = new EventEmitter() as AppEventEmitter;
    const visibilityState = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const verified = createObjectPermission(routeViewId);
    const downgraded = createObjectPermission(routeViewId, Types.Document, { can_write: false });
    let resolveRevalidation!: (permission: CollabObjectPermission) => void;
    const pendingRevalidation = new Promise<CollabObjectPermission>((resolve) => {
      resolveRevalidation = resolve;
    });

    try {
      eventEmitter.webSocketReadyState = WebSocket.OPEN;
      (AccessService.getObjectPermission as jest.Mock)
        .mockResolvedValueOnce(verified)
        .mockReturnValueOnce(pendingRevalidation);
      renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

      await waitFor(() => {
        expect(JSON.parse(screen.getByTestId('object-permission').textContent || 'null')).toEqual(verified);
      });

      act(() => {
        revalidate(eventEmitter);
      });

      // Nothing says access changed, so the page keeps its capabilities instead
      // of flipping to read-only until the server answers.
      await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(2));
      expect(JSON.parse(screen.getByTestId('object-permission').textContent || 'null')).toEqual(verified);

      // A downgrade still applies as soon as it arrives.
      await act(async () => {
        resolveRevalidation(downgraded);
        await pendingRevalidation;
      });
      expect(JSON.parse(screen.getByTestId('object-permission').textContent || 'null')).toEqual(downgraded);
      expect(screen.getByTestId('no-access').textContent).toBe('false');
    } finally {
      visibilityState.mockRestore();
    }
  });

  it('refreshes sidebar lists and hides the old breadcrumb when a page becomes unavailable', async () => {
    const eventEmitter = new EventEmitter();

    (AccessService.getObjectPermission as jest.Mock)
      .mockResolvedValueOnce(createObjectPermission(routeViewId))
      .mockResolvedValueOnce(createObjectPermission(routeViewId, Types.Document, { can_read: false }))
      .mockResolvedValueOnce(createObjectPermission(routeViewId));
    const page = createView(routeViewId);

    renderBusinessLayer(eventEmitter, [page], modalViewId, undefined, [], [page]);

    const crumbs = () => JSON.parse(screen.getByTestId('breadcrumbs').textContent || '[]') as string[];

    await waitFor(() => expect(screen.getByTestId('object-permission').textContent).not.toBe('null'));
    expect(crumbs()).toEqual([routeViewId]);
    expect(loadOutline).not.toHaveBeenCalled();
    expect(loadFavoriteViews).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(screen.getByTestId('no-access').textContent).toBe('true'));
    expect(crumbs()).toEqual([]);
    expect(loadOutline).toHaveBeenCalledWith(workspaceId, false);
    expect(loadViewChildren).not.toHaveBeenCalled();
    expect(loadFavoriteViews).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(screen.getByTestId('no-access').textContent).toBe('false'));
    expect(crumbs()).toEqual([routeViewId]);
    expect(loadOutline).toHaveBeenCalledTimes(1);
    expect(loadFavoriteViews).toHaveBeenCalledTimes(1);
  });

  it('refreshes the expanded parent once when a denied page is below the root outline depth', async () => {
    const page = createView(routeViewId);
    const parent = createView(parentViewId, [page, createView(modalViewId)]);
    const root = [5, 4, 3, 2, 1].reduce((child, depth) => createView(`level-${depth}`, [child]), parent);

    (AccessService.getObjectPermission as jest.Mock)
      .mockResolvedValueOnce(createObjectPermission(routeViewId))
      .mockImplementation(resolveObjectPermission({ can_read: false }));
    const workspace = renderBusinessLayer(new EventEmitter(), [root], modalViewId, undefined, [], [page]);

    workspace.loadedViewIds.add(parentViewId);
    await waitFor(() => expect(screen.getByTestId('object-permission').textContent).not.toBe('null'));
    expect(loadViewChildren).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(loadViewChildren).toHaveBeenCalledWith(parentViewId));

    // Favorites refresh first, while the shallow outline preserves the loaded children.
    workspace.favoriteViews = [];
    workspace.outline = [{ ...root }];
    workspace.stableOutlineRef.current = workspace.outline;
    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(3));
    expect(loadOutline).toHaveBeenCalledTimes(1);
    expect(loadViewChildren).toHaveBeenCalledTimes(1);
    expect(loadFavoriteViews).toHaveBeenCalledTimes(1);
  });

  it('drops retained capabilities when a background re-probe is denied', async () => {
    const eventEmitter = new EventEmitter();

    (AccessService.getObjectPermission as jest.Mock)
      .mockResolvedValueOnce(createObjectPermission(routeViewId))
      .mockRejectedValueOnce({ code: ERROR_CODE.NOT_HAS_PERMISSION });
    renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

    await waitFor(() => expect(screen.getByTestId('object-permission').textContent).not.toBe('null'));

    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    // The denial carries no permission body, so the retained capabilities must
    // not survive behind the no-access page.
    await waitFor(() => {
      expect(screen.getByTestId('no-access').textContent).toBe('true');
      expect(screen.getByTestId('object-permission').textContent).toBe('null');
    });
    expect(deleteCollabDB).toHaveBeenCalledWith(routeViewId, { destroyDoc: true });
  });

  it('keeps the held capability object when a background re-probe confirms it', async () => {
    const eventEmitter = new EventEmitter();
    const seen: Array<CollabObjectPermission | undefined> = [];

    function PermissionIdentityProbe() {
      const permission = useContext(AppNavigationContext)?.objectPermissions?.[routeViewId];

      if (seen[seen.length - 1] !== permission) seen.push(permission);
      return <span data-testid={'object-permission'}>{JSON.stringify(permission ?? null)}</span>;
    }

    renderBusinessLayer(eventEmitter, [createView(routeViewId)], modalViewId, <PermissionIdentityProbe />);
    await waitFor(() => expect(screen.getByTestId('object-permission').textContent).not.toBe('null'));

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(2));
    // Let the whole probe chain settle; an unchanged answer has no visible signal to wait for.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // An equal answer is a new object; consumers must not see it as a change.
    expect(seen).toEqual([createObjectPermission(routeViewId)]);
  });

  it('re-probes the active route when access is restored', async () => {
    const eventEmitter = new EventEmitter();

    (AccessService.getObjectPermission as jest.Mock)
      .mockResolvedValueOnce(createObjectPermission(routeViewId, Types.Document, { can_read: false }))
      .mockResolvedValueOnce(createObjectPermission(routeViewId));
    renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

    await waitFor(() => expect(screen.getByTestId('no-access').textContent).toBe('true'));

    act(() => {
      eventEmitter.emit(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: routeViewId });
    });

    await waitFor(() => {
      expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('no-access').textContent).toBe('false');
      expect(JSON.parse(screen.getByTestId('object-permission').textContent || 'null')).toEqual(
        createObjectPermission(routeViewId)
      );
    });
  });

  it('ignores an older allowed probe after a broad permission change denies the route', async () => {
    const eventEmitter = new EventEmitter();
    let resolveInitialProbe!: (permission: CollabObjectPermission) => void;
    const initialProbe = new Promise<CollabObjectPermission>((resolve) => {
      resolveInitialProbe = resolve;
    });

    (AccessService.getObjectPermission as jest.Mock)
      .mockReturnValueOnce(initialProbe)
      .mockResolvedValueOnce(createObjectPermission(routeViewId, Types.Document, { can_read: false }));
    renderBusinessLayer(eventEmitter, [createView(routeViewId)]);

    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(1));
    act(() => {
      eventEmitter.emit(APP_EVENTS.PERMISSION_CHANGED, { objectId: 'workspace-group-id' });
    });

    await waitFor(() => {
      expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('no-access').textContent).toBe('true');
    });
    expect(AccessService.invalidateObjectPermissionRequests).toHaveBeenCalledWith(workspaceId);

    await act(async () => {
      resolveInitialProbe(createObjectPermission(routeViewId));
      await initialProbe;
    });

    expect(screen.getByTestId('no-access').textContent).toBe('true');
    expect(deleteCollabDB).toHaveBeenCalledWith(routeViewId, { destroyDoc: true });
  });

  it('re-probes and closes an active modal after a broad permission change', async () => {
    const eventEmitter = new EventEmitter();
    let modalCanRead = true;

    (AccessService.getObjectPermission as jest.Mock).mockImplementation(
      (_workspaceId: string, objectId: string, collabType: Types) =>
        Promise.resolve(
          createObjectPermission(objectId, collabType, { can_read: objectId !== modalViewId || modalCanRead })
        )
    );
    renderBusinessLayer(eventEmitter, [createView(routeViewId), createView(modalViewId)]);

    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'open modal' }));
    await waitFor(() => {
      expect(
        (AccessService.getObjectPermission as jest.Mock).mock.calls.filter(([, objectId]) => objectId === modalViewId)
      ).toHaveLength(1);
      expect(screen.getByTestId('modal-view-id').textContent).toBe(modalViewId);
    });

    modalCanRead = false;
    act(() => {
      eventEmitter.emit(APP_EVENTS.PERMISSION_CHANGED, { objectId: 'workspace-group-id' });
    });

    await waitFor(() => {
      expect(
        (AccessService.getObjectPermission as jest.Mock).mock.calls.filter(([, objectId]) => objectId === routeViewId)
      ).toHaveLength(2);
      expect(
        (AccessService.getObjectPermission as jest.Mock).mock.calls.filter(([, objectId]) => objectId === modalViewId)
      ).toHaveLength(2);
      expect(screen.getByTestId('modal-view-id').textContent).toBe('');
    });
    expect(ViewService.invalidateCache).toHaveBeenCalledWith(workspaceId, modalViewId);
    expect(deleteCollabDB).toHaveBeenCalledWith(modalViewId, { destroyDoc: true });
    expect(screen.getByTestId('no-access').textContent).toBe('false');
  });

  // A guest holds view-level access without workspace membership, so the
  // workspace-scoped view endpoint 403s while the object-permission API still
  // grants read. Resolving the probe target must not turn that into a denial.
  it.each([{ code: 403 }, { code: 1012 }])(
    'allows a shared view when metadata resolution fails with %p but permission grants read',
    async (metadataError) => {
      const eventEmitter = new EventEmitter();

      (ViewService.get as jest.Mock).mockRejectedValue(metadataError);
      // Empty outline: the shared page has not been folded into the guest's
      // outline yet, which is what forces the network metadata lookup.
      renderBusinessLayer(eventEmitter, []);

      await waitFor(() => {
        expect(AccessService.getObjectPermission).toHaveBeenCalledWith(workspaceId, routeViewId, Types.Document);
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByTestId('no-access').textContent).toBe('false');
      expect(deleteCollabDB).not.toHaveBeenCalled();
      expect(ViewService.invalidateCache).not.toHaveBeenCalled();
    }
  );

  it('still denies when metadata resolution fails and permission refuses read', async () => {
    const eventEmitter = new EventEmitter();

    (ViewService.get as jest.Mock).mockRejectedValue({ code: 403 });
    (AccessService.getObjectPermission as jest.Mock).mockImplementation(resolveObjectPermission({ can_read: false }));

    renderBusinessLayer(eventEmitter, []);

    await waitFor(() => {
      expect(screen.getByTestId('no-access').textContent).toBe('true');
    });
    expect(deleteCollabDB).toHaveBeenCalledWith(routeViewId, { destroyDoc: true });
  });

  it('walks breadcrumb fallback ancestors once while the route view stays unresolved across outline updates', async () => {
    const eventEmitter = new EventEmitter();
    const routeView = { ...createView(routeViewId), parent_view_id: parentViewId };

    (ViewService.get as jest.Mock).mockImplementation((_workspaceId: string, id: string) =>
      id === routeViewId ? Promise.resolve(routeView) : Promise.reject({ code: 403 })
    );
    (useSyncInternal as jest.Mock).mockReturnValue({
      eventEmitter,
      awarenessMap: {},
      flushAllSync: jest.fn(),
      revertCollabVersion: jest.fn(),
      scheduleDeferredCleanup: jest.fn(),
      syncAllToServer: jest.fn(),
    });

    // Production keeps one stable ref object; only the outline array identity
    // changes across refreshes.
    const stableOutlineRef = { current: [] as View[] } as MutableRefObject<View[]>;
    const makeWorkspaceData = () => {
      const outline = [createView(modalViewId)];

      stableOutlineRef.current = outline;
      return {
        outline,
        favoriteViews: [],
        recentViews: [],
        trashList: [],
        workspaceDatabases: {},
        stableOutlineRef,
        loadedViewIds: new Set<string>(),
      };
    };

    (useWorkspaceData as jest.Mock).mockReturnValue(makeWorkspaceData());

    // Fresh elements per render — identical element references would let React
    // bail out of re-rendering the layer, hiding the outline identity change.
    const makeTree = () => (
      <MemoryRouter
        initialEntries={[`/${routeViewId}`]}
      >
        <Routes>
          <Route
            path={'/:viewId'}
            element={
              <AppBusinessLayer>
                <NavigationProbe modalTargetId={modalViewId} />
              </AppBusinessLayer>
            }
          />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(makeTree());

    const parentFetchCount = () =>
      (ViewService.get as jest.Mock).mock.calls.filter(([, id]) => id === parentViewId).length;

    await waitFor(() => {
      expect(parentFetchCount()).toBe(1);
    });

    // A new outline identity that still cannot resolve the route view must not
    // re-walk the ancestor chain — that would refire one request per ancestor
    // (including permanently denied ones) on every sidebar refresh.
    (useWorkspaceData as jest.Mock).mockReturnValue(makeWorkspaceData());
    rerender(makeTree());

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(parentFetchCount()).toBe(1);
  });

  it('gives the mention index only each workspace’s own sources across a workspace switch', async () => {
    const otherWorkspaceId = '00000000-0000-4000-8000-0000000000ff';
    const workspaceOutline = [createView(routeViewId)];
    const workspaceTrash = [createView(modalViewId)];
    const otherRecent = [createView(modalViewId)];
    const stableOutlineRef = { current: workspaceOutline } as MutableRefObject<View[]>;
    const workspaceData = (outline: View[], trashList: View[] | undefined, recentViews: View[] | undefined) => ({
      outline,
      favoriteViews: [],
      recentViews,
      trashList,
      workspaceDatabases: {},
      stableOutlineRef,
      loadedViewIds: new Set<string>(),
    });
    const viewIds = (id: string) => getMentionLocalSnapshot(id).views.map((view) => view.viewId);
    const auth = (currentWorkspaceId: string) => ({
      currentWorkspaceId,
      isAuthenticated: true,
      onChangeWorkspace: jest.fn(),
      userWorkspaceInfo: { userId: 'requester-id' },
    });
    // Fresh elements per render, so React re-renders the layer.
    const makeTree = () => (
      <MemoryRouter
        initialEntries={[`/${routeViewId}`]}
      >
        <Routes>
          <Route
            path={'/:viewId'}
            element={
              <AppBusinessLayer>
                <NavigationProbe modalTargetId={modalViewId} />
              </AppBusinessLayer>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    clearMentionLocalIndex();
    // The route view leaves the outline after the switch, so the layer checks it with the server.
    (ViewService.get as jest.Mock).mockResolvedValue(createView(routeViewId));
    (useSyncInternal as jest.Mock).mockReturnValue({
      eventEmitter: new EventEmitter(),
      awarenessMap: {},
      flushAllSync: jest.fn(),
      revertCollabVersion: jest.fn(),
      scheduleDeferredCleanup: jest.fn(),
      syncAllToServer: jest.fn(),
    });
    (useWorkspaceData as jest.Mock).mockReturnValue(workspaceData(workspaceOutline, workspaceTrash, []));

    const { rerender, unmount } = render(makeTree());

    expect(viewIds(workspaceId)).toEqual([routeViewId]);

    // `useWorkspaceData` resets the outline and the trash in an effect after a switch, so the first
    // render for the next workspace still returns the previous one's. Recent views are tagged with
    // their workspace, so they are unset until the next workspace's load.
    (useAuthInternal as jest.Mock).mockReturnValue(auth(otherWorkspaceId));
    (useWorkspaceData as jest.Mock).mockReturnValue(workspaceData(workspaceOutline, workspaceTrash, undefined));
    rerender(makeTree());

    expect(getMentionLocalSnapshot(workspaceId)).toBe(EMPTY_MENTION_LOCAL_SNAPSHOT);
    expect(getMentionLocalSnapshot(otherWorkspaceId).workspaceId).toBe(otherWorkspaceId);
    expect(viewIds(otherWorkspaceId)).toEqual([]);

    // The next workspace's own sources, once the data layer replaced the previous ones.
    const otherOutline = [createView(effectiveModalViewId)];

    (useWorkspaceData as jest.Mock).mockReturnValue(workspaceData(otherOutline, [], otherRecent));
    rerender(makeTree());
    expect(viewIds(otherWorkspaceId)).toEqual([effectiveModalViewId, modalViewId]);

    await act(async () => {
      await Promise.resolve();
    });
    unmount();
    expect(getMentionLocalSnapshot(otherWorkspaceId)).toBe(EMPTY_MENTION_LOCAL_SNAPSHOT);
  });

  // A space, member or group change reaches the app as PERMISSION_CHANGED on the sync layer's
  // emitter, naming no view the user lost. The layer gives that emitter to the index's sources.
  it('keeps a view only the recent views loaded before list out of the mention index after an access change', async () => {
    const eventEmitter = new EventEmitter();
    const outline = [createView(routeViewId)];
    const stableOutlineRef = { current: outline } as MutableRefObject<View[]>;
    // A page in a space the outline does not show: only the recent views list it.
    const recentViews = () => [{ ...createView(modalViewId), parent_view_id: parentViewId }];
    const workspaceData = (recent: View[]) => ({
      outline,
      favoriteViews: [],
      recentViews: recent,
      trashList: [],
      workspaceDatabases: {},
      stableOutlineRef,
      loadedViewIds: new Set<string>(),
    });
    const viewIds = () => getMentionLocalSnapshot(workspaceId).views.map((view) => view.viewId);
    // Fresh elements per render, so React re-renders the layer.
    const makeTree = () => (
      <MemoryRouter
        initialEntries={[`/${routeViewId}`]}
      >
        <Routes>
          <Route
            path={'/:viewId'}
            element={
              <AppBusinessLayer>
                <NavigationProbe modalTargetId={modalViewId} />
              </AppBusinessLayer>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    clearMentionLocalIndex();
    (useSyncInternal as jest.Mock).mockReturnValue({
      eventEmitter,
      awarenessMap: {},
      flushAllSync: jest.fn(),
      revertCollabVersion: jest.fn(),
      scheduleDeferredCleanup: jest.fn(),
      syncAllToServer: jest.fn(),
    });
    (useWorkspaceData as jest.Mock).mockReturnValue(workspaceData(recentViews()));

    const { rerender } = render(makeTree());

    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(1));
    expect(viewIds()).toEqual([routeViewId, modalViewId]);

    act(() => {
      eventEmitter.emit(APP_EVENTS.PERMISSION_CHANGED, { objectId: 'workspace-group-id' });
    });
    expect(viewIds()).toEqual([routeViewId]);
    await waitFor(() => expect(AccessService.getObjectPermission).toHaveBeenCalledTimes(2));

    // Recent views loaded since reflect the user's access.
    (useWorkspaceData as jest.Mock).mockReturnValue(workspaceData(recentViews()));
    rerender(makeTree());
    expect(viewIds()).toEqual([routeViewId, modalViewId]);
  });

  it.each(['row', 'subpage'])('uses the database path when a recent %s is also in Shared with me', async (page) => {
    const rowId = parentViewId;
    const subpage = {
      ...createView('00000000-0000-4000-8000-000000000006'),
      name: 'Notes',
      parent_view_id: rowId,
    };
    const row = {
      ...createView(rowId, page === 'row' ? [] : [subpage]),
      name: 'Dec 14 - Dec 27',
      parent_view_id: rowId,
      extra: {
        is_space: false,
        row_document: {
          source: { database_id: modalDatabaseId, database_view_id: modalViewId, row_id: 'row' },
        },
      },
    };
    const shared = {
      ...createView('shared', [row]),
      extra: { is_space: true, is_hidden_space: true },
    };
    const list = { ...createView(modalViewId), name: 'List', layout: ViewLayout.List, parent_view_id: effectiveModalViewId };
    const database = { ...createView(effectiveModalViewId, [list]), name: 'Weekly sync', parent_view_id: 'space' };
    const space = { ...createView('space', [database, createView(routeViewId)]), name: 'General', parent_view_id: workspaceId };
    const recent = page === 'row' ? row : subpage;

    (useViewOperations as jest.Mock).mockImplementation(function useTestViewOperations() {
      const navigate = useNavigate();

      return { awarenessMap: {}, toView: (id: string) => navigate('/' + id) };
    });

    renderBusinessLayer(new EventEmitter(), [space, shared], modalViewId, (
      <>
        <RecentViews recentViews={[recent]} loading={false} onClose={jest.fn()} />
        <NavigationProbe modalTargetId={modalViewId} />
      </>
    ));

    expect(screen.getByText('General')).toBeTruthy();
    expect(screen.queryByText('shared')).toBeNull();
    fireEvent.click(screen.getByText(recent.name));

    await waitFor(() => {
      expect(JSON.parse(screen.getByTestId('breadcrumbs').textContent || '[]')).toEqual([
        'space', effectiveModalViewId, modalViewId, rowId, ...(page === 'row' ? [] : [subpage.view_id]),
      ]);
    });
  });

  it.each(['missing', 'partial'])(
    'connects a row subpage breadcrumb to its source database with a %s outline path',
    async (outlinePath) => {
      const rowView = {
        ...createView(parentViewId),
        parent_view_id: parentViewId,
        extra: {
          row_document: {
            source: { database_id: modalDatabaseId, database_view_id: modalViewId, row_id: 'row' },
          },
        },
      };
      const subpage = { ...createView(routeViewId), parent_view_id: parentViewId };
      const database = { ...createView(modalViewId), parent_view_id: effectiveModalViewId };
      const space = { ...createView(effectiveModalViewId, [database]), parent_view_id: workspaceId };

      (ViewService.get as jest.Mock).mockImplementation(async (_workspaceId: string, id: string) => {
        if (id === routeViewId) return subpage;
        if (id === parentViewId) return rowView;
        throw new Error(`Unexpected view lookup: ${id}`);
      });

      const outline = outlinePath === 'partial'
        ? [space, { ...rowView, parent_view_id: undefined, children: [subpage] }]
        : [space];

      renderBusinessLayer(new EventEmitter(), outline);

      await waitFor(() => {
        expect(JSON.parse(screen.getByTestId('breadcrumbs').textContent || '[]')).toEqual([
          effectiveModalViewId, modalViewId, parentViewId, routeViewId,
        ]);
      });
    }
  );

  describe('when the view that was stored with a row is gone', () => {
    const rowId = '7bfad25e-2ba1-4d61-8ee2-4c61099df01a';
    const goneViewId = '00000000-0000-4000-8000-000000000006';
    const source = { database_id: modalDatabaseId, database_view_id: goneViewId, row_id: rowId };
    const rowPage = { ...createView(rowDocumentIdFromRowId(rowId)), extra: { row_document: { source } } };
    const tab = { ...createView(modalViewId), layout: ViewLayout.Grid, parent_view_id: effectiveModalViewId };

    function serverHas(...views: View[]) {
      (useViewOperations as jest.Mock).mockReturnValue({
        awarenessMap: {},
        getViewIdFromDatabaseId: async (databaseId: string) => (databaseId === modalDatabaseId ? modalViewId : null),
      });
      const load = async (_workspaceId: string, id: string) => {
        const view = views.find(({ view_id }) => view_id === id);

        if (!view) throw handleAPIError({ code: -2, message: 'Record not found' });
        return view;
      };

      (ViewService.get as jest.Mock).mockImplementation(load);
      (ViewService.refresh as jest.Mock).mockImplementation(load);
    }

    it('connects the breadcrumb of the row page to another view of its database', async () => {
      const subpage = { ...createView(routeViewId), parent_view_id: rowPage.view_id };
      const database = { ...createView(effectiveModalViewId), parent_view_id: workspaceId };

      serverHas(subpage, rowPage, tab);
      renderBusinessLayer(new EventEmitter(), [database]);

      await waitFor(() => {
        expect(JSON.parse(screen.getByTestId('breadcrumbs').textContent || '[]')).toEqual([
          effectiveModalViewId, modalViewId, rowPage.view_id, routeViewId,
        ]);
      });
    });

    it.each(['missing', 'in the trash'])('opens a linked row through another view when that of a widget is %s', async (state) => {
      const widgetView = { ...createView(routeViewId), extra: { is_space: false, dashboard_owner: 'dashboard' } };
      const trash = state === 'missing' ? [] : [widgetView];

      serverHas(rowPage, tab);
      renderBusinessLayer(new EventEmitter(), [], modalViewId, undefined, trash, [], `?r=${rowId}`);

      await waitFor(() => {
        expect(screen.getByTestId('location').textContent).toBe(`/app/${workspaceId}/${modalViewId}?r=${rowId}`);
      });
    });
  });
});
