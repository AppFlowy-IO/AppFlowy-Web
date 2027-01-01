import { expect } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { getPageRestoreReason } from '@/application/services/js-services/http/collab-api';
import { LoadView, Types, View, ViewLayout, YDoc, YDocWithMeta } from '@/application/types';
import { AppNavigationContext } from '@/components/app/contexts/AppNavigationContext';

import AppPage from '../AppPage';

const mockLoadView = jest.fn<ReturnType<LoadView>, Parameters<LoadView>>();
let mockServerStatus: 'loading' | 'available' = 'available';
let mockAIEnabled = true;
let mockProfile: { uuid: string } | undefined;
const mockOutline: View[] = ['broken', 'healthy'].map((id) => ({
  view_id: id,
  name: id,
  layout: ViewLayout.Document,
  icon: null,
  extra: { is_space: false },
  children: [],
  is_private: false,
  is_published: false,
}));

jest.mock('@/components/app/app.hooks', () => ({
  ...jest.requireActual('@/components/app/app.hooks'),
  useCurrentWorkspaceId: () => '11111111-1111-4111-8111-111111111111',
  useAppOutline: () => mockOutline,
  useAIEnabled: () => mockAIEnabled,
  useAppOperations: () => ({ loadView: mockLoadView }),
  useLoadViews: () => undefined,
  useEventEmitter: () => undefined,
  useGetMentionUser: () => undefined,
  useLoadDatabaseRelations: () => undefined,
  useScheduleDeferredCleanup: () => undefined,
}));
jest.mock('@/components/app/hooks/useViewOperations', () => ({
  getViewReadOnlyStatus: () => false,
  getViewCanCommentStatus: () => true,
  getViewCanWriteStatus: () => true,
}));
jest.mock('@/components/main/app.hooks', () => ({
  useAuthenticatedUserIdOptional: () => 'test-user',
  useCurrentUser: () => mockProfile,
}));
jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => null }));
jest.mock('@/application/services/js-services/http/collab-api', () => ({ getPageRestoreReason: jest.fn() }));
jest.mock('@/components/app/DatabaseView', () => () => null);
jest.mock('@/components/app/RevertedDialog', () => ({
  RevertedDialog: ({ onDismiss }: { onDismiss: () => void }) => <button onClick={onDismiss}>Got it</button>,
}));
jest.mock('@/components/ai-chat', () => ({ AIChat: () => null }));
jest.mock('@/components/_shared/help/Help', () => () => <button>Get support</button>);
jest.mock('@/components/app/hooks/useServerInfo', () => ({
  useServerInfoState: () => ({ status: mockServerStatus }),
}));
jest.mock('@/components/document', () => ({
  Document: ({ doc }: { doc: YDoc }) => <div>Editing {doc.view_id}</div>,
}));
jest.mock('@/components/error/RecordNotFound', () => ({ onRetry }: { onRetry: () => void }) => (
  <button onClick={onRetry}>Try again</button>
));

function page(viewId: string) {
  return (
    <AppNavigationContext.Provider value={{ viewId }}>
      <AppPage />
    </AppNavigationContext.Provider>
  );
}

const healthyDoc = { guid: 'healthy', view_id: 'healthy' } as YDoc;
const error = { code: 1017, message: 'Internal server error' };

function pendingLoad() {
  let resolve!: (doc: YDoc) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<YDoc>((onSuccess, onFailure) => {
    resolve = onSuccess;
    reject = onFailure;
  });

  return { promise, resolve, reject };
}

