import {
  type CloudCalendarEvent,
  type ConnectedCalendar,
  type IntegrationConnection,
  type IntegrationProvider,
  type OAuthProvider,
  isIntegrationProvider,
} from '@/application/integrations/types';
import { captureTokenSession, isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';
import { throwIfAborted } from '@/application/utils/shared-request';

import { APIResponse, executeAPIRequest, getAxios } from './core';

const REQUEST_TIMEOUT_MS = 45_000;
const calendarOptions = { timeout: 50_000 };
const privateResponse = { suppressResponseDataLogging: true };

/** Show the exact installation receiving an app password, including any path prefix. */
export function calendarServer() {
  const base = getAxios()?.defaults?.baseURL;

  if (!base || !window.isSecureContext) return;
  const url = new URL(base, window.location.origin);

  if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
    return url.href.replace(/\/$/, '');
  }
}

export async function connectICloudCalendar(
  workspaceId: string,
  server: string,
  account: TokenSessionWitness,
  email: string,
  appPassword: string,
  signal: AbortSignal
) {
  if (!server || calendarServer() !== server) throw new Error('Calendar server changed');
  const connection = await executeAPIRequest<IntegrationConnection>(
    () =>
      getAxios()?.post(
        '/api/integrations/calendars/icloud',
        { workspace_id: workspaceId, email: email.trim(), app_specific_password: appPassword.trim() },
        {
          ...calendarOptions,
          signal,
          authSessionWitness: account,
          // Browser XHR follows redirects automatically, including body-preserving 307s.
          adapter: 'fetch',
          fetchOptions: { redirect: 'error' },
        }
      ),
    privateResponse
  );

  if (!connection?.id || connection.provider !== 'icloud-calendar' || connection.status !== 'active') {
    throw new Error('Invalid iCloud connection');
  }
}

export async function listCalendars(workspaceId: string, connectionId: string, signal?: AbortSignal) {
  const calendars = await executeAPIRequest<ConnectedCalendar[]>(
    () =>
      getAxios()?.post(
        '/api/integrations/calendars/list',
        { workspace_id: workspaceId, connection_id: connectionId },
        { ...calendarOptions, signal }
      ),
    privateResponse
  );

  if (
    !Array.isArray(calendars) ||
    !calendars.every(
      (item) =>
        typeof item?.id === 'string' && item.id && typeof item.name === 'string' && typeof item.is_primary === 'boolean'
    )
  )
    throw new Error('Invalid calendar list');
  return calendars;
}

const eventPageSize = 100;

interface CalendarEventPage {
  items: CloudCalendarEvent[];
  next_cursor?: string;
}

