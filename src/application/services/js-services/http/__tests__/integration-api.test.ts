import { IntegrationConnection } from '@/application/integrations/types';

import { captureTokenSession } from '@/application/session/token';

import { executeAPIRequest, getAxios } from '../core';
import {
  calendarServer,
  connectICloudCalendar,
  listCalendars,
  listCalendarEvents,
  getConfiguredProviders,
  listConnections,
  connectProvider,
  confirmConnection,
  disconnectConnection,
  getConnectionEmail,
  getConnectionAccessToken,
} from '../integration-api';

jest.mock('../core', () => ({
  getAxios: jest.fn(),
  executeAPIRequest: jest.fn(async (request: () => Promise<{ data: { data: unknown } }>) => (await request()).data.data),
}));

describe('integration API contract', () => {
  const get = jest.fn();
  const post = jest.fn();
  const remove = jest.fn();
  const signal = new AbortController().signal;
  const connection: IntegrationConnection = {
    id: 'connection',
    provider: 'google-drive',
    status: 'active',
    connected_at: '2026-09-19',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getAxios).mockReturnValue({ get, post, delete: remove } as unknown as ReturnType<typeof getAxios>);
  });

  it.each([
    [[], []],
    [
      ['outlook-calendar', 'icloud-calendar', 'unknown'],
      ['outlook-calendar', 'icloud-calendar'],
    ],
    [['google-drive', 'slack'], ['google-drive']],
    [undefined, ['google-drive', 'google-calendar']],
  ])('reads configured providers from the native capability projection (%s)', async (configured, expected) => {
    get.mockResolvedValue({ data: { data: { connections: configured } } });
    await expect(getConfiguredProviders(signal)).resolves.toEqual(expected);
    expect(get).toHaveBeenCalledWith(
      '/api/server-info',
      expect.objectContaining({
        headers: { 'x-platform': 'app' },
        signal,
        timeout: expect.any(Number),
      })
    );
  });

  it('loads the current workspace connections and preserves account metadata', async () => {
    get.mockResolvedValue({ data: { data: { connections: [connection] } } });
    await expect(listConnections('workspace', signal)).resolves.toEqual([connection]);
    expect(get).toHaveBeenCalledWith(
      '/api/integrations/connections',
      expect.objectContaining({ params: { workspace_id: 'workspace', include_metadata: true }, signal })
    );
  });

  it('retrieves only the selected account access token without response logging', async () => {
    get.mockResolvedValue({ data: { data: { access_token: 'test-access', refresh_token: 'never-return' } } });
    await expect(getConnectionAccessToken('workspace', 'account/one', signal)).resolves.toBe('test-access');
    expect(get).toHaveBeenLastCalledWith(
      '/api/integrations/connections/account%2Fone/token',
      expect.objectContaining({ params: { workspace_id: 'workspace' }, signal })
    );
    expect(executeAPIRequest).toHaveBeenLastCalledWith(expect.any(Function), { suppressResponseDataLogging: true });
  });

  it('initiates and confirms with the original state binding and unmodified OAuth query', async () => {
    post.mockResolvedValueOnce({
      data: { data: { oauth_url: 'https://accounts.google.com', connection_id: 'pending-id' } },
    });
    await expect(connectProvider('workspace', 'google-calendar', signal)).resolves.toMatchObject({
      connection_id: 'pending-id',
    });
    expect(post).toHaveBeenLastCalledWith(
      '/api/integrations/connect/google-calendar',
      { workspace_id: 'workspace' },
      expect.objectContaining({ signal })
    );
    post.mockResolvedValueOnce({ data: { data: { success: true, connection } } });
    const query = 'code=code%2Bvalue&state=state&scope=calendar';

    await confirmConnection('workspace', 'google-calendar', 'pending-id', query, signal);
    expect(post).toHaveBeenLastCalledWith(
      '/api/integrations/connections/callback',
      { workspace_id: 'workspace', provider: 'google-calendar', connection_id: 'pending-id', oauth_query: query },
      expect.objectContaining({ signal })
    );
    expect(executeAPIRequest).toHaveBeenLastCalledWith(expect.any(Function), { suppressResponseDataLogging: true });
  });

  it('propagates a rejected disconnect instead of reporting success', async () => {
    remove.mockResolvedValue({ data: { data: { success: false } } });
    await expect(disconnectConnection('connection', signal)).resolves.toEqual({ success: false });
    expect(remove).toHaveBeenCalledWith('/api/integrations/connections/connection', expect.objectContaining({ signal }));
  });

  it.each([
    [
      'google-drive',
      '/drive/v3/about/?fields=user',
      { user: { emailAddress: 'drive@example.com' } },
      'drive@example.com',
    ],
    ['google-calendar', '/oauth2/v2/userinfo', { email: 'calendar@example.com' }, 'calendar@example.com'],
  ])('resolves %s email through the server proxy', async (provider, endpoint, data, email) => {
    post.mockResolvedValue({ data: { data: { data } } });
    await expect(getConnectionEmail('workspace', { ...connection, provider: provider as string }, signal)).resolves.toBe(
      email
    );
    expect(post).toHaveBeenCalledWith(
      '/api/integrations/proxy',
      { workspace_id: 'workspace', connection_id: 'connection', method: 'GET', endpoint },
      expect.objectContaining({ signal })
    );
  });

  it('falls back on 405 with the same calendar and UTC bounds in the POST body', async () => {
    const calendars = [{ id: 'opaque/+?=', name: 'Planning', is_primary: false }];

    get.mockRejectedValueOnce({ response: { status: 405 } });
    post.mockResolvedValueOnce({ data: { data: calendars } }).mockResolvedValueOnce({ data: { data: [] } });
    await expect(listCalendars('ws', 'id', signal)).resolves.toEqual(calendars);
    await expect(listCalendarEvents('ws', 'id', calendars[0].id, 0, 60000, signal)).resolves.toEqual([]);
    expect(post).toHaveBeenNthCalledWith(
      1,
      '/api/integrations/calendars/list',
      { workspace_id: 'ws', connection_id: 'id' },
      expect.objectContaining({ signal })
    );
    expect(post).toHaveBeenNthCalledWith(
      2,
      '/api/integrations/calendars/events',
      {
        workspace_id: 'ws',
        connection_id: 'id',
        calendar_id: 'opaque/+?=',
        time_min: '1970-01-01T00:00:00.000Z',
        time_max: '1970-01-01T00:01:00.000Z',
      },
      expect.objectContaining({ params: { limit: 100 }, signal })
    );
    await expect(getConnectionEmail('ws', { id: 'id', provider: 'outlook-calendar' })).resolves.toBeUndefined();
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('keeps query bounds across empty pages, deduplicates instances and reports each new batch', async () => {
    const calendar = 'Planning 日程/+?=&@example.org';
    const first = { id: 'event-one' };
    const second = { id: 'event-two' };
    const onPage = jest.fn();

    for (const data of [
      { items: [first], next_cursor: 'one/+?=&' },
      { items: [], next_cursor: 'two' },
      { items: [first, second] },
    ])
      get.mockResolvedValueOnce({ data: { data } });

    await expect(listCalendarEvents('ws', 'id', calendar, 0, 60000, signal, onPage)).resolves.toEqual([first, second]);
    expect(onPage.mock.calls).toEqual([[[first]], [[second]]]);
    expect(get).toHaveBeenCalledTimes(3);
    const cursors = [undefined, 'one/+?=&', 'two'];

    for (const [index, [url, opts]] of get.mock.calls.entries()) {
      expect(url).toBe('/api/integrations/calendars/events');
      expect(Object.fromEntries(new URLSearchParams(opts.params.toString()))).toEqual({
        workspace_id: 'ws',
        connection_id: 'id',
        calendar_id: calendar,
        time_min: '1970-01-01T00:00:00.000Z',
        time_max: '1970-01-01T00:01:00.000Z',
        limit: '100',
        ...(index ? { cursor: cursors[index] } : {}),
      });
      expect(opts.headers).toBeUndefined();
      expect(opts.sessionResponseCache).toBe(true);
    }
    expect(executeAPIRequest).toHaveBeenLastCalledWith(expect.any(Function), { suppressResponseDataLogging: true });
  });

  it('uses POST only for an oversized encoded continuation and keeps the cursor intact', async () => {
    const cursor = '+'.repeat(2050);

    get.mockResolvedValueOnce({ data: { data: { items: [], next_cursor: cursor } } });
    post.mockResolvedValueOnce({ data: { data: { items: [{ id: 'last' }] } } });
    await expect(listCalendarEvents('ws', 'id', 'cal', 0, 60000, signal)).resolves.toEqual([{ id: 'last' }]);
    expect(get).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      '/api/integrations/calendars/events',
      expect.objectContaining({ calendar_id: 'cal', cursor }),
      expect.objectContaining({ params: { limit: 100 }, signal })
    );
  });

  it('does not replay a denied calendar read as POST', async () => {
    const denied = { response: { status: 403 } };

    get.mockRejectedValueOnce(denied);
    await expect(listCalendarEvents('ws', 'id', 'cal', 0, 60000, signal)).rejects.toBe(denied);
    expect(post).not.toHaveBeenCalled();
  });

  it.each([{ items: [], next_cursor: 'repeated' }, { items: [], next_cursor: '' }, []])(
    'rejects a broken continuation instead of completing a partial read %#',
    async (data) => {
      get
        .mockResolvedValueOnce({ data: { data: { items: [], next_cursor: 'repeated' } } })
        .mockResolvedValueOnce({ data: { data } });

      await expect(listCalendarEvents('ws', 'id', 'cal', 0, 60000, signal)).rejects.toThrow();
      expect(get).toHaveBeenCalledTimes(2);
    }
  );

  it('stops paging if the user leaves during a read', async () => {
    const controller = new AbortController();

    get.mockResolvedValueOnce({ data: { data: { items: [{ id: 'one' }], next_cursor: 'more' } } });
    await expect(
      listCalendarEvents('ws', 'id', 'cal', 0, 60000, controller.signal, () => controller.abort())
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('binds an iCloud app password to the displayed HTTPS installation and account without redirects', async () => {
    const original = Object.getOwnPropertyDescriptor(window, 'isSecureContext');
    const server = 'https://server.example.test/prefix';
    const account = captureTokenSession();
    const defaults = { baseURL: 'http://server.example.test' };

    jest.mocked(getAxios).mockReturnValue({ defaults, post } as unknown as ReturnType<typeof getAxios>);
    Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true });
    try {
      const send = () => connectICloudCalendar('ws', server, account, ' test@example.test ', ' app-only ', signal);

      expect(calendarServer()).toBeUndefined();
      await expect(send()).rejects.toThrow('Calendar server changed');
      defaults.baseURL = 'https://other.example.test';
      await expect(send()).rejects.toThrow('Calendar server changed');
      expect(post).not.toHaveBeenCalled();
      defaults.baseURL = server + '/';
      expect(calendarServer()).toBe(server);
      post.mockResolvedValueOnce({ data: { data: { ...connection, provider: 'icloud-calendar' } } });
      await send();
      expect(post).toHaveBeenCalledWith(
        '/api/integrations/calendars/icloud',
        { workspace_id: 'ws', email: 'test@example.test', app_specific_password: 'app-only' },
        expect.objectContaining({
          authSessionWitness: account,
          adapter: 'fetch',
          fetchOptions: { redirect: 'error' },
          signal,
        })
      );
      expect(executeAPIRequest).toHaveBeenLastCalledWith(expect.any(Function), { suppressResponseDataLogging: true });
    } finally {
      if (original) Object.defineProperty(window, 'isSecureContext', original);
      else Reflect.deleteProperty(window, 'isSecureContext');
    }
  });
});
