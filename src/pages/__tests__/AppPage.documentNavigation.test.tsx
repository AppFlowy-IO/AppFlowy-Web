import { expect } from '@jest/globals';
import { act, fireEvent, render, screen } from '@testing-library/react';

import { LoadView, View, ViewLayout, YDoc } from '@/application/types';
import { AppNavigationContext } from '@/components/app/contexts/AppNavigationContext';

import AppPage from '../AppPage';

const mockLoadView = jest.fn<ReturnType<LoadView>, Parameters<LoadView>>();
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
  useCurrentWorkspaceId: () => 'workspace-id',
  useAppOutline: () => mockOutline,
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
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUser: () => undefined }));
jest.mock('@/application/services/js-services/http', () => ({ getAxiosInstance: () => null }));
jest.mock('@/components/app/DatabaseView', () => () => null);
jest.mock('@/components/app/RevertedDialog', () => ({ RevertedDialog: () => null }));
jest.mock('@/components/ai-chat', () => ({ AIChat: () => null }));
jest.mock('@/components/_shared/help/Help', () => () => null);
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
});

afterEach(() => {
  jest.restoreAllMocks();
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

  fireEvent.click(await screen.findByText('Try again'));
  await screen.findByText('Editing healthy');
  expect(mockLoadView).toHaveBeenCalledTimes(2);
});
