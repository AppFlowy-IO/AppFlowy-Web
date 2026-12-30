import { linkMeetingDatabase } from '@/application/integrations/meeting-aggregate';
import { executeAPIRequest } from '@/application/services/js-services/http/core';

import {
  ensureDefaultMeetingDatabase,
  getMeetingPolicy,
  getMeetingSettings,
  initializePrivateMeetingDatabase,
  isMeetingSettingsUnsupported,
  openPrivateMeetingDatabase,
  subscribeMeetingSettingsSupport,
} from '../meeting-settings';

let mockServer: string;
let mockLogin = { userId: 'me', generation: 1 };

jest.mock('@/application/integrations/meeting-aggregate', () => ({ linkMeetingDatabase: jest.fn() }));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => mockLogin,
  isTokenSessionCurrent: (session: typeof mockLogin) =>
    session.userId === mockLogin.userId && session.generation === mockLogin.generation,
}));
const mockGet = jest.fn();
const mockPost = jest.fn();

jest.mock('@/application/services/js-services/http/core', () => ({
  executeAPIRequest: jest.fn(),
  getAxios: () => ({ get: mockGet, post: mockPost }),
}));
jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: () => mockServer }));

const api = jest.mocked(executeAPIRequest);
const saved = { preferences: { speakerLabels: false, filingRules: [] }, revision: 'one' };
const policy = { mode: 'database', view_id: 'view', database_id: 'database', required_for_all: true };

beforeEach(() => {
  mockServer = 'https://current.example';
  api.mockReset();
  jest.mocked(linkMeetingDatabase).mockReset();
});

it('accepts explicit workspace policy and recognizable pre-policy settings', async () => {
  api
    .mockResolvedValueOnce({ ai_model: '' })
    .mockResolvedValueOnce({ meeting_database: { mode: 'disabled' } })
    .mockResolvedValueOnce({ meeting_database: policy });

  await expect(getMeetingPolicy('workspace')).resolves.toBeUndefined();
  await expect(getMeetingPolicy('workspace')).resolves.toEqual({ mode: 'disabled' });
  await expect(getMeetingPolicy('workspace')).resolves.toEqual(policy);
});

it.each([
  null,
  {},
  { ai_model: false },
  { ai_model: '', meeting_database: null },
  { meeting_database: { mode: 'unknown' } },
  { meeting_database: { ...policy, required_for_all: undefined } },
  { meeting_database: { ...policy, required_for_all: 'false' } },
  { meeting_database: { ...policy, view_id: '' } },
  { meeting_database: { ...policy, database_id: ' ' } },
])('never treats malformed policy as optional (%j)', async (response) => {
  api.mockResolvedValueOnce(response);

  await expect(getMeetingPolicy('workspace')).rejects.toThrow('Invalid workspace meeting policy');
});

it.each([404, 405])('stops retrying an unsupported settings endpoint only on that deployment (%i)', async (status) => {
  const notify = jest.fn();
  const unsubscribe = subscribeMeetingSettingsSupport(notify);

  mockServer = `https://legacy-${status}.example`;
  api.mockRejectedValueOnce({ httpStatus: status, code: status });
  try {
    await expect(getMeetingSettings('workspace')).resolves.toBeUndefined();
    expect(isMeetingSettingsUnsupported()).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    await expect(getMeetingSettings('another')).resolves.toBeUndefined();
    expect(api).toHaveBeenCalledTimes(1);
    mockServer = 'https://current.example';
    expect(isMeetingSettingsUnsupported()).toBe(false);
  } finally {
    unsubscribe();
  }
});

it.each([
  { httpStatus: 401 },
  { httpStatus: 403 },
  { httpStatus: 404, code: 1003 },
  { httpStatus: 503 },
  new Error('network failure'),
])('keeps a failed settings request retryable (%j)', async (error) => {
  api.mockRejectedValueOnce(error).mockResolvedValueOnce(saved);
  await expect(getMeetingSettings('workspace')).rejects.toBe(error);
  expect(isMeetingSettingsUnsupported()).toBe(false);
  await expect(getMeetingSettings('workspace')).resolves.toEqual(saved);
});

it('does not hide settings on a known supported server after a later workspace 404', async () => {
  const error = { httpStatus: 404, code: 404 };

  api.mockResolvedValueOnce(saved).mockRejectedValueOnce(error);
  await expect(getMeetingSettings('workspace')).resolves.toEqual(saved);
  await expect(getMeetingSettings('other')).rejects.toBe(error);
  expect(isMeetingSettingsUnsupported()).toBe(false);
});

it.each([
  { speakerLabels: true, filingRules: {} },
  { speakerLabels: 'false', filingRules: [] },
  { ...saved.preferences, defaultDestination: { kind: 'unknown' } },
  { ...saved.preferences, filingRules: [{ connectionId: 'calendar', seriesId: 'weekly', destination: null }] },
])('rejects malformed preferences without disabling support (%j)', async (preferences) => {
  api.mockResolvedValueOnce({ preferences });
  await expect(getMeetingSettings('workspace')).rejects.toThrow('Invalid meeting settings');
  expect(isMeetingSettingsUnsupported()).toBe(false);
});

