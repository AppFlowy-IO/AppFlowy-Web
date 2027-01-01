import { act, render, screen, waitFor } from '@testing-library/react';
import { useContext } from 'react';

import { UserService, WorkspaceService, AuthService } from '@/application/services/domains';
import { invalidToken } from '@/application/session/token';
import { type UserWorkspaceInfo } from '@/application/types';
import { AppProvider } from '@/components/app/AppProvider';
import { AuthInternalContext, type AuthInternalContextType } from '@/components/app/contexts/AuthInternalContext';
import { AppAuthLayer } from '@/components/app/layers/AppAuthLayer';
import { AFConfigContext } from '@/components/main/app.hooks';

const mockNavigate = jest.fn();
let mockWorkspaceId: string | undefined;
let mockPathname = '/login';

jest.mock('react-router-dom', () => ({
  useLocation: () => ({ pathname: mockPathname }),
  useNavigate: () => mockNavigate,
  useParams: () => ({ workspaceId: mockWorkspaceId }),
}));

jest.mock('@/application/session/token', () => ({
  invalidToken: jest.fn(),
}));

jest.mock('@/application/services/domains', () => ({
  AuthService: {
    getServerInfo: jest.fn(),
  },
  UserService: {
    getWorkspaceInfo: jest.fn(),
  },
  WorkspaceService: {
    open: jest.fn(),
  },
}));

