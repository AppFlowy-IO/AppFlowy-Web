import { fetchFile } from '@/utils/download';

import { AUDIO_DOWNLOAD_STALL_MS, retainAudioFile } from '../audio-file-cache';

jest.mock('@/utils/download', () => ({ fetchFile: jest.fn() }));
const fetchMock = jest.mocked(fetchFile);
const source = 'https://cloud.example/api/file_storage/w/v1/blob/v/audio.mp3';
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A response whose body arrives in chunks the test controls. */
function streamed() {
  const pending: ((result: { done: boolean; value?: Uint8Array }) => void)[] = [];
  const reader = {
    read: jest.fn(() => new Promise<{ done: boolean; value?: Uint8Array }>((resolve) => pending.push(resolve))),
    cancel: jest.fn(async () => pending.splice(0).forEach((resolve) => resolve({ done: true }))),
  };
  const response = {
    ok: true,
    body: { getReader: () => reader },
    headers: { get: () => 'audio/mpeg' },
  } as unknown as Response;

  return {
    response,
    reader,
    chunk: (size: number) => pending.shift()?.({ done: false, value: new Uint8Array(size) }),
    end: () => pending.shift()?.({ done: true }),
  };
}

const whole = (bytes = 5) => ({ ok: true, blob: async () => new Blob([new Uint8Array(bytes)]) } as Response);

beforeEach(() => {
  jest.clearAllMocks();
  fetchMock.mockResolvedValue(whole());
});

afterEach(() => jest.useRealTimers());

it('starts nothing until loaded, then shares one download between holders', async () => {
  const player = retainAudioFile(source, 'owner');
  const assistant = retainAudioFile(source, 'owner');

  expect(fetchMock).not.toHaveBeenCalled();
  const [a, b] = await Promise.all([player.load(), assistant.load()]);

  expect(a).toBe(b);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  assistant.release();
  await settle();
  expect(await player.load()).toBe(a);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  player.release();
});

it('keeps bytes downloaded by one consumer for a holder that loads later', async () => {
  const player = retainAudioFile(source, 'owner');
  const download = retainAudioFile(source, 'owner');
  const blob = await download.load();

  download.release();
  await settle();
  expect(await player.load()).toBe(blob);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  player.release();
});

it('scopes bytes to the account and drops them after the last release', async () => {
  const first = retainAudioFile(source, 'owner');

  await first.load();
  const other = retainAudioFile(source, 'another');

  await other.load();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  first.release();
  other.release();
  await settle();
  const again = retainAudioFile(source, 'owner');

  await again.load();
  expect(fetchMock).toHaveBeenCalledTimes(3);
  again.release();
});

it('survives a release and retain within one commit, as effects re-run', async () => {
  const before = retainAudioFile(source, 'owner');
  const blob = await before.load();

  before.release();
  const after = retainAudioFile(source, 'owner');

  await settle();
  expect(await after.load()).toBe(blob);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  after.release();
});

it('lets one waiter stop without cancelling the download another holder needs', async () => {
  const body = streamed();

  fetchMock.mockResolvedValueOnce(body.response);
  const player = retainAudioFile(source, 'owner');
  const assistant = retainAudioFile(source, 'owner');
  const stop = new AbortController();
  const waiting = assistant.load(stop.signal);
  const playing = player.load();

  stop.abort();
  await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
  assistant.release();
  await settle();
  body.chunk(3);
  await settle();
  body.end();
  expect((await playing).size).toBe(3);
  expect(fetchMock.mock.calls[0][1]?.aborted).toBe(false);
  player.release();
});

it('cancels an unfinished download when its last holder releases it', async () => {
  const body = streamed();

  fetchMock.mockResolvedValueOnce(body.response);
  const only = retainAudioFile(source, 'owner');
  const loading = only.load();

  await settle();
  only.release();
  await expect(loading).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetchMock.mock.calls[0][1]?.aborted).toBe(true);
  expect(body.reader.cancel).toHaveBeenCalled();
});

it('does not cache a failed download, and fresh replaces completed bytes', async () => {
  fetchMock.mockResolvedValueOnce({ ok: false, status: 503 } as Response);
  const file = retainAudioFile(source, 'owner');

  await expect(file.load()).rejects.toThrow('Audio unavailable');
  const first = await file.load();
  const fresh = await file.load(undefined, { fresh: true });

  expect(fresh).not.toBe(first);
  expect(fetchMock).toHaveBeenCalledTimes(3);
  file.release();
});

it('fails only a download that stops making progress, never a slow one', async () => {
  jest.useFakeTimers();
  const slow = streamed();

  fetchMock.mockResolvedValueOnce(slow.response);
  const file = retainAudioFile(source, 'owner');
  const loading = file.load();

  // Three times the stall limit in total, with bytes arriving throughout.
  for (let i = 0; i < 6; i++) {
    await jest.advanceTimersByTimeAsync(AUDIO_DOWNLOAD_STALL_MS / 2);
    slow.chunk(2);
  }

  await jest.advanceTimersByTimeAsync(0);
  slow.end();
  expect((await loading).size).toBe(12);
  expect(fetchMock.mock.calls[0][1]?.aborted).toBe(false);

  const stalled = streamed();

  fetchMock.mockResolvedValueOnce(stalled.response);
  const retry = file.load(undefined, { fresh: true });
  const outcome = retry.catch((error: Error) => error);

  await jest.advanceTimersByTimeAsync(AUDIO_DOWNLOAD_STALL_MS - 1);
  expect(fetchMock.mock.calls[1][1]?.aborted).toBe(false);
  await jest.advanceTimersByTimeAsync(1);
  expect(await outcome).toMatchObject({ name: 'AbortError' });
  expect(fetchMock.mock.calls[1][1]?.aborted).toBe(true);
  file.release();
});
