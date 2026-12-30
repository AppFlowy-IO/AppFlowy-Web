import EventEmitter from 'events';

import { renderHook } from '@testing-library/react';

import { invalidateActiveVerificationProperties } from '@/application/page-verification/database';
import { invalidateActiveVerifications } from '@/application/page-verification/store';
import { notification } from '@/proto/messages';

import { useWorkspaceNotifications } from '../sync/useWorkspaceNotifications';

jest.mock('@/application/db', () => ({ deleteCollabDB: jest.fn() }));
jest.mock('@/application/sync-outbox', () => ({ deleteOutboxByObjectId: jest.fn() }));
jest.mock('@/application/page-verification/database', () => ({ invalidateActiveVerificationProperties: jest.fn() }));
jest.mock('@/application/page-verification/store', () => ({ invalidateActiveVerifications: jest.fn() }));

const receive = (message: notification.IWorkspaceNotification) =>
  renderHook(() => useWorkspaceNotifications(message, null, new EventEmitter())).unmount();

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.runOnlyPendingTimers();
  jest.useRealTimers();
  jest.clearAllMocks();
});

it('asks at once after a verification of somebody else, and once more for a burst of them', () => {
  receive({ pageVerificationChanged: {} });
  expect(jest.mocked(invalidateActiveVerifications).mock.calls).toEqual([[false]]);
  for (let i = 0; i < 20; i++) receive({ pageVerificationChanged: {} });
  jest.advanceTimersByTime(500);
  expect(invalidateActiveVerifications).toHaveBeenCalledTimes(2);
  expect(invalidateActiveVerificationProperties).toHaveBeenCalledTimes(2);
});

it('hides every status at once when a permission changed', () => {
  receive({ permissionChanged: { objectId: 'page', reason: 0 } });
  expect(jest.mocked(invalidateActiveVerifications).mock.calls).toEqual([[true]]);
  expect(invalidateActiveVerificationProperties).toHaveBeenCalledTimes(1);
});