// The private cache varies on this header. Opaque calendar IDs can be email
// addresses, so keep them and provider continuations out of the request URL.
function calendarQuery(body: object) {
  const bytes = new TextEncoder().encode(JSON.stringify(body));

  if (bytes.length > 4608) return;
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function listCalendarEvents(
  workspaceId: string,
  connectionId: string,
  calendarId: string,
  start: number,
  end: number,
  signal?: AbortSignal,
  onPage?: (items: CloudCalendarEvent[]) => void
) {
  const account = captureTokenSession();
  const http = getAxios();
  const window = {
    workspace_id: workspaceId,
    connection_id: connectionId,
    calendar_id: calendarId,
    time_min: new Date(start).toISOString(),
    time_max: new Date(end).toISOString(),
  };
  const events = new Map<string, CloudCalendarEvent>();
  const visited = new Set<string>();
  let cursor: string | undefined;
  const check = () => {
    if (signal) throwIfAborted(signal);
    if (http !== getAxios() || !isTokenSessionCurrent(account)) throw new Error('Calendar session changed');
  };

  // Bound a broken provider that keeps issuing different continuation tokens.
  // Fail the calendar instead of treating a partial poll as complete.
  for (let page = 0; page < 128; page++) {
    check();
    const body = cursor ? { ...window, cursor } : window;
    const encoded = calendarQuery(body);
    const path = '/api/integrations/calendars/events';
    const options = { ...calendarOptions, signal, params: { limit: eventPageSize }, authSessionWitness: account };
    const result: CalendarEventPage | CloudCalendarEvent[] = await executeAPIRequest<
      CalendarEventPage | CloudCalendarEvent[]
    >(async () => {
      if (encoded) {
        try {
          return await http?.get(path, {
            ...options,
            sessionResponseCache: true,
            headers: { 'x-appflowy-calendar-query': encoded },
          });
        } catch (error) {
          // Older installations expose only POST. Never mask a denied read
          // or a provider error by replaying it through another route.
          if ((error as { response?: { status?: number } })?.response?.status !== 405) throw error;
          check();
        }
      }

      return http?.post(path, body, options);
    }, privateResponse);

    check();
    if (Array.isArray(result)) {
      if (cursor) throw new Error('Calendar pagination unavailable');
      onPage?.(result);
      return result;
    }

    const { items, next_cursor: next } = result;

    if (
      !Array.isArray(items) ||
      items.length > eventPageSize ||
      (next !== undefined && (typeof next !== 'string' || !next || visited.has(next)))
    ) {
      throw new Error('Invalid calendar page');
    }

    const added = items.filter((item) => {
      if (!item?.id || events.has(item.id)) return false;
      events.set(item.id, item);
      return true;
    });

    if (added.length) onPage?.(added);
    if (!next) return Array.from(events.values());
    visited.add(next);
    cursor = next;
  }

  throw new Error('Calendar pagination did not finish');
}

/** Proxy metadata requests without exposing provider credentials. */
export async function queryIntegration<T>(
  workspaceId: string,
  connectionId: string,
  endpoint: string,
  params: Record<string, string> = {},
  signal?: AbortSignal
): Promise<T> {
  const response = await executeAPIRequest<{ data: T }>(
    () =>
      getAxios()?.post(
        '/api/integrations/proxy',
        {
          workspace_id: workspaceId,
          connection_id: connectionId,
          method: 'GET',
          endpoint,
          params,
        },
        { signal, timeout: REQUEST_TIMEOUT_MS }
      ),
    { suppressResponseDataLogging: true }
  );

  return response.data;
}

interface ConnectProviderResponse {
  oauth_url: string;
  connection_id: string;
}

export async function getConfiguredProviders(signal?: AbortSignal): Promise<IntegrationProvider[]> {
  // Read the provider keys from the projection also available on older installations.
  const response = await executeAPIRequest<{ connections?: string[] }>(() =>
    getAxios()?.get('/api/server-info', {
      headers: { 'x-platform': 'app' },
      skipResponseCache: true,
      signal,
      timeout: REQUEST_TIMEOUT_MS,
    })
  );

  // An omitted capability is unknown on older servers; an empty list is authoritative.
  return response.connections?.filter(isIntegrationProvider) ?? ['google-drive', 'google-calendar'];
}

export async function listConnections(workspaceId: string, signal?: AbortSignal): Promise<IntegrationConnection[]> {
  const response = await executeAPIRequest<{ connections: IntegrationConnection[] }>(
    () =>
      getAxios()?.get('/api/integrations/connections', {
        params: { workspace_id: workspaceId, include_metadata: true },
        skipResponseCache: true,
        signal,
        timeout: REQUEST_TIMEOUT_MS,
      }),
    { suppressResponseDataLogging: true }
  );

  return response.connections;
}

export function connectProvider(workspaceId: string, provider: OAuthProvider, signal?: AbortSignal) {
  return executeAPIRequest<ConnectProviderResponse>(
    () =>
      getAxios()?.post<APIResponse<ConnectProviderResponse>>(
        `/api/integrations/connect/${provider}`,
        { workspace_id: workspaceId },
        { signal, timeout: REQUEST_TIMEOUT_MS }
      ),
    { suppressResponseDataLogging: true }
  );
}

export function confirmConnection(
  workspaceId: string,
  provider: OAuthProvider,
  connectionId: string,
  oauthQuery: string,
  signal?: AbortSignal
) {
  return executeAPIRequest<{ success: boolean; connection?: IntegrationConnection }>(
    () =>
      getAxios()?.post(
        '/api/integrations/connections/callback',
        {
          workspace_id: workspaceId,
          provider,
          connection_id: connectionId,
          oauth_query: oauthQuery,
        },
        { signal, timeout: REQUEST_TIMEOUT_MS }
      ),
    { suppressResponseDataLogging: true }
  );
}

export function disconnectConnection(connectionId: string, signal?: AbortSignal) {
  return executeAPIRequest<{ success: boolean }>(() =>
    getAxios()?.delete(`/api/integrations/connections/${encodeURIComponent(connectionId)}`, {
      signal,
      timeout: REQUEST_TIMEOUT_MS,
    })
  );
}

export async function getConnectionEmail(
  workspaceId: string,
  connection: Pick<IntegrationConnection, 'id' | 'provider'>,
  signal?: AbortSignal
): Promise<string | undefined> {
  if (connection.provider !== 'google-drive' && connection.provider !== 'google-calendar') return;
  const response = await executeAPIRequest<{ data: { user?: { emailAddress?: string }; email?: string } }>(
    () =>
      getAxios()?.post(
        '/api/integrations/proxy',
        {
          workspace_id: workspaceId,
          connection_id: connection.id,
          method: 'GET',
          endpoint: connection.provider === 'google-drive' ? '/drive/v3/about/?fields=user' : '/oauth2/v2/userinfo',
        },
        { signal, timeout: REQUEST_TIMEOUT_MS }
      ),
    { suppressResponseDataLogging: true }
  );
  const email = connection.provider === 'google-drive' ? response.data?.user?.emailAddress : response.data?.email;

  return typeof email === 'string' && email.trim() ? email : undefined;
}

/** The Google Picker SDK needs this account's access token. Never cache or log it. */
export async function getConnectionAccessToken(workspaceId: string, connectionId: string, signal?: AbortSignal) {
  const response = await executeAPIRequest<{ access_token: string }>(
    () =>
      getAxios()?.get(`/api/integrations/connections/${encodeURIComponent(connectionId)}/token`, {
        params: { workspace_id: workspaceId },
        signal,
        timeout: REQUEST_TIMEOUT_MS,
      }),
    { suppressResponseDataLogging: true }
  );

  if (!response.access_token) throw new Error('Missing Google Drive access token');
  return response.access_token;
}
