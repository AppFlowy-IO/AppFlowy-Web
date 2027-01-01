import { WEB_CLIENT_VERSION } from '@/application/compatibility/client-version';
import { captureTokenSession } from '@/application/session/token';
import {
  AuthProvider,
  CUSTOM_PROVIDER_PREFIX,
  CustomAuthProviderId,
  LdapAuthProvider,
  LoginProviderId,
  LoginProviders,
} from '@/application/types';
import { getErrorDiagnostic, isUnsupportedRouteError } from '@/utils/errors';
import { Log } from '@/utils/log';

import { APIResponse, executeAPIRequest, getAxios } from './core';
import { exchangeLoginCode, verifyAndRefreshGoTrueToken } from './gotrue';
import { parseGoTrueErrorFromUrl } from './gotrue-error';
import { takeLoginVerifier } from './login-pkce';

export { verifyToken } from './cloud-auth';

export interface ServerInfo {
  /** Absent on older servers that do not implement error schema negotiation. */
  supported_error_schema_version?: number;
  /** Missing on older web server-info responses; never interpret absence as an old version. */
  version?: string;
  /** Web uses a separate release line from the native min_client_version field. */
  min_web_client_version?: string;
  enable_page_history: boolean;
  /** Batch permission reads preserve singleton repair and typed per-item errors. */
  enable_object_permission_batch?: boolean;
  /** The server writes the meeting, code and equation AI instructions. Absent on older servers. */
  enable_server_prompts?: boolean;
  /** Absent on legacy servers; transport pacing must not wait for unsupported ACKs. */
  supports_realtime_update_ack?: boolean;
  /** Both flags must be literal true before a compact atomic command is submitted. */
  enable_atomic_creation?: boolean;
  enable_atomic_creation_defaults?: boolean;
  /** Database aggregate snapshots and the complete web history contract. Absent means disabled. */
  enable_database_history?: boolean;
  /**
   * Rollout authorization for the relative_date filter format. Only advertise
   * this after incompatible clients are excluded from the shared data; server
   * support or an advisory desktop upgrade alone does not make writes safe.
   * Missing on existing servers, so new-format writes stay disabled.
   */
  enable_relative_date_comparisons?: boolean;
  /** Whether the server colors the rows of views, and describes the settings for that. */
  enable_conditional_colors?: boolean;
  /** Whether the server knows page verification. Absent on older servers, which answer its routes with 404. */
  enable_page_verification?: boolean;
  ai_enabled?: boolean;
  /** Explicit opt-in for meeting transcription. Older servers omit it. */
  enable_meeting?: boolean;
  /** The server can coordinate Calendar launches and active recorders across clients. */
  enable_meeting_coordination?: boolean;
  /** Open the private meeting Grid and provision a missing default destination. */
  supports_meeting_grid?: boolean;
  /**
   * Whether this deployment is self-hosted. Only the official AppFlowy cloud
   * runs the billing service, so pricing surfaces require `false`.
   */
  self_hosted?: boolean;
  /** Maximum raw Yjs update accepted by the realtime WebSocket fast lane. */
  max_update_bytes?: number;
  /** Legacy dashboard presentation hint; does not limit database views or collab writes. */
  max_dashboard_widgets?: number;
  /**
   * Maximum raw Yjs update accepted by the opt-in HTTP slow lane.
   * Older servers omit this field, which keeps the slow lane disabled.
   */
  max_slow_sync_update_bytes?: number;
  /**
   * Public origin of the AppFlowy MCP service (no `/mcp`): Cloud's
   * `APPFLOWY_MCP_BASE_URL` only, never its `APPFLOWY_BASE_URL`. Cloud
   * advertises it once it has loaded its MCP policy, whether MCP is on or off;
   * it is absent before that, on servers without an MCP origin (a deployment
   * without the MCP service), and on older servers. The Web's own
   * `APPFLOWY_MCP_BASE_URL` overrides it (see doc/MCP.md, "MCP service URL").
   */
  mcp_url?: string | null;
  /**
   * Whether MCP can be used on this server: `enabled`, `disabled` (an
   * administrator turned it off in Admin) or `license_required` (a self-hosted
   * server whose license does not include MCP: it needs One, Team or
   * Enterprise). Sent only where Cloud knows an MCP origin: absent without one,
   * on older servers, and (except `license_required`) while Cloud has not
   * loaded its MCP policy; read any other value as unknown (see
   * `getMcpServerStatus`).
   */
  mcp_status?: string | null;
  /**
   * Advisory, unsigned mention features this server supports, such as `session_metrics_v1`
   * (picker session reports, see `mention-presentation-metrics.ts`). Absent on older servers and
   * on deployments that offer none.
   */
  mention_features?: string[];
}

