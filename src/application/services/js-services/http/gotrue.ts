import axios, { AxiosInstance } from 'axios';

import { readErrorIdentity, userFriendlyErrorMessage } from '@/application/errors/error-message';
import { captureTokenSession, getTokenParsed, invalidToken, isTokenSessionCurrent, saveGoTrueAuth, type GoTrueAuthUser, type TokenSessionWitness } from '@/application/session/token';
import { CUSTOM_PROVIDER_PREFIX } from '@/application/types';
import { Log } from '@/utils/log';

import { verifyToken } from './cloud-auth';
import { GoTrueErrorCode, parseGoTrueFailure } from './gotrue-error';
import { beginLoginPKCE } from './login-pkce';

export * from './gotrue-error';

let axiosInstance: AxiosInstance | null = null;

interface VerifyAndRefreshGoTrueTokenParams {
  session: TokenSessionWitness;
  accessToken: string;
  refreshToken: string;
  logContext: string;
  verifyErrorMessage?: string;
  refreshErrorMessage?: string;
  useVerifyErrorMessage?: boolean;
}

export function initGrantService(baseURL: string) {
  if (axiosInstance) {
    return;
  }

  axiosInstance = axios.create({
    baseURL,
  });

  axiosInstance.interceptors.request.use((config) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    // Skip x-platform header for GoTrue requests to avoid CORS issues
    // GoTrue doesn't include x-platform in its Access-Control-Allow-Headers

    Object.assign(config.headers, headers);

    return config;
  });
  axiosInstance.interceptors.response.use(undefined, (error: unknown) => {
    // Keep Axios status/response fields intact for refresh and session handling.
    // Direct callers still need to know that numeric GoTrue codes are HTTP.
    if (axios.isAxiosError(error)) {
      Object.assign(error, { sourceDomain: error.response ? 'gotrue' : 'transport' });
    }

    return Promise.reject(error);
  });
}

interface RefreshedToken {
  access_token: string;
  expires_at: number;
  refresh_token: string;
  user: GoTrueAuthUser;
}

// In-flight refreshes shared by concurrent callers with the same refresh token
// (axios request interceptor, 401 retry handler, WebSocket reconnect). This
// must be keyed by token: different sessions/tokens may refresh concurrently,
// but duplicate requests for one rotating refresh token must join the same
// promise or the later request can consume an already-used token.
const refreshInFlightByToken = new Map<string, Promise<RefreshedToken>>();

export async function refreshToken(refresh_token: string) {
  const inFlight = refreshInFlightByToken.get(refresh_token);

  if (inFlight) {
    Log.debug('[Auth] refreshToken: joining in-flight refresh');
    return inFlight;
  }

  const refreshingSession = captureTokenSession();
  const current = getTokenParsed();

  if (current && current.refresh_token !== refresh_token) {
    throw new Error('Refresh token no longer belongs to the current session');
  }

  Log.info('[Auth] refreshToken: requesting new token');

  const promise = (async (): Promise<RefreshedToken> => {
    const newToken = await exchangeRefreshToken(refresh_token);

    if (!saveGoTrueAuth(JSON.stringify(newToken), refreshingSession)) {
      throw new Error('Failed to persist refreshed token');
    }

    return newToken;
  })();

  refreshInFlightByToken.set(refresh_token, promise);

  try {
    return await promise;
  } finally {
    if (refreshInFlightByToken.get(refresh_token) === promise) {
      refreshInFlightByToken.delete(refresh_token);
    }
  }
}

async function exchangeRefreshToken(refresh_token: string): Promise<RefreshedToken> {
  const response = await axiosInstance?.post<RefreshedToken>('/token?grant_type=refresh_token', { refresh_token });

  if (!response?.data) throw new Error('Failed to refresh token');
  return response.data;
}

export async function exchangeLoginCode(auth_code: string, code_verifier: string) {
  try {
    const response = await axiosInstance?.post<RefreshedToken>('/token?grant_type=pkce', { auth_code, code_verifier });

    if (!response?.data?.access_token || !response.data.refresh_token) throw new Error('Incomplete login response');
    return response.data;
  } catch (error) {
    // Axios request config contains the verifier.
    throw parseGoTrueFailure(error);
  }
}

function normalizeAuthFlowError(error: unknown, fallbackMessage: string, useErrorMessage: boolean) {
  const identity = readErrorIdentity(error);

  return {
    ...identity,
    code: identity.code ?? -1,
    message: userFriendlyErrorMessage(error, { fallback: useErrorMessage ? undefined : fallbackMessage }),
  };
}

