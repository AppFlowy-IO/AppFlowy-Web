import { getAxios } from '../core';
import { getUnreadCount, listNotifications } from '../notification-api';

jest.mock('../core', () => ({
  getAxios: jest.fn(),
  executeAPIRequest: (send: () => Promise<unknown>) => send(),
}));

it('identifies Web for both the Inbox and its unread count so Cloud includes automation notices', async () => {
  const get = jest.fn();

  jest.mocked(getAxios).mockReturnValue({ get } as unknown as ReturnType<typeof getAxios>);
  await listNotifications('project');
  await listNotifications('project', { unreadOnly: true, offset: 10, limit: 5 });
  await getUnreadCount('project');

  const inbox = '/api/workspace/project/notifications';
  const web = expect.objectContaining({ headers: expect.objectContaining({ 'x-platform': 'web' }) });

  expect(get).toHaveBeenCalledWith(inbox, web);
  expect(get).toHaveBeenCalledWith(inbox + '?unread_only=true&offset=10&limit=5', web);
  expect(get).toHaveBeenCalledWith(inbox + '/unread-count', web);
});
