import { WEB_CLIENT_REPORTED_VERSION } from '@/application/compatibility/client-version';
import { getAxios } from '@/application/services/js-services/http/core';
import { getUnreadCount, listNotifications } from '@/application/services/js-services/http/notification-api';

jest.mock('@/application/services/js-services/http/core', () => ({
  executeAPIRequest: jest.fn((request: () => Promise<unknown>) => request()),
  executeAPIVoidRequest: jest.fn(),
  getAxios: jest.fn(),
}));

const get = jest.fn(() => Promise.resolve({}));

beforeEach(() => {
  get.mockClear();
  jest.mocked(getAxios).mockReturnValue({ get } as unknown as ReturnType<typeof getAxios>);
});

// Without these headers the server hides verification reminders from the list and the count.
it.each([
  ['list', () => listNotifications('workspace', { offset: 0, limit: 200 }), '/api/workspace/workspace/notifications?offset=0&limit=200'],
  ['unread count', () => getUnreadCount('workspace'), '/api/workspace/workspace/notifications/unread-count'],
])('asks for the %s as the web app', async (_, request, url) => {
  await request();
  expect(get).toHaveBeenCalledWith(url, {
    headers: { 'client-version': WEB_CLIENT_REPORTED_VERSION, 'x-platform': 'web' },
  });
});
