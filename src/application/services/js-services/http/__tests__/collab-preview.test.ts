import * as Y from 'yjs';

import { Types } from '@/application/types';

import { previewCollabVersion } from '../collab-api';
import { getAxios } from '../core';

jest.mock('../core', () => ({
  ...jest.requireActual('../core'),
  getAxios: jest.fn(),
}));

const preview = () => previewCollabVersion('workspace', 'page', 'version', Types.Document);
const get = jest.fn();
// Axios returns an ArrayBuffer from the browser realm. Jest's TextEncoder comes from Node.
const bytes = (text: string) => Uint8Array.from(new TextEncoder().encode(text)).buffer;

beforeEach(() => {
  jest.mocked(getAxios).mockReturnValue({ get } as never);
});

test('a missing preview under HTTP 200 rejects with its application error before Yjs decoding', async () => {
  get.mockResolvedValueOnce({
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    data: bytes(JSON.stringify({ code: -2, message: 'missing collab' })),
  });

  await expect(preview()).rejects.toMatchObject({ code: -2, httpStatus: 200 });
});

test('preserves request context on HTTP errors returned as bytes', async () => {
  get.mockRejectedValueOnce({
    isAxiosError: true,
    response: {
      status: 503,
      headers: { 'content-type': 'application/json', 'retry-after': '7', 'x-request-id': 'preview-1' },
      data: bytes(JSON.stringify({ code: 123, message: 'try later' })),
    },
  });

  await expect(preview()).rejects.toMatchObject({ code: 123, httpStatus: 503, retryAfterSecs: 7, requestId: 'preview-1' });
});

test.each(['{', ' '.repeat(65537)])('rejects invalid or oversized JSON before decoding a preview', async (body) => {
  get.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/json' }, data: bytes(body) });
  await expect(preview()).rejects.toMatchObject({ code: -1, httpStatus: 200 });
});

test('a binary preview still opens as a Yjs document', async () => {
  const source = new Y.Doc();
  const target = new Y.Doc();

  try {
    source.getMap('page').set('title', 'saved');
    get.mockResolvedValueOnce({
      status: 200,
      headers: { 'content-type': 'application/octet-stream' },
      data: Y.encodeStateAsUpdate(source).buffer,
    });
    Y.applyUpdate(target, await preview());
    expect(target.getMap('page').get('title')).toBe('saved');
  } finally {
    source.destroy();
    target.destroy();
  }
});
