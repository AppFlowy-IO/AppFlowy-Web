import { executeAPIRequest, getAxios } from '../core';
import { getUnsplashPhotos, trackUnsplashDownload } from '../unsplash-api';

jest.mock('../core', () => ({
  getAxios: jest.fn(),
  executeAPIRequest: jest.fn((request: () => Promise<unknown>) => request()),
  executeAPIVoidRequest: jest.fn((request: () => Promise<void>) => request()),
}));

describe('Unsplash Cloud requests', () => {
  const post = jest.fn();

  beforeEach(() => {
    post.mockReset();
    jest.mocked(getAxios).mockReturnValue({ post } as unknown as ReturnType<typeof getAxios>);
  });

  it.each(['', ' ocean '])('uses a cancellable, uncached request for "%s"', async (query) => {
    const signal = new AbortController().signal;

    post.mockResolvedValue([]);
    await expect(getUnsplashPhotos(query, signal)).resolves.toEqual([]);
    expect(post).toHaveBeenCalledWith(
      '/api/integrations/unsplash/photos',
      { query: query.trim() },
      expect.objectContaining({ signal, skipTransportRetry: true, skipResponseCache: true })
    );
    expect(executeAPIRequest).toHaveBeenCalledWith(expect.any(Function), { suppressResponseDataLogging: true });
    expect(post.mock.calls[0][2].skipAuthRefresh).not.toBe(true);
  });

  it('sends only the selection ID once, independent of the search signal', async () => {
    const id = '00000000-0000-4000-8000-000000000001';

    post.mockResolvedValue(undefined);
    await trackUnsplashDownload(id);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith(
      '/api/integrations/unsplash/download',
      { download_id: id },
      expect.objectContaining({ skipTransportRetry: true, skipAuthRefresh: true })
    );
    expect(post.mock.calls[0][2]).not.toHaveProperty('signal');
  });
});
