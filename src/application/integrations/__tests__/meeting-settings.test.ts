import { executeAPIRequest } from '@/application/services/js-services/http/core';

import {
  getMeetingPolicy,
  getMeetingSettings,
  isMeetingSettingsUnsupported,
  subscribeMeetingSettingsSupport,
} from '../meeting-settings';

let mockServer: string;
const mockGet = jest.fn();

jest.mock('@/application/services/js-services/http/core', () => ({
  executeAPIRequest: jest.fn(),
  getAxios: () => ({ get: mockGet }),
}));
jest.mock('@/utils/cloud-base-url', () => ({ getCloudBaseURL: () => mockServer }));

const api = jest.mocked(executeAPIRequest);
const saved = { preferences: { speakerLabels: false, filingRules: [] }, revision: 'one' };
const policy = { mode: 'database', view_id: 'view', database_id: 'database', required_for_all: true };

beforeEach(() => {
  mockServer = 'https://current.example';
  api.mockReset();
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
