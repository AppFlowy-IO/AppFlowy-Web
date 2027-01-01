import { getColorGroupAccess, getColorSettings, getRowColors, stringifyStored } from '../conditional-color-api';
import { executeAPIRequest, getAxios } from '../core';

jest.mock('../core', () => ({
  executeAPIRequest: jest.fn(async (request: () => Promise<{ data: { data: unknown } }>) => (await request()).data.data),
  getAxios: jest.fn(),
}));

const get = jest.fn();
const post = jest.fn();
const { signal } = new AbortController();

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getAxios).mockReturnValue({ get, post } as never);
});

afterEach(() => {
  // What people store in their databases does not belong into a log.
  jest.mocked(executeAPIRequest).mock.calls.forEach(([, options]) => {
    expect(options).toEqual({ suppressResponseDataLogging: true });
  });
});

describe('requests of conditional color', () => {
  it('ask for colors without an account', async () => {
    const answer = { row_colors: [], valid_until: null };

    post.mockResolvedValue({ data: { code: 0, data: answer } });
    await expect(getRowColors('{"now":1}', signal)).resolves.toEqual(answer);
    expect(post).toHaveBeenCalledWith('/api/workspace/v1/row-colors', '{"now":1}', {
      headers: { 'Content-Type': 'application/json' },
      skipSessionAuth: true,
      signal,
    });
  });

  it('ask for the settings with the account', async () => {
    const answer = { rules: [], fields: [], can_add: true, writes: [] };
    const request = { view: { layout: 0, later: BigInt('612839201736192001') }, fields: [] };

    post.mockResolvedValue({ data: { code: 0, data: answer } });
    await expect(getColorSettings(request, signal)).resolves.toEqual(answer);
    expect(post).toHaveBeenCalledWith(
      '/api/workspace/v1/row-colors/settings',
      '{"view":{"layout":0,"later":"612839201736192001"},"fields":[]}',
      { headers: { 'Content-Type': 'application/json' }, signal }
    );
  });

  it('checks effective access with auth and sends the workspace for a group change', async () => {
    get.mockResolvedValueOnce({ data: { data: false } });
    await expect(getColorGroupAccess('ws', signal)).resolves.toBe(false);
    expect(get).toHaveBeenCalledWith('/api/workspace/ws/pro-feature-access', { signal, timeout: 8000 });
    get.mockResolvedValueOnce({ data: {} });
    await expect(getColorGroupAccess('ws', signal)).rejects.toThrow('Missing workspace');
    post.mockResolvedValueOnce({ data: { data: { writes: [] } } });
    await getColorSettings(
      { view: {}, fields: [], edit: { type: 'add_condition', id: 'a', field_id: 'done', as_group: true } },
      signal,
      'ws'
    );
    expect(post).toHaveBeenCalledWith(
      '/api/workspace/v1/row-colors/settings',
      expect.any(String),
      expect.objectContaining({ params: { workspace_id: 'ws' } })
    );
  });

  it('write whole numbers of documents as text, which keeps all of their digits', () => {
    expect(stringifyStored({ created_by: BigInt('612839201736192001'), ty: 3 })).toBe(
      '{"created_by":"612839201736192001","ty":3}'
    );
  });
});