it('keeps private preferences and policy rechecks out of the shared URL cache and response logs', async () => {
  const signal = new AbortController().signal;

  api.mockResolvedValueOnce(saved).mockResolvedValueOnce({ meeting_database: policy });
  await getMeetingSettings('workspace', signal);
  await getMeetingPolicy('workspace', signal);
  for (const [request, options] of api.mock.calls) {
    expect(options?.suppressResponseDataLogging).toBe(true);
    await request();
  }
  const expected = expect.objectContaining({ signal, skipResponseCache: true });

  expect(mockGet).toHaveBeenCalledWith('/api/workspace/workspace/settings/meeting-notes', expected);
  expect(mockGet).toHaveBeenCalledWith('/api/workspace/workspace/settings', expected);
});

describe('opening the private Grid', () => {
  const grid = { database_id: 'db', view_id: 'tab', container_id: 'page', space_id: 'space' };
  const signal = new AbortController().signal;
  const offline = { sourceDomain: 'transport', code: -1 };

  it('opens the member Grid separately from setting a default destination', async () => {
    api.mockResolvedValueOnce(grid).mockResolvedValueOnce({ database: null });
    await openPrivateMeetingDatabase('workspace', signal);
    await ensureDefaultMeetingDatabase('workspace', signal);
    expect(linkMeetingDatabase).toHaveBeenCalledTimes(1);
    expect(linkMeetingDatabase).toHaveBeenCalledWith('workspace', 'db', 'tab');
    for (const [request] of api.mock.calls) await request();

    expect(mockPost.mock.calls.map(([url]) => url)).toEqual([
      '/api/workspace/workspace/v2/meeting-database/private',
      '/api/workspace/workspace/v2/meeting-database/private/default',
    ]);
  });

  it('shares first use across mounts and lets a second consumer finish after the first unmounts', async () => {
    api.mockResolvedValueOnce(grid);
    const controller = new AbortController();
    const first = initializePrivateMeetingDatabase('workspace', controller.signal);
    const second = initializePrivateMeetingDatabase('workspace', signal);

    controller.abort();
    await expect(first).rejects.toMatchObject({ name: 'AbortError' });
    await expect(second).resolves.toEqual(grid);
    expect(api).toHaveBeenCalledTimes(1);
    expect(linkMeetingDatabase).toHaveBeenCalledTimes(1);
  });

  it('does not report cached navigation as a successful link and lets setup retry', async () => {
    api.mockResolvedValueOnce(grid).mockRejectedValueOnce(offline).mockResolvedValueOnce(grid);
    await openPrivateMeetingDatabase('workspace', signal);
    await expect(initializePrivateMeetingDatabase('workspace', signal)).rejects.toEqual(offline);
    await expect(initializePrivateMeetingDatabase('workspace', signal)).resolves.toEqual(grid);
    expect(linkMeetingDatabase).toHaveBeenCalledTimes(2);
  });

  it('links a provisioned private tab without overwriting a concurrent filing choice', async () => {
    api.mockResolvedValueOnce({ database: grid }).mockResolvedValueOnce({ database: null });
    await ensureDefaultMeetingDatabase('workspace', signal);
    await ensureDefaultMeetingDatabase('workspace', signal);
    expect(linkMeetingDatabase).toHaveBeenCalledTimes(1);
    expect(linkMeetingDatabase).toHaveBeenCalledWith('workspace', 'db', 'tab');
  });

  it('never links a default returned to a different session or a malformed binding', async () => {
    api.mockResolvedValueOnce({ database: grid }).mockResolvedValueOnce({ database: { ...grid, view_id: ' ' } });
    const pending = ensureDefaultMeetingDatabase('workspace', signal);

    mockLogin = { ...mockLogin, generation: mockLogin.generation + 1 };
    await expect(pending).rejects.toThrow('Meeting account changed');
    await expect(ensureDefaultMeetingDatabase('workspace', signal)).rejects.toThrow('Invalid meeting database response');
    expect(linkMeetingDatabase).not.toHaveBeenCalled();
  });

  it('reuses only the active login and workspace binding on transport failure', async () => {
    api.mockResolvedValueOnce(grid).mockRejectedValue(offline);
    await expect(openPrivateMeetingDatabase('one', signal)).resolves.toEqual(grid);
    await expect(openPrivateMeetingDatabase('one', signal)).resolves.toEqual(grid);
    await expect(openPrivateMeetingDatabase('two', signal)).rejects.toEqual(offline);
    mockServer = 'https://other.example';
    await expect(openPrivateMeetingDatabase('one', signal)).rejects.toEqual(offline);
    mockServer = 'https://current.example';
    mockLogin = { ...mockLogin, generation: mockLogin.generation + 1 };
    await expect(openPrivateMeetingDatabase('one', signal)).rejects.toEqual(offline);
  });

  it('never reuses a binding after access is denied', async () => {
    const denied = { sourceDomain: 'http', code: 403 };

    api.mockResolvedValueOnce(grid).mockRejectedValueOnce(denied).mockRejectedValueOnce(offline);
    await openPrivateMeetingDatabase('one', signal);
    await expect(openPrivateMeetingDatabase('one', signal)).rejects.toEqual(denied);
    await expect(openPrivateMeetingDatabase('one', signal)).rejects.toEqual(offline);
  });

  it.each([undefined, null, { database: grid }, { ...grid, space_id: '  ' }])(
    'rejects an invalid binding (%j)',
    async (invalid) => {
      api.mockResolvedValueOnce(invalid);
      await expect(openPrivateMeetingDatabase('one', signal)).rejects.toThrow('Invalid private meeting database');
    }
  );
});
