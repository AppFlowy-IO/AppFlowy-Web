import { useLiveQuery } from 'dexie-react-hooks';
import { useSnackbar } from 'notistack';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { clearData, db } from '@/application/db';
import { clearMeetingBackups } from '@/application/integrations/meeting-recovery';
import { UserService } from '@/application/services/domains';
import { clearHttpResponseCaches, initAPIService } from '@/application/services/js-services/http/core';
import { EventType, on } from '@/application/session';
import { registerSignOutCleanup } from '@/application/session/sign-out';
import { getTokenParsed } from '@/application/session/token';
import { User } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { createInitialTimezone, UserTimezone } from '@/application/user-timezone.types';
import { InfoSnackbarProps } from '@/components/_shared/notify';
import { removePrivatePayloadsForUser } from '@/components/database/dashboard/private/private-storage';
import { removeMentionPickMemoryForUser } from '@/components/editor/components/panels/mention-panel/mentionPickMemory';
import { AFConfigContext, defaultConfig } from '@/components/main/app.hooks';
import { useServerErrorCatalog } from '@/components/main/hooks/useServerErrorCatalog';
import { useUserTimezone } from '@/components/main/hooks/useUserTimezone';
import { useAppLanguage } from '@/components/main/useAppLanguage';
import { clearDisplaySizeImageCache } from '@/utils/display-size-image-cache';
import { createHotkey, HOT_KEY_NAME } from '@/utils/hotkeys';
import { Log } from '@/utils/log';

initAPIService(defaultConfig);

const LoginModal = lazy(() => import('@/components/login/LoginModal'));

interface AuthenticationState {
  isAuthenticated: boolean;
  userId?: string;
}

function readAuthenticationState(): AuthenticationState {
  // A parsed token always carries a stable user id (see normalizeAuthToken), so
  // "authenticated" and "known identity" are one fact read from one parse.
  // AppProvider relies on this to remount account-scoped providers by key.
  const userId = getTokenParsed()?.user.id;

  return { isAuthenticated: userId !== undefined, userId };
}