beforeEach(() => {
  mockLoadView.mockReset();
  jest.mocked(getPageRestoreReason).mockReset();
  localStorage.clear();
  mockProfile = undefined;
  mockServerStatus = 'available';
  mockAIEnabled = true;
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('reserves the corner across server discovery, document loading and lazy editor startup', async () => {
  const pending = pendingLoad();

  mockServerStatus = 'loading';
  mockAIEnabled = false;
  mockLoadView.mockReturnValueOnce(pending.promise);
  const { rerender } = render(page('healthy'));

  expect(screen.queryByText('Get support')).toBeNull();
  mockServerStatus = 'available';
  mockAIEnabled = true;
  rerender(page('healthy'));
  expect(screen.queryByText('Get support')).toBeNull();
  await act(async () => pending.resolve(healthyDoc));
  expect(screen.getByText('Editing healthy')).toBeTruthy();
  expect(screen.queryByText('Get support')).toBeNull();
});

it('keeps the standalone help button when the server confirms AI is disabled', async () => {
  mockAIEnabled = false;
  mockLoadView.mockResolvedValue(healthyDoc);
  render(page('healthy'));
  await screen.findByText('Editing healthy');
  expect(screen.getByText('Get support')).toBeTruthy();
});

it('keeps a repair dismissed when the authenticated user profile finishes loading', async () => {
  const doc = {
    guid: '22222222-2222-4222-8222-222222222222',
    view_id: 'healthy',
    version: '33333333-3333-4333-8333-333333333333',
    _collabType: Types.Document,
  } as YDocWithMeta;

  mockLoadView.mockResolvedValue(doc);
  jest.mocked(getPageRestoreReason).mockResolvedValue('repair');
  const { rerender } = render(page('healthy'));

  fireEvent.click(await screen.findByText('Got it'));
  mockProfile = { uuid: 'test-user' };
  await act(async () => { rerender(page('healthy')); });
  expect(screen.queryByText('Got it')).toBeNull();
  expect(getPageRestoreReason).toHaveBeenCalledTimes(1);
});

it('keeps the editor mounted when browser storage rejects the last-view write', async () => {
  mockProfile = { uuid: 'test-user' };
  mockLoadView.mockResolvedValue(healthyDoc);
  jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('Storage unavailable');
  });
  render(page('healthy'));
  await screen.findByText('Editing healthy');
});

it.each(['new', 'cached'])('keeps the %s document visible when the previous load fails late', async (destination) => {
  const pending = pendingLoad();

  mockLoadView.mockImplementation((id) => (id === 'broken' ? pending.promise : Promise.resolve(healthyDoc)));

  const cached = destination === 'cached';
  const { rerender } = render(page(cached ? 'healthy' : 'broken'));

  if (cached) {
    await screen.findByText('Editing healthy');
    rerender(page('broken'));
  }

  const brokenLoad = mockLoadView.mock.calls.find(([id]) => id === 'broken');

  expect(brokenLoad).toBeDefined();
  rerender(page('healthy'));
  await screen.findByText('Editing healthy');

  // The transport may still settle after navigation, even if cancellation was requested.
  await act(async () => pending.reject(error));
  expect(screen.queryByText('Try again')).toBeNull();
  expect(screen.getByText('Editing healthy')).toBeTruthy();
  expect(brokenLoad?.[3]?.signal?.aborted).toBe(true);
  expect(mockLoadView).toHaveBeenCalledTimes(2);
});

it('ignores an earlier success without clearing the new load on a return visit', async () => {
  const first = pendingLoad();
  const second = pendingLoad();
  const doc = { guid: 'broken', view_id: 'broken' } as YDoc;

  mockLoadView.mockReturnValueOnce(first.promise).mockResolvedValueOnce(healthyDoc).mockReturnValueOnce(second.promise);
  const { rerender } = render(page('broken'));

  rerender(page('healthy'));
  await screen.findByText('Editing healthy');
  rerender(page('broken'));

  await act(async () => first.resolve(doc));
  expect(screen.queryByText('Editing broken')).toBeNull();
  await act(async () => second.resolve(doc));
  expect(screen.getByText('Editing broken')).toBeTruthy();
});

it('still shows the active document error and lets the user retry', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  mockLoadView.mockRejectedValueOnce(error).mockResolvedValueOnce(healthyDoc);
  render(page('healthy'));

  const retry = await screen.findByText('Try again');

  expect(screen.getByText('Get support')).toBeTruthy();
  fireEvent.click(retry);
  await screen.findByText('Editing healthy');
  expect(screen.queryByText('Get support')).toBeNull();
  expect(mockLoadView).toHaveBeenCalledTimes(2);
});
