import { act, renderHook, waitFor } from '@testing-library/react';

import { acquireDisplaySizeImage } from '@/utils/display-size-image-cache';

import { GalleryPhoto, LOADING_PHOTO, useDisplayPhotos } from '../useDisplayPhotos';

let mockAccount: string | undefined;

jest.mock('@/components/main/app.hooks', () => ({ useAuthenticatedUserIdOptional: () => mockAccount }));
jest.mock('@/utils/display-size-image-cache', () => ({ acquireDisplaySizeImage: jest.fn() }));
jest.mock('@/utils/file-storage-url', () => ({
  isAppFlowyAuthenticatedFileUrl: (url: string) => url.includes('/api/file_storage/'),
}));

const acquire = acquireDisplaySizeImage as jest.MockedFunction<typeof acquireDisplaySizeImage>;
const release = jest.fn();
const upload = (id: string) => {
  const src = `https://app.test/api/file_storage/ws/v1/blob/view/${id}`;

  return { src, thumb: `${src}?w=240`, responsive: `${src}?w=480 480` };
};

const external = { src: 'https://images.test/a.png', thumb: 'https://images.test/a.png?w=240', responsive: 'x 480' };
const shown = (url: string) => ({ src: url, thumb: url });
const loading = shown(LOADING_PHOTO);
const renderPhotos = (photos: GalleryPhoto[]) =>
  renderHook((list: GalleryPhoto[]) => useDisplayPhotos(list), { initialProps: photos });

describe('useDisplayPhotos', () => {
  let slow: Record<string, (url: string | null) => void>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockAccount = 'owner';
    slow = {};
    acquire.mockImplementation((src) => {
      const id = src.slice(-1);

      return {
        url: id === 's' ? new Promise((resolve) => (slow[id] = resolve)) : Promise.resolve(`blob:${mockAccount}:${id}`),
        release: () => release(id),
      };
    });
  });

  it('leaves external photos untouched and available at once', () => {
    const photos = [external];
    const { result } = renderPhotos(photos);

    expect(result.current).toEqual(photos);
    expect(acquire).not.toHaveBeenCalled();
  });

  it('shows each upload once its own file is loaded', async () => {
    const { result } = renderPhotos([upload('1'), external, upload('s'), upload('1')]);

    // The refused address appears nowhere, not even as a thumbnail.
    expect(result.current).toEqual([loading, external, loading, loading]);
    await waitFor(() => expect(result.current[0]).toEqual(shown('blob:owner:1')));
    expect(result.current).toEqual([shown('blob:owner:1'), external, loading, shown('blob:owner:1')]);

    await act(async () => slow.s('blob:owner:s'));
    expect(result.current[2]).toEqual(shown('blob:owner:s'));
    expect(acquire).toHaveBeenCalledTimes(2);
  });

  it('keeps loaded photos on screen while the list changes', async () => {
    const { result, rerender } = renderPhotos([upload('1'), upload('2')]);

    await waitFor(() => expect(result.current[1].src).toBe('blob:owner:2'));
    rerender([upload('2'), upload('s'), upload('1')]);
    expect(result.current).toEqual([shown('blob:owner:2'), loading, shown('blob:owner:1')]);
    expect(acquire).toHaveBeenCalledTimes(3);
    expect(release).not.toHaveBeenCalled();
  });

  it('releases removed uploads once and ignores a late result from the old list', async () => {
    const { result, rerender, unmount } = renderPhotos([upload('1'), upload('s'), upload('2'), upload('1')]);

    await waitFor(() => expect(result.current[2].src).toBe('blob:owner:2'));
    const resolveOld = slow.s;

    rerender([upload('2'), external]);
    expect(release.mock.calls).toEqual([['1'], ['s']]);
    rerender([upload('s'), upload('2')]);
    await act(async () => resolveOld('blob:stale'));
    expect(result.current).toEqual([loading, shown('blob:owner:2')]);
    await act(async () => slow.s('blob:fresh'));
    expect(result.current).toEqual([shown('blob:fresh'), shown('blob:owner:2')]);
    unmount();
    expect(release).toHaveBeenCalledTimes(4);
  });

  it('loads a photo again when it returns to the list', async () => {
    const { result, rerender } = renderPhotos([upload('1')]);

    await waitFor(() => expect(result.current[0].src).toBe('blob:owner:1'));
    rerender([]);
    expect(release).toHaveBeenCalledWith('1');
    // Its URL may have been revoked in the meantime.
    rerender([upload('1')]);
    expect(result.current).toEqual([loading]);
    await waitFor(() => expect(result.current[0].src).toBe('blob:owner:1'));
    expect(acquire).toHaveBeenCalledTimes(2);
  });

  it('drops the previous account’s photos as soon as the account changes', async () => {
    const photos = [upload('1')];
    const { result, rerender, unmount } = renderPhotos(photos);

    await waitFor(() => expect(result.current[0].src).toBe('blob:owner:1'));
    mockAccount = 'other';
    rerender(photos);
    expect(result.current).toEqual([loading]);
    expect(release).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(result.current[0].src).toBe('blob:other:1'));
    unmount();
    expect(release).toHaveBeenCalledTimes(2);
  });

  it('leaves every photo to the browser without a session', () => {
    mockAccount = undefined;
    const photos = [upload('1'), external];
    const { result } = renderPhotos(photos);

    expect(result.current).toEqual(photos);
    expect(acquire).not.toHaveBeenCalled();
  });

  it('gives the browser the original address of a photo that cannot be fetched', async () => {
    acquire.mockReturnValue({ url: Promise.resolve(null), release: () => release('1') });
    const { result } = renderPhotos([upload('1'), external]);

    await waitFor(() => expect(result.current).toEqual([shown(upload('1').src), external]));
  });
});