export async function verifyAndRefreshGoTrueToken({
  session,
  accessToken,
  refreshToken: refresh_token,
  logContext,
  verifyErrorMessage = 'Failed to verify token',
  refreshErrorMessage = 'Failed to refresh token',
  useVerifyErrorMessage = true,
}: VerifyAndRefreshGoTrueTokenParams) {
  if (!isTokenSessionCurrent(session)) throw new Error('Login session changed');

  Log.info(`[Auth] ${logContext}: verifying token with AppFlowy Cloud`);
  try {
    const result = await verifyToken(accessToken);

    Log.info(`[Auth] ${logContext}: verifyToken completed`, { isNewUser: result.is_new });
  } catch (error: unknown) {
    const normalized = normalizeAuthFlowError(error, verifyErrorMessage, useVerifyErrorMessage);

    Log.error(`[Auth] ${logContext}: verifyToken failed`, { code: normalized.code, status: normalized.httpStatus });
    return Promise.reject(normalized);
  }

  Log.info(`[Auth] ${logContext}: refreshing token`);
  try {
    if (!isTokenSessionCurrent(session)) throw new Error('Login session changed');
    const token = await exchangeRefreshToken(refresh_token);

    if (!isTokenSessionCurrent(session) || !saveGoTrueAuth(JSON.stringify(token))) {
      throw new Error('Login session changed before verification completed');
    }
  } catch (error: unknown) {
    const normalized = normalizeAuthFlowError(error, refreshErrorMessage, false);

    Log.error(`[Auth] ${logContext}: refreshToken failed`, { code: normalized.code, status: normalized.httpStatus });
    return Promise.reject(normalized);
  }
}

export async function signInWithPassword(params: { email: string; password: string; redirectTo: string }) {
  const session = captureTokenSession();

  Log.info('[Auth] signInWithPassword: starting', { email: params.email });
  try {
    const response = await axiosInstance?.post<{
      access_token: string;
      expires_at: number;
      refresh_token: string;
    }>('/token?grant_type=password', {
      email: params.email,
      password: params.password,
    });

    const data = response?.data;

    if (data) {
      Log.info('[Auth] signInWithPassword: GoTrue returned tokens, completing auth flow');
      return verifyAndRefreshGoTrueToken({
        session,
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        logContext: 'signInWithPassword',
      });
    } else {
      Log.error('[Auth] signInWithPassword: GoTrue returned no data');
      return Promise.reject({
        code: -1,
        message: 'Failed to sign in with password',
      });
    }
    // eslint-disable-next-line
  } catch (e: any) {
    // Parse error from response
    const error = parseGoTrueFailure(e);

    Log.error('[Auth] signInWithPassword: failed', {
      status: e.response?.status,
      code: error.code,
      message: error.message,
    });

    return Promise.reject(error);
  }
}

export async function signUpWithPassword(
  params: { email: string; password: string; redirectTo: string },
  callbackUrl = window.location.origin + '/auth/callback'
) {
  const session = captureTokenSession();

  Log.info('[Auth] signUpWithPassword: starting');
  try {
    const { callback, ...pkce } = beginLoginPKCE(callbackUrl, true);
    const options = { params: { redirect_to: callback } };

    const response = await axiosInstance?.post<{
      access_token?: string;
      expires_at?: number;
      refresh_token?: string;
      confirmation_sent_at?: string;
      identities?: unknown[];
    }>('/signup', { email: params.email, password: params.password, ...pkce }, options);

    const data = response?.data;

    if (data) {
      // A confirmed account can receive GoTrue's obscured success response.
      // Use the same check-email screen as a newly registered address.
      if (!data.access_token && Array.isArray(data.identities) && data.identities.length === 0) {
        return Promise.reject({ code: 0, message: 'confirmation_email_sent' });
      }

      // If email confirmation is required, the response won't contain an access_token.
      // Notify the caller so the UI can redirect to the "check your email" step.
      if (data.confirmation_sent_at && !data.access_token) {
        // For already-existing unconfirmed users, GoTrue won't resend the confirmation
        // email on /signup. Call /resend to ensure the user receives a new OTP.
        try {
          const resendRes = await axiosInstance?.post('/resend', { type: 'signup', email: params.email, ...pkce }, options);

          Log.info('Resend confirmation email response', resendRes?.status);
        } catch (resendErr: unknown) {
          // Ignore resend errors (e.g. rate limiting) — the user may still
          // have a valid OTP from the original signup or a previous resend.
          Log.warn('Resend confirmation email failed', axios.isAxiosError(resendErr) ? resendErr.response?.status : undefined);
        }

        return Promise.reject({
          code: 0,
          message: 'confirmation_email_sent',
        });
      }

      Log.info('[Auth] signUpWithPassword: GoTrue returned tokens, completing auth flow');
      return verifyAndRefreshGoTrueToken({
        session,
        accessToken: data.access_token as string,
        refreshToken: data.refresh_token as string,
        logContext: 'signUpWithPassword',
      });
    } else {
      Log.error('[Auth] signUpWithPassword: GoTrue returned no data');
      return Promise.reject({
        code: -1,
        message: 'Failed to sign up with password',
      });
    }
    // eslint-disable-next-line
  } catch (e: any) {
    const error = parseGoTrueFailure(e);

    if (error.errorCode === 'email_exists' || error.errorCode === 'user_already_exists') {
      return Promise.reject({ code: 0, message: 'confirmation_email_sent' });
    }

    Log.error('[Auth] signUpWithPassword: failed', {
      status: e.response?.status,
      code: error.code,
      message: error.message,
    });

    return Promise.reject(error);
  }
}

