import { clearRedirectTo } from '@/application/session/sign_in';
import { getTokenParsed, invalidToken } from '@/application/session/token';
import { Log } from '@/utils/log';

import { registerSignOutCleanup, signOutCurrentUser } from '../sign-out';

jest.mock('@/application/session/sign_in', () => ({ clearRedirectTo: jest.fn() }));
jest.mock('@/application/session/token', () => ({ invalidToken: jest.fn(), getTokenParsed: jest.fn() }));
jest.mock('@/utils/log', () => ({ Log: { warn: jest.fn() } }));

describe('signOutCurrentUser', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('runs the registered cleanups for the user, then clears the redirect and the token', () => {
    const order: string[] = [];

    jest.mocked(clearRedirectTo).mockImplementation(() => {
      order.push('redirect');
    });
    jest.mocked(invalidToken).mockImplementation(() => {
      order.push('token');
    });
    const cleanup = jest.fn((userId: string | number | null | undefined) => {
      order.push(`cleanup:${String(userId)}`);
    });
    const unregister = registerSignOutCleanup(cleanup);

    signOutCurrentUser('42');
    expect(order).toEqual(['cleanup:42', 'redirect', 'token']);

    unregister();
    signOutCurrentUser('42');
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(invalidToken).toHaveBeenCalledTimes(2);
  });

  it('includes the HttpOnly cookie on same-origin hosted logout', () => {
    const originalFetch = global.fetch;
    const previous = window.__APP_CONFIG__;
    const fetch = jest.fn().mockResolvedValue({ ok: true });
    const marker = 'afweb-' + 'a'.repeat(43);

    try {
      global.fetch = fetch;
      window.__APP_CONFIG__ = { APPFLOWY_WEB_BFF_ENABLED: 'true' };
      jest.mocked(getTokenParsed).mockReturnValueOnce({
        user: { id: 'one' }, access_token: marker, expires_at: 1, refresh_token: marker,
      });
      signOutCurrentUser('one');
      expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/logout\?scope=local$/), expect.objectContaining({
        method: 'POST', headers: { Authorization: 'Bearer ' + marker }, credentials: 'same-origin',
      }));
    } finally {
      global.fetch = originalFetch;
      window.__APP_CONFIG__ = previous;
    }
  });

  it('revokes the current GoTrue session while clearing local credentials', () => {
    const originalFetch = global.fetch;
    const fetch = jest.fn().mockResolvedValue({ ok: true });

    global.fetch = fetch;
    jest.mocked(getTokenParsed).mockReturnValueOnce({
      user: { id: 'one' }, access_token: 'old-access', expires_at: Date.now() / 1000 + 3600, refresh_token: 'old-refresh',
    });
    try {
      signOutCurrentUser('one');
      expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/logout\?scope=local$/), expect.objectContaining({
        method: 'POST', headers: { Authorization: 'Bearer old-access' }, keepalive: true,
      }));
      expect(invalidToken).toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('revokes an expired outgoing session with its own refresh without installing the rotated token', async () => {
    const originalFetch = global.fetch;
    const fetch = jest.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ access_token: 'rotated-outgoing' }) })
      .mockResolvedValueOnce({ ok: true });

    global.fetch = fetch;
    jest.mocked(getTokenParsed).mockReturnValueOnce({
      user: { id: 'one' }, access_token: 'expired', expires_at: 1, refresh_token: 'outgoing-refresh',
    });
    try {
      signOutCurrentUser('one');
      expect(invalidToken).toHaveBeenCalledTimes(1);
      expect(fetch).toHaveBeenNthCalledWith(1, expect.stringMatching(/grant_type=refresh_token$/), expect.objectContaining({
        body: JSON.stringify({ refresh_token: 'outgoing-refresh' }), redirect: 'error',
      }));

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(fetch).toHaveBeenNthCalledWith(2, expect.stringMatching(/logout\?scope=local$/), expect.objectContaining({
        headers: { Authorization: 'Bearer rotated-outgoing' }, redirect: 'error',
      }));
      expect(getTokenParsed).toHaveBeenCalledTimes(1);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('still ends the session when a cleanup throws', () => {
    const unregister = registerSignOutCleanup(() => {
      throw new Error('boom');
    });

    try {
      expect(() => signOutCurrentUser(undefined)).not.toThrow();
      expect(Log.warn).toHaveBeenCalledWith('[Session] a sign-out cleanup failed', expect.any(Error));
      expect(clearRedirectTo).toHaveBeenCalledTimes(1);
      expect(invalidToken).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });
});
