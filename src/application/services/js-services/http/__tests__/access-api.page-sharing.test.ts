import { AccessLevel } from '@/application/types';

import { getPageSharingSettings, getShareDetail, revokeGroupAccess, updatePageSharingSettings } from '../access-api';

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockDelete = jest.fn();

jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ generation: 1, userId: 'user-1' }),
  isTokenSessionCurrent: () => true,
  getTokenParsed: () => ({ user: { id: 'user-1' } }),
}));

jest.mock('../core', () => ({
  getAxios: () => ({ get: mockGet, post: mockPost, delete: mockDelete }),
  executeAPIRequest: async (request: () => Promise<{ data: unknown }>) => (await request()).data,
  executeAPIVoidRequest: async (request: () => Promise<unknown>) => {
    await request();
  },
}));

const POLICY = '/api/workspace/ws/views/page/sharing-policy';

describe('page sharing requests', () => {
  beforeEach(() => {
    [mockGet, mockPost, mockDelete].forEach((request) => request.mockReset().mockResolvedValue({ data: {} }));
  });

  it('reads the settings of a page and asks for a preview only before a restore', async () => {
    mockGet.mockResolvedValueOnce({ data: { mode: 'inherit', version: 'v1' } });

    await expect(getPageSharingSettings('ws', 'page')).resolves.toEqual({ mode: 'inherit', version: 'v1' });
    await getPageSharingSettings('ws', 'page', true);
    expect(mockGet.mock.calls).toEqual([
      [POLICY, { params: { preview: false } }],
      [POLICY, { params: { preview: true } }],
    ]);
  });

  it.each([
    ['inherit', undefined],
    ['restricted', undefined],
    ['change', { target: { email: 'ben@example.com' }, access_level: null }],
    ['change', { target: { group_id: 'support' }, access_level: AccessLevel.ReadOnly }],
  ] as const)('sends "%s" with the version that was reviewed (%#)', async (mode, change) => {
    await updatePageSharingSettings('ws', 'page', mode, 'reviewed', change);
    expect(mockPost.mock.calls).toEqual([[POLICY, { mode, version: 'reviewed', change }]]);
  });

  it('reads the people of every page again after the sharing of a page changed or a change was refused', async () => {
    await getShareDetail('ws', 'subpage', []);
    await getShareDetail('ws', 'subpage', []);
    expect(mockGet).toHaveBeenCalledTimes(1);

    await updatePageSharingSettings('ws', 'page', 'restricted', 'v1');
    await getShareDetail('ws', 'subpage', []);
    expect(mockGet).toHaveBeenCalledTimes(2);

    const refusal = { code: 1008, message: 'Sharing changed.' };

    mockPost.mockRejectedValueOnce(refusal);
    await expect(updatePageSharingSettings('ws', 'page', 'restricted', 'v1')).rejects.toBe(refusal);
    await getShareDetail('ws', 'subpage', []);
    expect(mockGet).toHaveBeenCalledTimes(3);
  });

  it('names the space only when it removes a group that the space brought to the page', async () => {
    await revokeGroupAccess('ws', 'page', 'support');
    await revokeGroupAccess('ws', 'page', 'support', 'space&1');
    expect(mockDelete.mock.calls).toEqual([
      ['/api/workspace/ws/views/page/group/support'],
      ['/api/workspace/ws/views/page/group/support?inherited_space_id=space%261'],
    ]);
  });
});
