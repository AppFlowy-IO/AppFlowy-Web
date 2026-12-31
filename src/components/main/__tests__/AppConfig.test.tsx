import { act, render, screen, waitFor } from '@testing-library/react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useContext } from 'react';

import { clearMeetingBackups } from '@/application/integrations/meeting-recovery';
import { UserService } from '@/application/services/domains';
import { clearHttpResponseCaches } from '@/application/services/js-services/http/core';
import { emit, EventType } from '@/application/session';
import { signOutCurrentUser } from '@/application/session/sign-out';
import { mentionPickMemoryStorageKey } from '@/components/editor/components/panels/mention-panel/mentionPickMemory';
import { AFConfigContext } from '@/components/main/app.hooks';
import { useServerErrorCatalog } from '@/components/main/hooks/useServerErrorCatalog';
import { useUserTimezone } from '@/components/main/hooks/useUserTimezone';
import { useAppLanguage } from '@/components/main/useAppLanguage';
import { clearDisplaySizeImageCache } from '@/utils/display-size-image-cache';

import AppConfig from '../AppConfig';

let mockTokenValid = false;
let mockUserId: string | undefined = 'user-1';

jest.mock('@/application/integrations/meeting-recovery', () => ({ clearMeetingBackups: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/utils/display-size-image-cache', () => ({ clearDisplaySizeImageCache: jest.fn() }));

jest.mock('dexie-react-hooks', () => ({
  useLiveQuery: jest.fn(() => undefined),
}));

jest.mock('notistack', () => ({
  useSnackbar: () => ({
    enqueueSnackbar: jest.fn(),
    closeSnackbar: jest.fn(),
  }),
}));

jest.mock('@/application/db', () => ({
  clearData: jest.fn(),
  db: {
    users: {
      get: jest.fn(),
      put: jest.fn(),
    },
  },
}));

jest.mock('@/application/services/domains', () => ({
  UserService: {
    getCurrent: jest.fn(),
    updateProfile: jest.fn(),
  },
}));

jest.mock('@/application/services/js-services/http/core', () => ({
  clearHttpResponseCaches: jest.fn(),
  initAPIService: jest.fn(),
}));

// Mirrors the real module: a stored token only parses when it resolves to a
// stable user id, so "no user identity" and "no token" are the same outcome.
jest.mock('@/application/session/token', () => ({
  invalidToken: jest.fn(),
  getTokenParsed: jest.fn(() =>
    mockTokenValid && mockUserId
      ? {
          access_token: 'access-token',
          expires_at: 1,
          refresh_token: 'refresh-token',
          user: { id: mockUserId, email: 'person@example.com' },
        }
      : null
  ),
}));

jest.mock('@/components/main/hooks/useUserTimezone', () => ({
  useUserTimezone: jest.fn(),
}));

jest.mock('@/components/main/hooks/useServerErrorCatalog', () => ({
  useServerErrorCatalog: jest.fn(),
}));

jest.mock('@/components/main/useAppLanguage', () => ({
  useAppLanguage: jest.fn(),
}));

jest.mock('@/utils/log', () => ({
  Log: {
    debug: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  },
}));

function AuthenticationState() {
  const config = useContext(AFConfigContext);

  return (
    <>
      <div data-testid='authentication-state'>{String(config?.isAuthenticated)}</div>
      <div data-testid='authenticated-user-id'>{config?.authenticatedUserId ?? 'none'}</div>
    </>
  );
}

describe('AppConfig authentication startup', () => {
  it('mounts public error catalog loading before authentication', () => {
    mockTokenValid = false;
    render(<AppConfig><AuthenticationState /></AppConfig>);
    expect(screen.getByTestId('authentication-state').textContent).toBe('false');
    expect(useServerErrorCatalog).toHaveBeenCalledWith('https://test.appflowy.cloud');
  });

  const mockGetCurrent = UserService.getCurrent as jest.MockedFunction<typeof UserService.getCurrent>;
  const mockUpdateProfile = UserService.updateProfile as jest.MockedFunction<typeof UserService.updateProfile>;
  const mockUseUserTimezone = useUserTimezone as jest.MockedFunction<typeof useUserTimezone>;
  const mockClearHttpResponseCaches = clearHttpResponseCaches as jest.MockedFunction<typeof clearHttpResponseCaches>;

  beforeEach(() => {
    jest.clearAllMocks();
    (useLiveQuery as jest.Mock).mockReturnValue(undefined);
    localStorage.clear();
    sessionStorage.clear();
    mockTokenValid = false;
    mockUserId = 'user-1';
    mockUseUserTimezone.mockReturnValue({
      timezone: 'Asia/Shanghai',
      offset: 480,
      offsetString: 'UTC+08:00',
      locale: 'en-US',
    });
    mockGetCurrent.mockImplementation(
      async () =>
        ({
          uuid: mockUserId,
          email: 'person@example.com',
          name: 'Person',
          metadata: {},
        } as never)
    );
    mockUpdateProfile.mockResolvedValue(undefined as never);
  });

  it('uses one profile request for startup caching and timezone initialization', async () => {
    mockTokenValid = true;

    render(
      <AppConfig>
        <AuthenticationState />
      </AppConfig>
    );

    expect(screen.getByTestId('authentication-state').textContent).toBe('true');
    await waitFor(() => expect(mockUpdateProfile).toHaveBeenCalledTimes(1));

    expect(mockGetCurrent).toHaveBeenCalledTimes(1);
    expect(mockUpdateProfile).toHaveBeenCalledWith(
      expect.objectContaining({
        timezone: expect.objectContaining({ default_timezone: 'Asia/Shanghai' }),
      })
    );
  });

  it('applies the active account language without opening Settings', async () => {
    mockTokenValid = true;
    (useLiveQuery as jest.Mock).mockReturnValue({ uuid: 'user-1', metadata: { language: 'fr-FR' } });

    const { rerender } = render(<AppConfig><AuthenticationState /></AppConfig>);

    await waitFor(() => expect(useAppLanguage).toHaveBeenLastCalledWith('fr-FR'));
    // Dexie can still expose the old profile during an account change.
    mockUserId = 'user-2';
    act(() => { emit(EventType.SESSION_VALID); });
    expect(useAppLanguage).toHaveBeenLastCalledWith(undefined);
    (useLiveQuery as jest.Mock).mockReturnValue({ uuid: 'user-2', metadata: { language: 'ja-JP' } });
    rerender(<AppConfig><AuthenticationState /></AppConfig>);
    await waitFor(() => expect(useAppLanguage).toHaveBeenLastCalledWith('ja-JP'));
  });

  it('reacts to a same-tab invalidation without delayed token polling', async () => {
    mockTokenValid = true;

    render(
      <AppConfig>
        <AuthenticationState />
      </AppConfig>
    );

    expect(screen.getByTestId('authentication-state').textContent).toBe('true');

    act(() => {
      emit(EventType.SESSION_INVALID);
    });

    expect(screen.getByTestId('authentication-state').textContent).toBe('false');
    expect(mockClearHttpResponseCaches).toHaveBeenCalledTimes(1);
  });

  it('synchronizes a login performed in another tab from the token storage event', async () => {
    render(
      <AppConfig>
        <AuthenticationState />
      </AppConfig>
    );

    expect(screen.getByTestId('authentication-state').textContent).toBe('false');

    mockTokenValid = true;
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'token' }));
    });

    expect(screen.getByTestId('authentication-state').textContent).toBe('true');
    await waitFor(() => expect(mockGetCurrent).toHaveBeenCalledTimes(1));
  });

  it('refreshes user-scoped state when another tab switches accounts', async () => {
    mockTokenValid = true;

    render(
      <AppConfig>
        <AuthenticationState />
      </AppConfig>
    );

    await waitFor(() => expect(mockGetCurrent).toHaveBeenCalledTimes(1));

    mockUserId = 'user-2';
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'token' }));
    });

    await waitFor(() => expect(mockGetCurrent).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId('authenticated-user-id').textContent).toBe('user-2');
    expect(mockClearHttpResponseCaches).toHaveBeenCalledTimes(1);
    expect(clearDisplaySizeImageCache).toHaveBeenCalledTimes(1);
  });

  it('keeps user-scoped caches for a same-account token refresh from another tab', async () => {
    mockTokenValid = true;

    render(
      <AppConfig>
        <AuthenticationState />
      </AppConfig>
    );

    await waitFor(() => expect(mockGetCurrent).toHaveBeenCalledTimes(1));

    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'token' }));
    });

    expect(screen.getByTestId('authentication-state').textContent).toBe('true');
    expect(screen.getByTestId('authenticated-user-id').textContent).toBe('user-1');
    expect(mockClearHttpResponseCaches).not.toHaveBeenCalled();
    expect(clearDisplaySizeImageCache).not.toHaveBeenCalled();
    // Same identity: the profile effect does not re-run.
    expect(mockGetCurrent).toHaveBeenCalledTimes(1);
  });

  it('signs out and clears caches when another tab stores a token without a user identity', async () => {
    mockTokenValid = true;

    render(
      <AppConfig>
        <AuthenticationState />
      </AppConfig>
    );

    await waitFor(() => expect(mockGetCurrent).toHaveBeenCalledTimes(1));

    mockUserId = undefined;
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'token' }));
    });

    expect(screen.getByTestId('authentication-state').textContent).toBe('false');
    expect(screen.getByTestId('authenticated-user-id').textContent).toBe('none');
    expect(mockClearHttpResponseCaches).toHaveBeenCalledTimes(1);
  });

  it('clears the signed-in account’s local meeting audio on explicit sign-out', () => {
    mockTokenValid = true;
    mockUserId = 'recording-owner';
    render(
      <AppConfig>
        <AuthenticationState />
      </AppConfig>
    );
    signOutCurrentUser(7);
    expect(clearMeetingBackups).toHaveBeenCalledWith('recording-owner', { keepSessionMarkers: true });
    expect(clearMeetingBackups).toHaveBeenCalledTimes(1);
  });

  it("removes the @-mention pick memory of the user who signs out, and nobody else's", () => {
    const mine = mentionPickMemoryStorageKey('workspace-1', '7') ?? '';
    const theirs = mentionPickMemoryStorageKey('workspace-1', '8') ?? '';
    const store = () => [mine, theirs].forEach((key) => localStorage.setItem(key, '{"v":1,"e":[]}'));
    const { unmount } = render(
      <AppConfig>
        <AuthenticationState />
      </AppConfig>
    );

    store();
    signOutCurrentUser('7');
    expect(localStorage.getItem(mine)).toBeNull();
    expect(localStorage.getItem(theirs)).not.toBeNull();

    // The app root registered the cleanup, so it goes with the root.
    unmount();
    store();
    signOutCurrentUser('7');
    expect(localStorage.getItem(mine)).not.toBeNull();
  });
});
