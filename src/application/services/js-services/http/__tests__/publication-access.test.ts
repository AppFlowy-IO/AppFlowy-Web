import { getAxios } from '../core';
import { getPublicationAccess } from '../publish-api';

jest.mock('../core', () => ({
  getAxios: jest.fn(),
  executeAPIRequest: (request: () => Promise<unknown>) => request(),
}));

describe('publication permissions', () => {
  const post = jest.fn();

  beforeEach(() => {
    post.mockReset();
    jest.mocked(getAxios).mockReturnValue({ post } as never);
  });

  it('loads site controls even for an empty workspace', async () => {
    post.mockResolvedValue({ can_manage_site: true, has_custom_namespace: false, views: {} });
    const result = await getPublicationAccess('workspace', []);

    expect(post).toHaveBeenCalledWith('/api/workspace/workspace/publish-access', { view_ids: [] });
    expect(result?.can_manage_site).toBe(true);
    expect(result?.views).toEqual({});
  });

  it('bounds batches, discards unsolicited permissions and denies missing or malformed entries', async () => {
    const ids = Array.from({ length: 51 }, (_, index) => String(index));

    post
      .mockResolvedValueOnce({
        can_manage_site: true,
        has_custom_namespace: true,
        views: { 0: { can_publish: true, can_manage: 'yes' }, 50: { can_manage: true } },
      })
      .mockResolvedValueOnce({ can_manage_site: false, has_custom_namespace: true, views: {} });
    const result = await getPublicationAccess('workspace', ids);

    expect(post.mock.calls.map(([, body]) => body.view_ids)).toEqual([ids.slice(0, 50), ['50']]);
    expect(result?.can_manage_site).toBe(false);
    expect(result?.has_custom_namespace).toBe(true);
    expect(result?.views['0']).toEqual({ can_publish: true, can_manage: false });
    expect(result?.views['50']).toEqual({ can_publish: false, can_manage: false });
  });

  it.each([404, 405])('supports legacy route absence (%i)', async (httpStatus) => {
    post.mockRejectedValue({ sourceDomain: 'http', httpStatus });
    await expect(getPublicationAccess('workspace', ['id'])).resolves.toBeNull();
  });

  it.each([
    { sourceDomain: 'http', httpStatus: 403 },
    { sourceDomain: 'cloud', httpStatus: 404 },
  ])('propagates denials and application errors', async (error) => {
    post.mockRejectedValue(error);
    await expect(getPublicationAccess('workspace', ['id'])).rejects.toEqual(error);
  });
});
