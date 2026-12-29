import { readFileSync } from 'fs';
import path from 'path';

import axios, { InternalAxiosRequestConfig } from 'axios';

import { ViewLayout } from '@/application/types';

import { getAxios } from '../core';
import { addAppPage } from '../page-api';

jest.mock('../core', () => ({
  getAxios: jest.fn(),
  executeAPIRequest: async (action: () => Promise<{ data: { data: unknown } }>) => (await action()).data.data,
}));

const fixtures: { name: string; data: string }[] = JSON.parse(
  readFileSync(path.resolve('playwright/fixtures/video/cross-platform-blocks.json'), 'utf8')
);

it.each(fixtures)('page creation sends Flutter-readable video data through Axios: $name', async ({ data }) => {
  const requests: InternalAxiosRequestConfig[] = [];
  const client = axios.create({
    adapter: async (config) => {
      requests.push(config);
      return { data: { code: 0, data: { view_id: 'child' } }, status: 200, statusText: 'OK', headers: {}, config };
    },
  });
  jest.mocked(getAxios).mockReturnValue(client);
  const page = { type: 'page', children: [{ type: 'video', data: JSON.parse(data), children: [] }] };
  await expect(addAppPage('workspace', 'parent', { layout: ViewLayout.Document, page_data: page })).resolves.toEqual({
    view_id: 'child',
  });
  expect(requests).toHaveLength(1);
  expect(requests[0].headers.get('Content-Type')).toBe('application/json');
  expect(requests[0].data).toContain(`"data":${data}`);
  expect(JSON.parse(requests[0].data).page_data).toEqual(page);
});
