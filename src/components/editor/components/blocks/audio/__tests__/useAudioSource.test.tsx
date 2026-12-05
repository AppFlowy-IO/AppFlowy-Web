import { act, renderHook, waitFor } from '@testing-library/react';

import { fetchFile } from '@/utils/download';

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

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = 'owner';
  URL.createObjectURL = jest.fn().mockReturnValue('blob:audio');
  URL.revokeObjectURL = jest.fn();
  fetchMock.mockResolvedValue(response());
});

it('retains the same protected resource across rerenders, focus and same-account refresh; revokes on unmount', async () => {
  const { result, rerender, unmount } = renderHook(() => useAudioSource(source, 0));

  await waitFor(() => expect(result.current.url).toBe('blob:audio'));
  act(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  rerender();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  const signal = fetchMock.mock.calls[0][1];

  unmount();
  expect(signal?.aborted).toBe(true);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:audio');
});

it('does not expose an old account resource while the replacement is loading', async () => {
  const { result, rerender } = renderHook(() => useAudioSource(source, 0));

  await waitFor(() => expect(result.current.url).toBe('blob:audio'));
  let resolve!: (value: Response) => void;

  fetchMock.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  mockUser = 'another';
  rerender();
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
  const { result, rerender } = renderHook(({ url }) => useAudioSource(url, 0), { initialProps: { url: source } });

  rerender({ url: 'https://public.example/new.mp3' });
  await act(async () => resolve(response()));
  expect(result.current.url).toBe('https://public.example/new.mp3');
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it('reports download failures and recovers only on explicit Retry', async () => {
  fetchMock.mockRejectedValueOnce(new Error('Unavailable'));
  const { result, rerender } = renderHook(({ attempt }) => useAudioSource(source, attempt), {
    initialProps: { attempt: 0 },
  });

  await waitFor(() => expect(result.current.error).toBe(true));
  rerender({ attempt: 0 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  rerender({ attempt: 1 });
  await waitFor(() => expect(result.current.url).toBe('blob:audio'));
});

it('does not fetch public links with account credentials or attempt device-local paths', () => {
  const { result, rerender } = renderHook(({ url }) => useAudioSource(url, 0), {
    initialProps: { url: 'https://public.example/audio.mp3' },
  });

  expect(result.current.url).toBe('https://public.example/audio.mp3');
  rerender({ url: 'file:///Users/audio.mp3' });
  expect(result.current.error).toBe(true);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('bounds a stalled protected download and aborts it before offering Retry', async () => {
  jest.useFakeTimers();
  fetchMock.mockImplementationOnce(() => new Promise(() => undefined));
  const { result, unmount } = renderHook(() => useAudioSource(source, 0));

  try {
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(result.current.error).toBe(true);
    expect(fetchMock.mock.calls[0][1]?.aborted).toBe(true);
  } finally {
    unmount();
    jest.useRealTimers();
  }
});