export async function forgotPassword(params: { email: string }) {
  Log.info('[Auth] forgotPassword: sending recovery email', { email: params.email });
  try {
    const response = await axiosInstance?.post<{
      access_token: string;
      expires_at: number;
      refresh_token: string;
    }>('/recover', {
      email: params.email,
    });

    if (response?.data) {
      Log.info('[Auth] forgotPassword: recovery email sent');
      return;
    } else {
      Log.error('[Auth] forgotPassword: GoTrue returned no data');
      return Promise.reject({
        code: -1,
        message: 'Failed to send recovery email',
      });
    }
    // eslint-disable-next-line
  } catch (e: any) {
    Log.error('[Auth] forgotPassword: failed', { status: e.response?.status, message: e.message });
    return Promise.reject(parseGoTrueFailure(e));
  }
}

export interface GoTrueUserAuthInfo {
  has_password: boolean;
  is_sso_user: boolean;
  // True once the user has chosen their own password. GoTrue then requires
  // `current_password` on change-password; magic-link/OTP sign-ups only have
  // a generated placeholder password and can set one without it.
  is_non_default_password: boolean;
}

export async function getUserAuthInfo(): Promise<GoTrueUserAuthInfo> {
  const access_token = getTokenParsed()?.access_token;

  if (!access_token) {
    return Promise.reject({
      code: -1,
      message: 'You have not logged in yet. Can not read account password state.',
    });
  }

  try {
    const response = await axiosInstance?.get<GoTrueUserAuthInfo>('/user/auth-info', {
      headers: {
        Authorization: `Bearer ${access_token}`,
      },
    });

    if (!response?.data) {
      return Promise.reject({
        code: -1,
        message: 'Failed to read account password state',
      });
    }

    return response.data;
    // eslint-disable-next-line
  } catch (e: any) {
    Log.warn('[Auth] getUserAuthInfo: failed', { status: e.response?.status, message: e.message });
    return Promise.reject(parseGoTrueFailure(e));
  }
}

// Sets a new password from a password-recovery session. Unlike change-password,
// GoTrue's user update does not require the current password for sessions
// opened with an emailed code, which is all a user who forgot it can provide.
export async function resetPassword(params: { password: string }) {
  Log.info('[Auth] resetPassword: starting');
  const access_token = getTokenParsed()?.access_token;

  if (!access_token) {
    Log.warn('[Auth] resetPassword: no access token found');
    return Promise.reject({
      code: -1,
      message: 'You have not logged in yet. Can not reset password.',
    });
  }

  try {
    await axiosInstance?.put(
      '/user',
      { password: params.password },
      {
        headers: {
          Authorization: `Bearer ${access_token}`,
        },
      }
    );

    Log.info('[Auth] resetPassword: success');
    // eslint-disable-next-line
  } catch (e: any) {
    Log.error('[Auth] resetPassword: failed', {
      status: e.response?.status,
      message: e.response?.data?.msg || e.message,
    });
    if (e.response?.status === 401) {
      invalidToken();
    }

    return Promise.reject(parseGoTrueFailure(e));
  }
}