// AppProvider composes the workspace layers under AppAuthLayer; they are
// irrelevant to these tests, so render their children directly.
jest.mock('@/components/app/layers/AppSyncLayer', () => ({
  AppSyncLayer: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('@/components/app/layers/AppBusinessLayer', () => ({
  AppBusinessLayer: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });

  return { promise, resolve, reject };
}

function createWorkspaceInfo(selectedWorkspaceId: string): UserWorkspaceInfo {
  return {
    selectedWorkspace: { id: selectedWorkspaceId },
    workspaces: [{ id: 'workspace-old' }, { id: 'workspace-new' }],
  } as UserWorkspaceInfo;
}

describe('AppAuthLayer workspace info loading', () => {
  const mockGetWorkspaceInfo = UserService.getWorkspaceInfo as jest.MockedFunction<typeof UserService.getWorkspaceInfo>;
  const mockOpenWorkspace = WorkspaceService.open as jest.MockedFunction<typeof WorkspaceService.open>;
  const mockGetServerInfo = AuthService.getServerInfo as jest.MockedFunction<typeof AuthService.getServerInfo>;
  const mockInvalidToken = invalidToken as jest.MockedFunction<typeof invalidToken>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockWorkspaceId = undefined;
    mockPathname = '/login';
    window.history.replaceState({}, '', '/');
    mockGetServerInfo.mockResolvedValue({
      enable_page_history: true,
      ai_enabled: true,
    } as never);
    mockOpenWorkspace.mockResolvedValue(undefined as never);
  });

  it.each([
    [undefined, false],
    [false, false],
    [true, true],
  ])('gates database history on the server capability (%s)', async (history, enabled) => {
    mockGetWorkspaceInfo.mockResolvedValue(createWorkspaceInfo('workspace-old'));
    mockGetServerInfo.mockResolvedValue({ enable_page_history: true,
      enable_database_history: history });
    function Capability() {
      return <span data-testid='database-history-enabled'>{String(useContext(AuthInternalContext)?.enableDatabaseHistory)}</span>;
    }

    render(<AFConfigContext.Provider value={{ isAuthenticated: true, updateCurrentUser: jest.fn(), openLoginModal: jest.fn() }}>
      <AppAuthLayer><Capability /></AppAuthLayer>
    </AFConfigContext.Provider>);
    await waitFor(() => expect(mockGetServerInfo).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByTestId('database-history-enabled').textContent).toBe(String(enabled)));
  });

  it('redirects an unauthenticated app route without timer-based polling', async () => {
    mockPathname = '/app/workspace-old';

    render(
      <AFConfigContext.Provider
        value={{
          isAuthenticated: false,
          updateCurrentUser: jest.fn(),
          openLoginModal: jest.fn(),
        }}
      >
        <AppAuthLayer>
          <div />
        </AppAuthLayer>
      </AFConfigContext.Provider>
    );

    await waitFor(() => expect(mockInvalidToken).toHaveBeenCalledTimes(1));
    expect(mockNavigate).toHaveBeenCalledWith(`/login?redirectTo=${encodeURIComponent(window.location.href)}`);
    expect(mockGetWorkspaceInfo).not.toHaveBeenCalled();
  });

  it.each([
    '/login?force=true',
    '/LOGIN?force=true',
    '/%6Cogin?force=true',
    '/auth/callback?type=oauth',
    '/auth/%63allback?type=oauth',
  ])('does not overwrite an explicit auth navigation when the router location is stale: %s', (liveUrl) => {
    mockPathname = '/app/workspace-old';
    window.history.replaceState({}, '', liveUrl);

    render(
      <AFConfigContext.Provider
        value={{
          isAuthenticated: false,
          updateCurrentUser: jest.fn(),
          openLoginModal: jest.fn(),
        }}
      >
        <AppAuthLayer>
          <div />
        </AppAuthLayer>
      </AFConfigContext.Provider>
    );

    expect(mockInvalidToken).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockGetWorkspaceInfo).not.toHaveBeenCalled();
  });

  it('remounts the account-scoped layers when authentication is invalidated or the account changes', async () => {
    mockGetWorkspaceInfo.mockResolvedValue(createWorkspaceInfo('workspace-old') as never);

    function CaptureAuthContext() {
      const authContext = useContext(AuthInternalContext);

      return (
        <div data-testid='selected-workspace'>{authContext?.userWorkspaceInfo?.selectedWorkspace.id ?? 'none'}</div>
      );
    }

    const renderApp = (config: { isAuthenticated: boolean; authenticatedUserId?: string }) => (
      <AFConfigContext.Provider
        value={{
          ...config,
          updateCurrentUser: jest.fn(),
          openLoginModal: jest.fn(),
        }}
      >
        <AppProvider>
          <CaptureAuthContext />
        </AppProvider>
      </AFConfigContext.Provider>
    );

    const view = render(renderApp({ isAuthenticated: true, authenticatedUserId: 'user-1' }));

    await waitFor(() => expect(screen.getByTestId('selected-workspace').textContent).toBe('workspace-old'));
    expect(mockGetWorkspaceInfo).toHaveBeenCalledTimes(1);

    // Sign-out: the workspace-scoped subtree unmounts in the same commit and
    // the fresh, unauthenticated layer does not load workspace info.
    view.rerender(renderApp({ isAuthenticated: false }));

    expect(screen.queryByTestId('selected-workspace')).toBeNull();
    expect(screen.getByRole('status', { name: 'Loading workspace' })).toBeTruthy();
    expect(mockGetWorkspaceInfo).toHaveBeenCalledTimes(1);

    // Sign-in as another account: a new layer instance loads from scratch.
    view.rerender(renderApp({ isAuthenticated: true, authenticatedUserId: 'user-2' }));

    await waitFor(() => expect(screen.getByTestId('selected-workspace').textContent).toBe('workspace-old'));
    expect(mockGetWorkspaceInfo).toHaveBeenCalledTimes(2);
  });

  it('forces a fresh workspace-info request after switching workspace and ignores stale responses', async () => {
    const staleWorkspaceInfo = createDeferred<UserWorkspaceInfo>();
    const freshWorkspaceInfo = createDeferred<UserWorkspaceInfo>();
    let latestAuthContext: AuthInternalContextType | null = null;

    mockGetWorkspaceInfo
      .mockReturnValueOnce(staleWorkspaceInfo.promise as never)
      .mockReturnValueOnce(freshWorkspaceInfo.promise as never);

    function CaptureAuthContext() {
      latestAuthContext = useContext(AuthInternalContext);

      return (
        <div data-testid='selected-workspace'>
          {latestAuthContext?.userWorkspaceInfo?.selectedWorkspace.id ?? 'none'}
        </div>
      );
    }

    render(
      <AFConfigContext.Provider
        value={{
          isAuthenticated: true,
          updateCurrentUser: jest.fn(),
          openLoginModal: jest.fn(),
        }}
      >
        <AppAuthLayer>
          <CaptureAuthContext />
        </AppAuthLayer>
      </AFConfigContext.Provider>
    );

    await waitFor(() => expect(mockGetWorkspaceInfo).toHaveBeenCalledTimes(1));

    let switchPromise!: Promise<void>;

    act(() => {
      switchPromise = latestAuthContext!.onChangeWorkspace('workspace-new');
    });

    await waitFor(() => expect(mockOpenWorkspace).toHaveBeenCalledWith('workspace-new'));
    await waitFor(() => expect(mockGetWorkspaceInfo).toHaveBeenCalledTimes(2));

    await act(async () => {
      freshWorkspaceInfo.resolve(createWorkspaceInfo('workspace-new'));
      await switchPromise;
    });

    expect(screen.getByTestId('selected-workspace').textContent).toBe('workspace-new');
    expect(mockNavigate).toHaveBeenCalledWith('/app/workspace-new');

    await act(async () => {
      staleWorkspaceInfo.resolve(createWorkspaceInfo('workspace-old'));
      await staleWorkspaceInfo.promise;
    });

    expect(screen.getByTestId('selected-workspace').textContent).toBe('workspace-new');
  });

  it('does not reopen the previous URL workspace while a manual switch settles', async () => {
    const callOrder: string[] = [];
    let latestAuthContext: AuthInternalContextType | null = null;

    mockWorkspaceId = 'workspace-old';
    mockNavigate.mockImplementation((path: string) => {
      callOrder.push(`navigate:${path}`);
      mockWorkspaceId = path.split('/')[2];
    });
    mockOpenWorkspace.mockImplementation(async (workspaceId: string) => {
      callOrder.push(`open:${workspaceId}`);
      return undefined as never;
    });
    mockGetWorkspaceInfo
      .mockResolvedValueOnce(createWorkspaceInfo('workspace-old') as never)
      .mockImplementationOnce(async () => {
        callOrder.push('refresh-workspace-info');
        return createWorkspaceInfo('workspace-new') as never;
      });

    function CaptureAuthContext() {
      latestAuthContext = useContext(AuthInternalContext);

      return (
        <div data-testid='selected-workspace'>
          {latestAuthContext?.userWorkspaceInfo?.selectedWorkspace.id ?? 'none'}
        </div>
      );
    }

    render(
      <AFConfigContext.Provider
        value={{
          isAuthenticated: true,
          updateCurrentUser: jest.fn(),
          openLoginModal: jest.fn(),
        }}
      >
        <AppAuthLayer>
          <CaptureAuthContext />
        </AppAuthLayer>
      </AFConfigContext.Provider>
    );

    await waitFor(() => expect(screen.getByTestId('selected-workspace').textContent).toBe('workspace-old'));

    await act(async () => {
      await latestAuthContext!.onChangeWorkspace('workspace-new');
    });

    expect(callOrder).toEqual(['open:workspace-new', 'refresh-workspace-info', 'navigate:/app/workspace-new']);
    expect(mockOpenWorkspace).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('selected-workspace').textContent).toBe('workspace-new');
  });

  it('keeps the connection error visible offline and resumes both reads on reconnect', async () => {
    jest.useFakeTimers();
    const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const failure = { code: -1, sourceDomain: 'transport', transportFailure: 'network' };

    mockGetWorkspaceInfo.mockRejectedValueOnce(failure).mockResolvedValue(createWorkspaceInfo('workspace-old'));
    mockGetServerInfo.mockRejectedValueOnce(failure);

    const view = render(
      <AFConfigContext.Provider value={{ isAuthenticated: true, updateCurrentUser: jest.fn(), openLoginModal: jest.fn() }}>
        <AppProvider>Workspace ready</AppProvider>
      </AFConfigContext.Provider>
    );

    try {
      await act(async () => jest.advanceTimersByTimeAsync(0));
      expect(screen.getByRole('alert').textContent).toContain('Unable to reach the server');
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        await jest.advanceTimersByTimeAsync(15000);
      });
      expect(mockGetWorkspaceInfo).toHaveBeenCalledTimes(1);
      expect(mockGetServerInfo).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert')).toBeTruthy();

      online.mockReturnValue(true);
      await act(async () => {
        window.dispatchEvent(new Event('online'));
      });
      expect(mockGetWorkspaceInfo).toHaveBeenCalledTimes(2);
      expect(mockGetServerInfo).toHaveBeenCalledTimes(2);
      expect(screen.getByText('Workspace ready')).toBeTruthy();
    } finally {
      view.unmount();
      online.mockRestore();
      jest.useRealTimers();
    }
  });

  it('preserves a terminal workspace response without automatically retrying it', async () => {
    jest.useFakeTimers();
    mockGetWorkspaceInfo.mockRejectedValueOnce({ sourceDomain: 'http', httpStatus: 403 });

    const view = render(
      <AFConfigContext.Provider value={{ isAuthenticated: true, updateCurrentUser: jest.fn(), openLoginModal: jest.fn() }}>
        <AppProvider>Workspace ready</AppProvider>
      </AFConfigContext.Provider>
    );

    try {
      await act(async () => jest.advanceTimersByTimeAsync(0));
      expect(screen.getByRole('alert').textContent).toContain('Unable to load workspace');
      await act(async () => {
        window.dispatchEvent(new Event('online'));
        await jest.advanceTimersByTimeAsync(15000);
      });
      expect(mockGetWorkspaceInfo).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('Workspace ready')).toBeNull();
    } finally {
      view.unmount();
      jest.useRealTimers();
    }
  });

  it('keeps sync limits unresolved and retries after a transient server-info failure', async () => {
    jest.useFakeTimers();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let latestAuthContext: AuthInternalContextType | null = null;

    mockGetWorkspaceInfo.mockResolvedValue(createWorkspaceInfo('workspace-old') as never);
    mockGetServerInfo
      .mockReset()
      .mockRejectedValueOnce(new Error('server unavailable'))
      .mockResolvedValueOnce({
        enable_page_history: true,
        ai_enabled: true,
        max_update_bytes: 8_000_000,
        max_slow_sync_update_bytes: 64_000_000,
      } as never);

    function CaptureAuthContext() {
      latestAuthContext = useContext(AuthInternalContext);
      return null;
    }

    const view = render(
      <AFConfigContext.Provider
        value={{
          isAuthenticated: true,
          updateCurrentUser: jest.fn(),
          openLoginModal: jest.fn(),
        }}
      >
        <AppAuthLayer>
          <CaptureAuthContext />
        </AppAuthLayer>
      </AFConfigContext.Provider>
    );

    try {
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(mockGetServerInfo).toHaveBeenCalledTimes(1);
      expect(latestAuthContext?.syncLimitsLoaded).toBe(false);
      expect(latestAuthContext?.databaseHistoryCapabilityLoaded).toBe(false);

      await act(async () => {
        await jest.advanceTimersByTimeAsync(1_000);
      });

      expect(mockGetServerInfo).toHaveBeenCalledTimes(2);
      expect(latestAuthContext?.syncLimitsLoaded).toBe(true);
      expect(latestAuthContext?.databaseHistoryCapabilityLoaded).toBe(true);
      expect(latestAuthContext?.maxUpdateBytes).toBe(8_000_000);
      expect(latestAuthContext?.maxSlowSyncUpdateBytes).toBe(64_000_000);
    } finally {
      view.unmount();
      errorSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('resolves legacy database capabilities on a missing server-info endpoint without enabling the slow lane', async () => {
    jest.useFakeTimers();
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    let latestAuthContext: AuthInternalContextType | null = null;

    mockGetWorkspaceInfo.mockResolvedValue(createWorkspaceInfo('workspace-old'));
    mockGetServerInfo.mockReset().mockRejectedValueOnce({ code: 404 }).mockResolvedValue({
      enable_page_history: true,
      enable_database_history: true,
      max_update_bytes: 8_000_000,
      max_slow_sync_update_bytes: 64_000_000,
    });

    function CaptureAuthContext() {
      latestAuthContext = useContext(AuthInternalContext);
      return null;
    }

    const view = render(
      <AFConfigContext.Provider
        value={{ isAuthenticated: true, updateCurrentUser: jest.fn(), openLoginModal: jest.fn() }}
      >
        <AppAuthLayer><CaptureAuthContext /></AppAuthLayer>
      </AFConfigContext.Provider>
    );

    try {
      expect(latestAuthContext?.databaseHistoryCapabilityLoaded).toBe(false);
      await act(async () => { await jest.advanceTimersByTimeAsync(0); });
      expect(latestAuthContext?.databaseHistoryCapabilityLoaded).toBe(true);
      expect(latestAuthContext?.enableDatabaseHistory).toBe(false);
      expect(latestAuthContext?.enablePageHistory).toBe(true);
      expect(latestAuthContext?.syncLimitsLoaded).toBe(false);
      expect(latestAuthContext?.maxUpdateBytes).toBeUndefined();
      expect(latestAuthContext?.maxSlowSyncUpdateBytes).toBeUndefined();

      // A later server upgrade must replace the legacy fallback with its
      // advertised restore fencing and upload limits without a page reload.
      await act(async () => { await jest.advanceTimersByTimeAsync(5 * 60_000); });
      expect(latestAuthContext?.databaseHistoryCapabilityLoaded).toBe(true);
      expect(latestAuthContext?.enableDatabaseHistory).toBe(true);
      expect(latestAuthContext?.syncLimitsLoaded).toBe(true);
      expect(latestAuthContext?.maxUpdateBytes).toBe(8_000_000);
      expect(latestAuthContext?.maxSlowSyncUpdateBytes).toBe(64_000_000);
    } finally {
      view.unmount();
      errorSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('aborts an in-flight server-info request when the auth layer unmounts', async () => {
    const serverInfo = createDeferred<Awaited<ReturnType<typeof AuthService.getServerInfo>>>();

    mockGetWorkspaceInfo.mockResolvedValue(createWorkspaceInfo('workspace-old') as never);
    mockGetServerInfo.mockReset().mockReturnValue(serverInfo.promise);

    const view = render(
      <AFConfigContext.Provider
        value={{
          isAuthenticated: true,
          updateCurrentUser: jest.fn(),
          openLoginModal: jest.fn(),
        }}
      >
        <AppAuthLayer>
          <div />
        </AppAuthLayer>
      </AFConfigContext.Provider>
    );

    await waitFor(() => expect(mockGetServerInfo).toHaveBeenCalledTimes(1));

    const signal = mockGetServerInfo.mock.calls[0][0];

    expect(signal?.aborted).toBe(false);
    view.unmount();
    expect(signal?.aborted).toBe(true);
  });
});
