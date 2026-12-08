import { act, renderHook, waitFor } from '@testing-library/react';

import { fetchFile } from '@/utils/download';

import { retainAudioFile } from '../audio-file-cache';
import { useAudioSource } from '../useAudioSource';

let mockUser = 'owner';

jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: () => mockUser }));
jest.mock('@/utils/download', () => ({ fetchFile: jest.fn() }));
jest.mock('@/utils/file-storage-url', () => ({
  isAppFlowyAuthenticatedFileUrl: (url: string) => url.startsWith('https://cloud.example/'),
  isLocalFilePath: (url: string) => url.startsWith('file:') || url.startsWith('/Users/'),
}));
const fetchMock = jest.mocked(fetchFile);
const source = 'https://cloud.example/audio.mp3';
const response = () => ({ ok: true, blob: async () => new Blob(['audio']) } as Response);
const play = { source, attempt: 0, requested: true };
const render = (props = play) =>
  renderHook(({ source, attempt, requested }) => useAudioSource(source, attempt, requested), {
    initialProps: props,
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = 'owner';
  URL.createObjectURL = jest.fn().mockReturnValue('blob:audio');
  URL.revokeObjectURL = jest.fn();
  fetchMock.mockResolvedValue(response());
});

it('downloads protected audio only once playback is requested', async () => {
  const { result, rerender, unmount } = render({ ...play, requested: false });

  expect(result.current).toEqual({ url: '', error: false, loading: false });
  await act(async () => undefined);
  expect(fetchMock).not.toHaveBeenCalled();
  rerender(play);
  expect(result.current.loading).toBe(true);
  await waitFor(() => expect(result.current.url).toBe('blob:audio'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  unmount();
});

it('retains the same protected resource across rerenders, focus and same-account refresh; revokes on unmount', async () => {
  const { result, rerender, unmount } = render();

  await waitFor(() => expect(result.current.url).toBe('blob:audio'));
  act(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  rerender(play);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  const signal = fetchMock.mock.calls[0][1];

  unmount();
  await act(async () => undefined);
  expect(signal?.aborted).toBe(false);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:audio');
});

it('plays bytes another consumer already downloaded without a second request', async () => {
  const assistant = retainAudioFile(source, 'owner');
  const { result, rerender, unmount } = render({ ...play, requested: false });

  await assistant.load();
  assistant.release();
  rerender(play);
  await waitFor(() => expect(result.current.url).toBe('blob:audio'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  unmount();
});

it('does not expose an old account resource while the replacement is loading', async () => {
  const { result, rerender } = render();

  await waitFor(() => expect(result.current.url).toBe('blob:audio'));
  let resolve!: (value: Response) => void;

  fetchMock.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  mockUser = 'another';
  rerender(play);
  expect(result.current.url).toBe('');
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:audio');
  jest.mocked(URL.createObjectURL).mockReturnValue('blob:another');
  await act(async () => resolve(response()));
  expect(result.current.url).toBe('blob:another');
});

it('ignores a late authenticated download after source replacement', async () => {
  let resolve!: (value: Response) => void;

  fetchMock.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  const { result, rerender } = render();

  rerender({ ...play, source: 'https://public.example/new.mp3' });
  await act(async () => resolve(response()));
  expect(result.current.url).toBe('https://public.example/new.mp3');
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it('reports download failures and recovers only on explicit Retry, with fresh bytes', async () => {
  fetchMock.mockRejectedValueOnce(new Error('Unavailable'));
  const { result, rerender } = render();

  await waitFor(() => expect(result.current.error).toBe(true));
  rerender(play);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  rerender({ ...play, attempt: 1 });
  await waitFor(() => expect(result.current.url).toBe('blob:audio'));
  expect(fetchMock).toHaveBeenCalledTimes(2);
  rerender({ ...play, attempt: 2 });
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
});

it('does not fetch public links with account credentials or attempt device-local paths', () => {
  const { result, rerender } = render({ ...play, source: 'https://public.example/audio.mp3' });

  expect(result.current.url).toBe('https://public.example/audio.mp3');
  rerender({ ...play, source: 'file:///Users/audio.mp3' });
  expect(result.current.error).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('fails a download that receives nothing for the stall limit, then offers Retry', async () => {
  jest.useFakeTimers();
  fetchMock.mockImplementationOnce(() => new Promise(() => undefined));
  const { result, unmount } = render();

  try {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    expect(result.current.error).toBe(true);
    expect(fetchMock.mock.calls[0][1]?.aborted).toBe(true);
  } finally {
    unmount();
    jest.useRealTimers();
  }
});