export async function changePassword(params: { password: string; currentPassword?: string }) {
  Log.info('[Auth] changePassword: starting');
  try {
    const token = getTokenParsed();
    const access_token = token?.access_token;

    if (!access_token) {
      Log.warn('[Auth] changePassword: no access token found');
      return Promise.reject({
        code: -1,
        message: 'You have not logged in yet. Can not change password.',
      });
    }

    await axiosInstance?.post<{
      code: number;
      msg: string;
    }>(
      '/user/change-password',
      {
        password: params.password,
        // GoTrue ignores this until the user has set their own password.
        ...(params.currentPassword === undefined ? {} : { current_password: params.currentPassword }),
      },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${access_token}`,
        },
      }
    );

    Log.info('[Auth] changePassword: success');
    return;
    // eslint-disable-next-line
  } catch (e: any) {
    Log.error('[Auth] changePassword: failed', {
      status: e.response?.status,
      message: e.response?.data?.msg || e.message,
    });
    // Only an authentication failure invalidates the session. Network, rate
    // limit, validation, and server errors leave the stored session usable.
    if (e.response?.status === 401) {
      invalidToken();
    }

    return Promise.reject(parseGoTrueFailure(e));
  }
}

export async function signInOTP({
  email,
  code,
  type = 'magiclink',
}: {
  email: string;
  code: string;
  type?: 'magiclink' | 'recovery' | 'signup';
}) {
  const session = captureTokenSession();

  Log.info('[Auth] signInOTP: starting', { email, type });
  try {
    const response = await axiosInstance?.post<{
      access_token: string;
      expires_at: number;
      refresh_token: string;
      code?: number;
      msg?: string;
    }>('/verify', {
      email,
      token: code,
      type,
    });

    const data = response?.data;

    if (data) {
      if (!data.code) {
        Log.info('[Auth] signInOTP: GoTrue returned tokens, completing auth flow');
        return verifyAndRefreshGoTrueToken({
          session,
          accessToken: data.access_token,
          refreshToken: data.refresh_token,
          logContext: 'signInOTP',
          verifyErrorMessage: 'Failed to create user account',
          useVerifyErrorMessage: false,
        });
      } else {
        Log.error('[Auth] signInOTP: GoTrue returned error', { code: data.code, msg: data.msg });
        return Promise.reject({
          code: data.code,
          message: data.msg,
        });
      }
    } else {
      Log.error('[Auth] signInOTP: GoTrue returned no data');
      return Promise.reject({
        code: 'invalid_token',
        message: 'Invalid token',
      });
    }
    // eslint-disable-next-line
  } catch (e: any) {
    Log.error('[Auth] signInOTP: failed', {
      status: e.response?.status,
      code: e.response?.data?.code,
      message: e.response?.data?.msg || e.message,
    });
    return Promise.reject(parseGoTrueFailure(e));
  }

  return;
}

export async function signInWithMagicLink(email: string, authUrl: string) {
  Log.info('[Auth] signInWithMagicLink: requesting magic link', { email });
  const { callback, ...pkce } = beginLoginPKCE(authUrl, true);
  const res = await axiosInstance?.post(
    '/magiclink',
    {
      ...pkce,
      data: {},
      email,
    },
    { params: { redirect_to: callback } }
  );

  Log.info('[Auth] signInWithMagicLink: magic link sent');
  return res?.data;
}

export async function settings() {
  const res = await axiosInstance?.get('/settings');

  return res?.data;
}

function redirectToAuthProvider(provider: string, authUrl: string) {
  const { callback, ...pkce } = beginLoginPKCE(authUrl);
  const params = new URLSearchParams({ provider, redirect_to: callback, ...pkce });

  if (provider === 'google') params.set('prompt', 'consent');
  window.location.assign(`${axiosInstance?.defaults.baseURL}/authorize?${params}`);
}

export function signInGoogle(authUrl: string) {
  return redirectToAuthProvider('google', authUrl);
}

export function signInApple(authUrl: string) {
  return redirectToAuthProvider('apple', authUrl);
}

export function signInCustomProvider(identifier: string, authUrl: string) {
  const trimmed = identifier.trim();

  if (!trimmed || trimmed === CUSTOM_PROVIDER_PREFIX) return;
  const provider = trimmed.startsWith(CUSTOM_PROVIDER_PREFIX) ? trimmed : `${CUSTOM_PROVIDER_PREFIX}${trimmed}`;

  return redirectToAuthProvider(provider, authUrl);
}

export function signInGithub(authUrl: string) {
  return redirectToAuthProvider('github', authUrl);
}

export function signInDiscord(authUrl: string) {
  return redirectToAuthProvider('discord', authUrl);
}

/**
 * Initiates SAML SSO login flow
 * @param authUrl - The callback URL after SSO completes
 * @param domain - The legacy route for domains with a single provider.
 * @param providerId - An explicit managed domain selection. GoTrue accepts exactly one route.
 */
export async function signInSaml(authUrl: string, domain: string, providerId?: string): Promise<void> {
  try {
    // POST to /sso endpoint with skip_http_redirect to get IdP URL in JSON
    // This avoids CORS issues from automatic redirect following
    const { callback, ...pkce } = beginLoginPKCE(authUrl);
    const response = await axiosInstance?.post<{ url: string }>('/sso', {
      ...pkce,
      ...(providerId ? { provider_id: providerId } : { domain }),
      redirect_to: callback,
      skip_http_redirect: true,
    });

    const idpUrl = response?.data?.url;

    if (idpUrl) {
      // Redirect to the Identity Provider login page
      window.location.href = idpUrl;
      return;
    }

    return Promise.reject({
      code: GoTrueErrorCode.UNKNOWN,
      message: 'No SSO redirect URL returned',
    });
  } catch (e: unknown) {
    return Promise.reject(parseGoTrueFailure(e));
  }
}