function AppConfig({ children }: { children: ReactNode }) {
  const [authenticationState, setAuthenticationState] = useState<AuthenticationState>(readAuthenticationState);
  const authenticatedUserIdRef = useRef(authenticationState.userId);
  const { isAuthenticated, userId } = authenticationState;

  const currentUser = useLiveQuery(async () => {
    if (!userId) return;
    return db.users.get(userId);
  }, [userId]);
  const [loginOpen, setLoginOpen] = useState(false);
  const [loginCompletedRedirectTo, setLoginCompletedRedirectTo] = useState<string>('');

  const updateCurrentUser = useCallback(
    async (user: User) => {
      if (!userId) return;

      try {
        await db.users.put(user, user.uuid);
      } catch (e) {
        Log.error(e);
      }
    },
    [userId]
  );

  const openLoginModal = useCallback((redirectTo?: string) => {
    setLoginOpen(true);
    setLoginCompletedRedirectTo(redirectTo || window.location.href);
  }, []);

  // An explicit sign-out keeps no private dashboard state of that user on
  // this device (WP07 rule 11): the app root wires it, the session helper runs it.
  useEffect(() => registerSignOutCleanup(removePrivatePayloadsForUser), []);
  // Nor what that user picked after typing what in the @-mention picker (MEN-WEB-10).
  useEffect(() => registerSignOutCleanup(removeMentionPickMemoryForUser), []);
  useEffect(
    () =>
      registerSignOutCleanup((id) => {
        const owner = getTokenParsed()?.user?.id ?? id;

        if (owner !== null && owner !== undefined) {
          void clearMeetingBackups(String(owner), { keepSessionMarkers: true }).catch(() =>
            Log.warn('Could not clear local meeting recordings')
          );
        }
      }),
    []
  );

  useEffect(() => {
    const syncAuthenticationState = () => {
      const nextState = readAuthenticationState();

      // The HTTP ETag/response cache is keyed by URL without user identity.
      // Drop it whenever the identity this tab acts as changes (sign-in,
      // sign-out, account switch, or a token that no longer resolves to a
      // user). A same-account refresh from another tab keeps it.
      if (nextState.userId !== authenticatedUserIdRef.current) {
        clearHttpResponseCaches();
        clearDisplaySizeImageCache();
      }

      authenticatedUserIdRef.current = nextState.userId;
      setAuthenticationState(nextState);
    };

    const invalidateAuthenticationState = () => {
      // Always drop the cache: the same tab may sign in as another account next.
      clearHttpResponseCaches();
      clearDisplaySizeImageCache();
      authenticatedUserIdRef.current = undefined;
      setAuthenticationState({ isAuthenticated: false });
    };

    const handleStorageChange = (event: StorageEvent) => {
      if (event.key !== 'token') return;
      syncAuthenticationState();
    };

    const unsubscribeValid = on(EventType.SESSION_VALID, syncAuthenticationState);
    const unsubscribeInvalid = on(EventType.SESSION_INVALID, invalidateAuthenticationState);

    window.addEventListener('storage', handleStorageChange);
    return () => {
      unsubscribeValid();
      unsubscribeInvalid();
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);
  const savedLanguage = currentUser?.uuid === userId ? currentUser?.metadata?.[MetadataKey.Language] : undefined;

  useAppLanguage(typeof savedLanguage === 'string' ? savedLanguage : undefined);
  useServerErrorCatalog(defaultConfig.baseURL);

  const timezoneInfo = useUserTimezone({ updateInterval: 0 });

  // Fetch the profile once per authenticated user. The cache layer persists the
  // response for currentUser, and the same response owns the one-time timezone
  // initialization so startup does not issue duplicate profile requests.
  useEffect(() => {
    const detectedTimezone = timezoneInfo?.timezone;

    if (!userId || !detectedTimezone) return;

    let cancelled = false;

    void UserService.getCurrent()
      .then(async (user) => {
        if (cancelled || user.uuid !== userId) return;

        const existingTimezone = user.metadata?.[MetadataKey.Timezone] as UserTimezone | undefined;

        if (existingTimezone?.timezone !== null && existingTimezone?.timezone !== undefined) {
          return;
        }

        const timezoneData = createInitialTimezone(detectedTimezone);

        await UserService.updateProfile({
          [MetadataKey.Timezone]: timezoneData,
        });

        if (!cancelled) {
          Log.debug('Initial timezone set in user profile:', timezoneData);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          Log.error('Failed to load the current user or initialize timezone:', error);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [timezoneInfo?.timezone, userId]);

  const { enqueueSnackbar, closeSnackbar } = useSnackbar();

  useEffect(() => {
    window.toast = {
      success: (message: string | ReactNode) => {
        enqueueSnackbar(message, { variant: 'success' });
      },
      error: (message: string | ReactNode) => {
        enqueueSnackbar(message, { variant: 'error' });
      },
      warning: (message: string | ReactNode) => {
        enqueueSnackbar(message, { variant: 'warning' });
      },
      default: (message: string | ReactNode) => {
        enqueueSnackbar(message, { variant: 'default' });
      },

      info: (props: InfoSnackbarProps) => {
        enqueueSnackbar(props.message, props);
      },

      clear: () => {
        closeSnackbar();
      },
    };
  }, [closeSnackbar, enqueueSnackbar]);

  useEffect(() => {
    const handleClearData = (e: KeyboardEvent) => {
      switch (true) {
        case createHotkey(HOT_KEY_NAME.CLEAR_CACHE)(e):
          e.stopPropagation();
          e.preventDefault();
          void clearData().then(() => {
            window.location.reload();
          });
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleClearData);
    return () => {
      window.removeEventListener('keydown', handleClearData);
    };
  }, []);
  const closeLoginModal = useCallback(() => setLoginOpen(false), []);

  const configContextValue = useMemo(
    () => ({
      isAuthenticated,
      authenticatedUserId: userId,
      currentUser,
      updateCurrentUser,
      openLoginModal,
    }),
    [isAuthenticated, userId, currentUser, updateCurrentUser, openLoginModal]
  );

  return (
    <AFConfigContext.Provider value={configContextValue}>
      {children}
      {loginOpen && (
        <Suspense fallback={null}>
          <LoginModal redirectTo={loginCompletedRedirectTo} open={loginOpen} onClose={closeLoginModal} />
        </Suspense>
      )}
    </AFConfigContext.Provider>
  );
}

export default AppConfig;
