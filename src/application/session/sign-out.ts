import { defaultConfig } from '@/application/services/js-services/http/cloud-config';
import { clearRedirectTo } from '@/application/session/sign_in';
import { getTokenParsed, invalidToken, type GoTrueAuthToken } from '@/application/session/token';
import { Log } from '@/utils/log';
import { usesWebSession } from '@/utils/web-session';

/** Runs for the user signing out (their id when known) before the session ends. */
export type SignOutCleanup = (userId: string | number | null | undefined) => void;

const cleanups = new Set<SignOutCleanup>();

/**
 * Registers device-local state an explicit sign-out clears (a shared device
 * keeps nothing of the user signing out). The app root registers the
 * cleanups, so this module knows no feature code. Returns the unregister.
 */
export function registerSignOutCleanup(cleanup: SignOutCleanup): () => void {
  cleanups.add(cleanup);
  return () => {
    cleanups.delete(cleanup);
  };
}

async function revokeLogin(token: GoTrueAuthToken) {
  const base = defaultConfig.gotrueURL.replace(/\/+$/, '');
  const hosted = usesWebSession();
  const credentials = hosted ? 'same-origin' : 'omit';
  let accessToken = token.access_token;

  if (!hosted && token.expires_at * 1000 <= Date.now()) {
    // Rotate only the captured session without installing it into storage.
    const refreshed = await fetch(`${base}/token?grant_type=refresh_token`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: token.refresh_token }), keepalive: true,
      credentials, redirect: 'error',
    });

    if (!refreshed.ok) throw new Error('Session refresh failed');
    const body: unknown = await refreshed.json();

    if (!body || typeof body !== 'object' || !('access_token' in body) || typeof body.access_token !== 'string') {
      throw new Error('Missing refreshed access token');
    }

    accessToken = body.access_token;
  }

  const response = await fetch(`${base}/logout?scope=local`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}` },
    keepalive: true, credentials, redirect: 'error',
  });

  if (!response.ok) throw new Error('Session revocation failed');
}

/**
 * The one explicit sign-out (the Log out dialogs, a deleted account): the
 * registered cleanups for this user, then the stored redirect and the session
 * token (`SESSION_INVALID`). The caller navigates afterwards. A forced session
 * expiry does not come through here and clears nothing.
 */
export function signOutCurrentUser(userId: string | number | null | undefined) {
  const token = getTokenParsed();

  if (token) void revokeLogin(token).catch(() => Log.warn('[Session] Server-side logout could not be confirmed'));
  cleanups.forEach((cleanup) => {
    try {
      cleanup(userId);
    } catch (error) {
      Log.warn('[Session] a sign-out cleanup failed', error);
    }
  });
  clearRedirectTo();
  invalidToken();
}
