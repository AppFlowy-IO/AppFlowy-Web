import { act, fireEvent, renderHook, screen } from '@testing-library/react';
import { type ReactNode } from 'react';

import { PageService } from '@/application/services/domains';
import { getView } from '@/application/services/js-services/http/view-api';
import { DatabaseCopyConfirmation, Role, View, ViewLayout } from '@/application/types';
import { AuthInternalContext, AuthInternalContextType } from '@/components/app/contexts/AuthInternalContext';
import { FORM_DEEP_DUPLICATE_UNAVAILABLE_MESSAGE } from '@/components/app/view-actions/formDuplicateSafety';

import { DatabaseCopyCancelled } from '@/components/feature-prompts/anchored-view-policy';
import { FeaturePromptProvider } from '@/components/feature-prompts/FeaturePromptProvider';

import { usePageOperations } from '../usePageOperations';

jest.mock('@/application/services/js-services/http/view-api', () => ({ getView: jest.fn() }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

jest.mock('@/application/services/domains', () => ({
  BillingService: {},
  FileService: {},
  PageService: {
    duplicate: jest.fn(),
  },
  PublishService: {},
  ViewService: {
    refresh: jest.fn(),
    invalidateDatabaseCatalog: jest.fn(),
    refreshWorkspaceDatabaseCatalog: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('@/application/services/js-services/cache', () => ({
  deleteView: jest.fn(),
}));

jest.mock('@/application/services/js-services/cached-api', () => ({
  clearPublishViewInfoCache: jest.fn(),
}));

jest.mock('@/application/services/js-services/http/publish-api', () => ({
  publishCollabs: jest.fn(),
}));

jest.mock('@/application/services/js-services/publish-database-data', () => ({
  gatherDatabasePublishData: jest.fn(),
}));

function createView(viewId: string, layout: ViewLayout): View {
  return {
    view_id: viewId,
    name: viewId,
    icon: null,
    layout,
    extra: null,
    children: [],
    is_published: false,
    is_private: false,
  };
}

function Wrapper({ children }: { children: ReactNode }) {
  const authContext: AuthInternalContextType = {
    currentWorkspaceId: 'workspace-id',
    isAuthenticated: true,
    onChangeWorkspace: jest.fn(),
    userWorkspaceInfo: {
      userId: 'user-id',
      selectedWorkspace: {
        id: 'workspace-id',
        databaseStorageId: 'database-storage-id',
        role: Role.Owner,
      },
    } as AuthInternalContextType['userWorkspaceInfo'],
  };

  return <AuthInternalContext.Provider value={authContext}>{children}</AuthInternalContext.Provider>;
}

describe('usePageOperations Form duplication guard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not call generic deep duplication for a Form page', async () => {
    const form = createView('form-id', ViewLayout.Form);
    const syncAllToServer = jest.fn().mockResolvedValue(undefined);
    const { result } = renderHook(
      () =>
        usePageOperations({
          outlineRef: { current: [form] },
          syncAllToServer,
        }),
      { wrapper: Wrapper }
    );

    await expect(
      act(async () => {
        await result.current.duplicatePage(form.view_id, { includeChildren: true });
      })
    ).rejects.toThrow(FORM_DEEP_DUPLICATE_UNAVAILABLE_MESSAGE);

    expect(syncAllToServer).not.toHaveBeenCalled();
    expect(PageService.duplicate).not.toHaveBeenCalled();
  });
});


it('checks nested databases before a page copy and shares consent across all copies in one gesture', async () => {
  const source = { ...createView('doc', ViewLayout.Document), children: [createView('grid', ViewLayout.Grid)] };
  const syncAllToServer = jest.fn().mockResolvedValue(undefined);

  jest.mocked(getView).mockResolvedValue(source);
  const { result } = renderHook(() => usePageOperations({ outlineRef: { current: [] }, syncAllToServer }), {
    wrapper: ({ children }) => <Wrapper><FeaturePromptProvider userId='copy-user'>{children}</FeaturePromptProvider></Wrapper>,
  });
  const cancel = result.current.duplicatePage(source.view_id);

  fireEvent.click(await screen.findByText('button.cancel'));
  await expect(cancel).rejects.toBeInstanceOf(DatabaseCopyCancelled);
  expect(syncAllToServer).not.toHaveBeenCalled();
  expect(PageService.duplicate).not.toHaveBeenCalled();

  const databaseCopyConfirmation: DatabaseCopyConfirmation = {};
  const copy = result.current.duplicatePage(source.view_id, { databaseCopyConfirmation });

  fireEvent.click(await screen.findByText('web.continue'));
  await copy;
  await result.current.duplicatePage(source.view_id, { databaseCopyConfirmation });
  expect(PageService.duplicate).toHaveBeenCalledTimes(2);
  // The confirmation is local UI state and must never enter a request payload.
  expect(PageService.duplicate).toHaveBeenLastCalledWith('workspace-id', source.view_id, {});
  expect(screen.queryByRole('dialog')).toBeNull();
});