const SERVER_INFO_REQUEST_TIMEOUT_MS = 10_000;

export async function signInWithUrl(url: string) {
  Log.info('[Auth] signInWithUrl: processing OAuth callback');

  // First check for GoTrue errors in the URL
  const gotrueError = parseGoTrueErrorFromUrl(url);

  if (gotrueError) {
    Log.error('[Auth] signInWithUrl: GoTrue error in callback URL', {
      code: gotrueError.code,
    });
    return Promise.reject(gotrueError);
  }

  const callback = new URL(url);
  const code = callback.searchParams.get('code');

  if (!code) throw new Error('Start sign-in again in this browser.');
  const session = captureTokenSession();
  const token = await exchangeLoginCode(code, takeLoginVerifier(callback));

  return verifyAndRefreshGoTrueToken({
    session,
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    logContext: 'signInWithUrl',
    verifyErrorMessage: 'Verify token failed',
    refreshErrorMessage: 'Refresh token failed',
    useVerifyErrorMessage: false,
  });
}

/**
 * Sign in against a configured LDAP directory.
 *
 * Unlike the browser-based providers there is no redirect: AppFlowy Cloud
 * performs the bind and mints the session, so the tokens arrive inline and are
 * completed through the same path a password login uses.
 *
 * `username` is matched by the connection's user filter, so it may be a
 * directory login (e.g. `alice`) or an email. New servers advertise connection
 * ids so the user can choose the intended directory; the id remains optional
 * for compatibility with servers that only expose one generic LDAP provider.
 */
export async function signInWithLdap(username: string, password: string, connectionId?: string) {
  const session = captureTokenSession();
  const url = '/api/auth/ldap/login';

  Log.info('[Auth] signInWithLdap: starting');

  const data = await executeAPIRequest<{
    access_token: string;
    refresh_token: string;
  }>(
    () =>
      getAxios()?.post<APIResponse<{ access_token: string; refresh_token: string }>>(url, {
        username,
        password,
        ...(connectionId ? { connection_id: connectionId } : {}),
      }, { skipSessionAuth: true }),
    { suppressResponseDataLogging: true }
  );

  if (!data?.access_token || !data?.refresh_token) {
    Log.error('[Auth] signInWithLdap: server returned no tokens');
    return Promise.reject({
      code: -1,
      message: 'Failed to sign in with LDAP',
    });
  }

  Log.info('[Auth] signInWithLdap: server returned tokens, completing auth flow');
  return verifyAndRefreshGoTrueToken({
    session,
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    logContext: 'signInWithLdap',
  });
}

export async function getServerInfo(signal?: AbortSignal): Promise<ServerInfo> {
  const url = '/api/server-info';

  const info = await executeAPIRequest<ServerInfo>(() =>
    getAxios()?.get<APIResponse<ServerInfo>>(url, {
      headers: {
        'x-platform': 'web',
        'client-version': WEB_CLIENT_VERSION,
      },
      timeout: SERVER_INFO_REQUEST_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    })
  );

  if (info.version !== undefined) return info;

  // Already-deployed servers may strip version from the web projection. Their
  // native projection has always exposed it. Read only that field: native
  // feature flags and min_client_version must never override web's values.
  try {
    const legacy = await executeAPIRequest<Pick<ServerInfo, 'version'>>(
      () =>
        getAxios()?.get<APIResponse<Pick<ServerInfo, 'version'>>>(url, {
          headers: { 'x-platform': 'app' },
          timeout: SERVER_INFO_REQUEST_TIMEOUT_MS,
          ...(signal ? { signal } : {}),
        }),
      { suppressResponseDataLogging: true }
    );

    return typeof legacy.version === 'string' ? { ...info, version: legacy.version } : info;
  } catch (error) {
    if (signal?.aborted) throw error;
    Log.warn('[Compatibility] Could not read the legacy server version:', error);
    return info;
  }
}

export interface SamlLoginProvider {
  id: string;
  label: string;
}

interface ManagedDomain {
  providers: SamlLoginProvider[];
  required_provider_id: string | null;
}

/**
 * Discover sign-in routes for a domain, without sending the person's email.
 * Older servers route SAML by domain alone. An actual lookup failure should
 * stay visible instead of silently routing a user to a different provider.
 */
