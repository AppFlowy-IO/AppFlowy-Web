import { act, renderHook, waitFor } from '@testing-library/react';

import { getMeetingSettings, MeetingSettings, saveMeetingSettings } from '@/application/integrations/meeting-settings';

import { useMeetingSettings } from '../useMeetingSettings';

let mockUser = 'anne';

jest.unmock('lodash-es/isEqual');
jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: () => mockUser }));
jest.mock('@/application/integrations/meeting-settings');

const initial: MeetingSettings = {
  revision: 'one',
  preferences: { speakerLabels: false, retention: 'days7', transcriptLanguage: 'ja', autoShare: true, filingRules: [] },
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = 'anne';
  jest.mocked(getMeetingSettings).mockResolvedValue(initial);
});

it('shares one concurrent read and delivers the saved revision to every block in this account and workspace', async () => {
  const first = renderHook(() => useMeetingSettings('workspace'));
  const second = renderHook(() => useMeetingSettings('workspace'));
  const updated = { ...initial, revision: 'two', preferences: { ...initial.preferences, speakerLabels: true } };

  expect(first.result.current.loading).toBe(true);
  await waitFor(() => expect(second.result.current.settings).toEqual(initial));
  expect(getMeetingSettings).toHaveBeenCalledTimes(1);

  jest.mocked(saveMeetingSettings).mockResolvedValueOnce(updated);
  await act(async () => {
    await first.result.current.save({ ...initial, preferences: updated.preferences });
  });
  expect(saveMeetingSettings).toHaveBeenCalledWith('workspace', { ...updated, revision: 'one' });
  expect(second.result.current.settings).toEqual(updated);
});

it('preserves unchanged settings across focus and applies changed preferences even at the same revision', async () => {
  const { result } = renderHook(() => useMeetingSettings('workspace'));

  await waitFor(() => expect(result.current.settings).toEqual(initial));
  const copy = { ...initial, preferences: { ...initial.preferences } };

  jest.mocked(getMeetingSettings).mockResolvedValueOnce(copy);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(getMeetingSettings).toHaveBeenCalledTimes(2);
  expect(result.current.settings).toBe(initial);
  const changed = { ...initial, preferences: { ...initial.preferences, speakerLabels: true } };

  jest.mocked(getMeetingSettings).mockResolvedValueOnce(changed);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(result.current.settings).toBe(changed);
});

it('does not expose an old account or workspace response after switching users', async () => {
  let finish!: (value: MeetingSettings) => void;
  const old = new Promise<MeetingSettings>((resolve) => {
    finish = resolve;
  });

  jest
    .mocked(getMeetingSettings)
    .mockReturnValueOnce(old)
    .mockResolvedValueOnce({ ...initial, revision: 'other' });
  const hook = renderHook((id: string) => useMeetingSettings(id), { initialProps: 'first' });

  mockUser = 'eva';
  hook.rerender('second');
  await waitFor(() => expect(hook.result.current.settings?.revision).toBe('other'));
  await act(async () => {
    finish(initial);
    await old;
  });
  expect(hook.result.current.settings?.revision).toBe('other');
  mockUser = 'anne';
  hook.rerender('second');
  expect(hook.result.current.settings).toBeUndefined();
  await waitFor(() => expect(hook.result.current.settings).toEqual(initial));
});

it('makes no request for a disabled block and keeps existing preferences when a revision conflicts', async () => {
  const hook = renderHook((enabled: boolean) => useMeetingSettings('workspace', enabled), { initialProps: false });

  expect(getMeetingSettings).not.toHaveBeenCalled();
  hook.rerender(true);
  await waitFor(() => expect(hook.result.current.settings).toEqual(initial));
  jest.mocked(saveMeetingSettings).mockRejectedValueOnce(new Error('revision conflict'));
  await expect(hook.result.current.save(initial)).rejects.toThrow('revision conflict');
  expect(saveMeetingSettings).toHaveBeenCalledTimes(1);
  expect(hook.result.current.settings).toEqual(initial);
});

it('keeps speaker labels off without showing a retry when the settings route is unavailable', async () => {
  jest.mocked(getMeetingSettings).mockResolvedValueOnce(undefined);
  const { result } = renderHook(() => useMeetingSettings('workspace'));

  await waitFor(() => expect(result.current.unsupported).toBe(true));
  expect(result.current.loading).toBe(false);
  expect(result.current.failed).toBe(true);
  expect(result.current.settings).toBeUndefined();
});

it('allows reloading preferences after a transient server failure', async () => {
  jest.mocked(getMeetingSettings).mockRejectedValueOnce(new Error('server unavailable'));
  const { result } = renderHook(() => useMeetingSettings('workspace'));

  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(result.current.unsupported).toBe(false);
  act(() => result.current.reload());
  await waitFor(() => expect(result.current.settings).toEqual(initial));
  expect(result.current.failed).toBe(false);
});

it('loads the current revision after a conflict even if a focus refresh is still pending', async () => {
  const { result } = renderHook(() => useMeetingSettings('workspace'));

  await waitFor(() => expect(result.current.settings).toEqual(initial));
  let finish!: (value: MeetingSettings) => void;
  const stale = new Promise<MeetingSettings>((resolve) => {
    finish = resolve;
  });
  const current = { ...initial, revision: 'two' };

  jest.mocked(getMeetingSettings).mockReturnValueOnce(stale).mockResolvedValueOnce(current);
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  jest.mocked(saveMeetingSettings).mockRejectedValueOnce(new Error('revision conflict'));
  await expect(result.current.save(initial)).rejects.toThrow('revision conflict');
  act(() => result.current.reload());
  expect(result.current.loading).toBe(true);
  expect(result.current.settings).toBeUndefined();
  await waitFor(() => expect(result.current.settings).toEqual(current));
  await act(async () => {
    finish(initial);
    await stale;
  });
  expect(getMeetingSettings).toHaveBeenCalledTimes(3);
  expect(result.current.settings).toEqual(current);
});
