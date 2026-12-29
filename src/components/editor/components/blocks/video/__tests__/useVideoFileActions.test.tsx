import { act, renderHook, waitFor } from '@testing-library/react';

import { notify } from '@/components/_shared/notify';
import { downloadBlob, fetchFile, openFileUrl } from '@/utils/download';

import { useVideoFileActions } from '../useVideoFileActions';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));
jest.mock('@/utils/download', () => ({ fetchFile: jest.fn(), downloadBlob: jest.fn(), openFileUrl: jest.fn() }));

const source = 'https://cloud.example/video.mp4';
const blob = new Blob(['video'], { type: 'video/mp4' });
const response = { ok: true, blob: async () => blob } as Response;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(fetchFile).mockResolvedValue(response);
  jest.mocked(openFileUrl).mockResolvedValue(undefined);
});

it('keeps a requested download through ordinary rerenders and uses the requested name', async () => {
  let finish!: (value: Response) => void;

  jest.mocked(fetchFile).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const { result, rerender } = renderHook(({ name }) => useVideoFileActions(source, name, 'owner'), {
    initialProps: { name: 'Original.mp4' },
  });

  act(() => result.current('download'));
  const signal = jest.mocked(fetchFile).mock.calls[0][1];

  rerender({ name: 'Renamed.mp4' });
  expect(signal?.aborted).toBe(false);
  await act(async () => finish(response));
  expect(downloadBlob).toHaveBeenCalledWith(blob, 'Original.mp4');
});

it.each(['source', 'account', 'unmount'])(
  'cancels downloads on %s changes even if fetching resolves late',
  async (change) => {
    let finish!: (value: Response) => void;

    jest.mocked(fetchFile).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const { result, rerender, unmount } = renderHook(
      ({ source, owner }) => useVideoFileActions(source, 'Video.mp4', owner),
      { initialProps: { source, owner: 'owner' } }
    );

    act(() => result.current('download'));
    const signal = jest.mocked(fetchFile).mock.calls[0][1];

    if (change === 'unmount') unmount();
    else
      rerender({
        source: change === 'source' ? 'https://cloud.example/replacement.mp4' : source,
        owner: change === 'account' ? 'new-owner' : 'owner',
      });
    expect(signal?.aborted).toBe(true);
    await act(async () => finish(response));
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(notify.error).not.toHaveBeenCalled();
  }
);

it('also scopes pending Open in browser transfers to the block account', () => {
  jest.mocked(openFileUrl).mockImplementationOnce(() => new Promise(() => undefined));
  const { result, rerender } = renderHook(({ owner }) => useVideoFileActions(source, 'Video.mp4', owner), {
    initialProps: { owner: 'owner' },
  });

  act(() => result.current('open'));
  const signal = jest.mocked(openFileUrl).mock.calls[0][3];

  expect(signal?.aborted).toBe(false);
  rerender({ owner: 'new-owner' });
  expect(signal?.aborted).toBe(true);
});

it('reports an actual download failure and allows a subsequent explicit retry', async () => {
  jest.mocked(fetchFile).mockRejectedValueOnce(new Error('Network unavailable'));
  const { result } = renderHook(() => useVideoFileActions(source, 'Video.mp4', 'owner'));

  act(() => result.current('download'));
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('web.videoBlock.actionFailed'));
  act(() => result.current('download'));
  await waitFor(() => expect(downloadBlob).toHaveBeenCalledWith(blob, 'Video.mp4'));
});