export async function getSamlLoginOptions(domain: string) {
  let result: ManagedDomain;

  try {
    result = await executeAPIRequest<ManagedDomain>(
      () =>
        getAxios()?.get<APIResponse<ManagedDomain>>('/api/user/sso/managed-domain', {
          params: { domain },
          timeout: 8000,
          skipTransportRetry: true,
          skipSessionAuth: true,
        }),
      { suppressResponseDataLogging: true }
    );
  } catch (error) {
    if (isUnsupportedRouteError(error)) return { providers: [], requiredProvider: undefined };
    throw error;
  }

  if (
    !Array.isArray(result?.providers) ||
    result.providers.some((p) => !p?.id?.trim() || !p.label?.trim()) ||
    new Set(result.providers.map((p) => p.id)).size !== result.providers.length
  ) {
    throw new Error('Invalid SAML provider list');
  }

  const requiredProvider = result.providers.find((p) => p.id === result.required_provider_id);

  if (result.required_provider_id !== null && !requiredProvider) {
    throw new Error('Required SAML provider missing');
  }

  return { providers: result.providers, requiredProvider };
}

interface AuthProvidersPayload {
  count: number;
  providers: string[];
  signup_disabled: boolean;
  mailer_autoconfirm: boolean;
  custom_providers?: { identifier: string; name: string }[];
  ldap_providers?: { id: string; name: string }[];
}

/**
 * `custom:` on its own names no provider, and GoTrue rejects it at `/authorize`.
 * Screened out here so it can never reach the UI: it would otherwise render as
 * a button labelled "Continue with " that silently does nothing when clicked.
 */
function isUsableCustomProviderId(provider: string): provider is CustomAuthProviderId {
  return provider.startsWith(CUSTOM_PROVIDER_PREFIX) && provider.length > CUSTOM_PROVIDER_PREFIX.length;
}

export async function getAuthProviders(): Promise<LoginProviders> {
  const url = '/api/server-info/auth-providers';

  try {
    const payload = await executeAPIRequest<AuthProvidersPayload>(() =>
      getAxios()?.get<APIResponse<AuthProvidersPayload>>(url)
    );

    const providers = payload.providers
      .map((provider: string): LoginProviderId | null => {
        // Custom OAuth/OIDC identifiers are named per deployment, so they are
        // passed through rather than matched: the server is the only authority
        // on which ones exist. A bare `custom:` falls through to the switch and
        // is reported as unknown rather than passed on.
        if (isUsableCustomProviderId(provider)) {
          return provider;
        }

        switch (provider.toLowerCase()) {
          case 'google':
            return AuthProvider.GOOGLE;
          case 'apple':
            return AuthProvider.APPLE;
          case 'github':
            return AuthProvider.GITHUB;
          case 'discord':
            return AuthProvider.DISCORD;
          case 'email':
            return AuthProvider.EMAIL;
          case 'password':
            return AuthProvider.PASSWORD;
          case 'magic_link':
            return AuthProvider.MAGIC_LINK;
          case 'saml':
            return AuthProvider.SAML;
          case 'phone':
            return AuthProvider.PHONE;
          case 'ldap':
            return AuthProvider.LDAP;
          default:
            console.warn(`Unknown auth provider from server: ${provider}`);
            return null;
        }
      })
      .filter((provider): provider is LoginProviderId => provider !== null);

    // A missing name stays missing rather than being backfilled with the
    // identifier: the identifier is not a display name, and substituting it
    // here would mask the absence from the caller, which has a better fallback.
    const customProviders = (payload.custom_providers ?? [])
      .filter((provider) => isUsableCustomProviderId(provider?.identifier ?? ''))
      .map((provider) => ({
        identifier: provider.identifier as CustomAuthProviderId,
        name: provider.name?.trim() ?? '',
      }));

    const ldapProviderIds = new Set<string>();
    const ldapProviders = (payload.ldap_providers ?? []).reduce<LdapAuthProvider[]>((result, provider) => {
      const id = provider?.id?.trim() ?? '';

      if (!id || ldapProviderIds.has(id)) {
        return result;
      }

      ldapProviderIds.add(id);
      result.push({ id, name: provider.name?.trim() ?? '' });
      return result;
    }, []);

    // Deduplicated because each entry becomes a React key downstream: a server
    // that lists one provider twice would otherwise render sibling elements
    // sharing a key.
    return { providers: [...new Set(providers)], customProviders, ldapProviders };
  } catch (error) {
    const message = getErrorDiagnostic(error);

    console.warn('Auth providers API returned error:', message);
    console.error('Failed to fetch auth providers:', error);
    return { providers: [AuthProvider.PASSWORD], customProviders: [], ldapProviders: [] };
  }
}
