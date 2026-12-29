import { v4 as uuidv4 } from 'uuid';

import { AtomicCreationPendingError } from '@/application/atomic-creation';
import { createDefaultPage } from '../page-default-creation';
import { ERROR_CODE } from '@/application/constants';
import {
  AccessLevel,
  isLegacyCompatibleSpaceVisibility,
  legacySpacePermission,
  SpaceInvitePolicy,
  SpacePermission,
  SpacePermissionSettings,
  SpaceSidebarEditPolicy,
  SpaceVisibility,
  ViewLayout,
} from '@/application/types';
import { executeAPIRequest, executeAPIVoidRequest, getAxios } from '@/application/services/js-services/http/core';
import { updateServerInfo } from '@/utils/server-info';
import { getConfigValue } from '@/utils/runtime-config';

import {
  addAppPage,
  createDatabaseView,
  createSpace,
  createSpaceWithInitialPage,
  getDatabaseContainerUpgradeStatus,
  upgradeDatabaseContainer,
} from '../page-api';

jest.mock('uuid', () => ({
  v4: jest.fn(() => 'generated-space-id'),
}));

jest.mock('@/application/services/js-services/http/core', () => ({
  executeAPIRequest: jest.fn(),
  executeAPIVoidRequest: jest.fn(),
  getAxios: jest.fn(),
}));

jest.mock('../page-default-creation', () => ({
  ...jest.requireActual('../page-default-creation'),
  createDefaultPage: jest.fn(),
}));

const privatePermission: SpacePermissionSettings = {
  visibility: SpaceVisibility.Private,
  owner_access_level: AccessLevel.FullAccess,
  member_default_access_level: AccessLevel.ReadAndWrite,
  invite_policy: SpaceInvitePolicy.OwnersOnly,
  sidebar_edit_policy: SpaceSidebarEditPolicy.OwnersOnly,
  invite_link_enabled: false,
  security: {
    disable_guests: false,
    disable_public_links: false,
    disable_export: false,
  },
};

const structuredPrivatePermission: SpacePermissionSettings = {
  ...privatePermission,
  member_default_access_level: AccessLevel.ReadOnly,
};

function apiResponse<T>(data: T) {
  return {
    data: {
      code: 0,
      message: '',
      data,
    },
  };
}

describe('legacy authored Form and Chart creation', () => {
  beforeEach(() => {
    updateServerInfo(getConfigValue('APPFLOWY_BASE_URL', 'https://test.appflowy.cloud'), {
      status: 'available', info: { enable_page_history: true, self_hosted: false },
    });
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([ViewLayout.Form, ViewLayout.Chart])('rejects offline standalone and linked layout %s before sending', async (layout) => {
    jest.clearAllMocks();
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    await expect(addAppPage('workspace-id', 'parent-id', { layout, page_data: { authored: true } })).rejects.toThrow(
      'Connect to the internet to create Form or Chart views.'
    );
    await expect(createDatabaseView('workspace-id', 'source-id', {
      database_id: 'database-id', parent_view_id: 'parent-id', layout, name: 'View',
    })).rejects.toThrow('Connect to the internet to create Form or Chart views.');
    expect(executeAPIRequest).not.toHaveBeenCalled();
    expect(getAxios).not.toHaveBeenCalled();
  });

  it.each([ViewLayout.Form, ViewLayout.Chart])('does not apply the hosted offline gate to self-hosted layout %s', async (layout) => {
    jest.clearAllMocks();
    updateServerInfo(getConfigValue('APPFLOWY_BASE_URL', 'https://test.appflowy.cloud'), {
      status: 'available', info: { enable_page_history: true, self_hosted: true },
    });
    jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    // Browsers can report offline while a server on the local network remains
    // reachable. Self-hosted operations must be allowed to reach that server.
    jest.mocked(executeAPIRequest).mockResolvedValue({ view_id: 'accepted-view-id' });

    await expect(addAppPage('workspace-id', 'parent-id', { layout, page_data: { authored: true } })).resolves.toEqual({ view_id: 'accepted-view-id' });
    await expect(createDatabaseView('workspace-id', 'source-id', {
      database_id: 'database-id', parent_view_id: 'parent-id', layout, name: 'View',
    })).resolves.toEqual({ view_id: 'accepted-view-id' });
    expect(executeAPIRequest).toHaveBeenCalledTimes(2);
  });

});

describe('createDatabaseView', () => {
  const post = jest.fn();
  const payload = { parent_view_id: 'container-id', prev_view_id: 'sibling-id', database_id: 'database-id', name: 'View' };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getAxios).mockReturnValue({ post } as never);
    jest.mocked(executeAPIRequest).mockImplementation(async (request) => {
      const body = (await request())?.data;

      if (body?.code !== 0) throw body;
      return body.data as never;
    });
    post.mockResolvedValue(apiResponse({ view_id: 'created-view-id', database_id: 'database-id' }));
  });

  afterEach(() => jest.useRealTimers());

  // The hosted service refuses a new chart without one: "A stable view_id or request_id is
  // required for limited operations."
  it('gives every new chart an id of its own', async () => {
    jest.mocked(uuidv4).mockReturnValueOnce('chart-1' as never).mockReturnValueOnce('chart-2' as never);

    await createDatabaseView('workspace-id', 'source-id', { ...payload, layout: ViewLayout.Chart });
    await createDatabaseView('workspace-id', 'source-id', { ...payload, layout: ViewLayout.Chart });

    expect(post.mock.calls.map(([url, body]) => [url, body.view_id])).toEqual([
      ['/api/workspace/workspace-id/page-view/source-id/database-view', 'chart-1'],
      ['/api/workspace/workspace-id/page-view/source-id/database-view', 'chart-2'],
    ]);
  });

  // A copied dashboard creates one view after another. The server refuses a chart, having
  // saved nothing, while it is still saving the view before it.
  it('sends the same chart again while the server is busy', async () => {
    const busy = { data: { code: ERROR_CODE.RETRY_LATER, message: 'Database view admission changed during creation' } };

    jest.useFakeTimers();
    post.mockResolvedValueOnce(busy).mockResolvedValueOnce(busy);
    const created = createDatabaseView('workspace-id', 'source-id', { ...payload, layout: ViewLayout.Chart });

    await jest.advanceTimersByTimeAsync(5_000);
    await expect(created).resolves.toEqual({ view_id: 'created-view-id', database_id: 'database-id' });
    expect(post).toHaveBeenCalledTimes(3);
    const [first, ...repeats] = post.mock.calls;

    expect(first[1].view_id).toEqual(expect.any(String));
    repeats.forEach((call) => expect(call).toEqual(first));
  });

  it('gives up on a server that stays busy, with its answer', async () => {
    const busy = { code: ERROR_CODE.RETRY_LATER, message: 'Database view admission changed during creation' };

    jest.useFakeTimers();
    post.mockResolvedValue({ data: busy });
    const created = expect(
      createDatabaseView('workspace-id', 'source-id', { ...payload, layout: ViewLayout.Chart })
    ).rejects.toEqual(busy);

    await jest.advanceTimersByTimeAsync(60_000);
    await created;
    expect(post.mock.calls.length).toBeGreaterThan(1);
    expect(post.mock.calls.length).toBeLessThanOrEqual(10);
  });

  it.each([
    ['a chart that was refused', ViewLayout.Chart, { data: { code: 1008, message: 'refused' } }],
    // Without an id of the client's, a repeat could create a second view.
    ['a view without an id', ViewLayout.Gallery, { data: { code: ERROR_CODE.RETRY_LATER, message: 'busy' } }],
  ])('does not send %s again', async (_, layout, answer) => {
    post.mockResolvedValue(answer);

    await expect(createDatabaseView('workspace-id', 'source-id', { ...payload, layout })).rejects.toEqual(answer.data);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('does not send a chart again when it is unknown whether the first one arrived', async () => {
    const lost = new Error('Network Error');

    post.mockRejectedValue(lost);
    await expect(
      createDatabaseView('workspace-id', 'source-id', { ...payload, layout: ViewLayout.Chart })
    ).rejects.toBe(lost);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('returns the id of the view the server created, as a server that needs no id picks its own', async () => {
    await expect(
      createDatabaseView('workspace-id', 'source-id', { ...payload, layout: ViewLayout.Chart })
    ).resolves.toEqual({ view_id: 'created-view-id', database_id: 'database-id' });
  });

  it.each([ViewLayout.Grid, ViewLayout.Gallery, ViewLayout.Form, ViewLayout.Dashboard])(
    'leaves the id of a view of layout %s to the server',
    async (layout) => {
      await createDatabaseView('workspace-id', 'source-id', { ...payload, layout });

      expect(post).toHaveBeenCalledWith('/api/workspace/workspace-id/page-view/source-id/database-view', {
        ...payload,
        layout,
        embedded: false,
      });
    }
  );
});

describe('createSpaceWithInitialPage with authored content', () => {
  const post = jest.fn();
  const deleteRequest = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getAxios).mockReturnValue({ post, delete: deleteRequest } as never);
    (executeAPIRequest as jest.Mock).mockImplementation(
      async (request: () => Promise<ReturnType<typeof apiResponse>>) => {
        const response = await request();

        return response.data.data;
      }
    );
    (executeAPIVoidRequest as jest.Mock).mockImplementation(async (request: () => Promise<unknown>) => {
      await request();
    });
  });

  it('preserves a structured Private ACL while composing space and initial-page creation', async () => {
    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') return apiResponse({ view_id: 'space-id' });
      if (url === '/api/workspace/workspace-id/page-view') return apiResponse({ view_id: 'page-id' });
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Private space',
        space_icon: 'icon',
        space_icon_color: '#000000',
        view_id: 'space-id',
        permission: structuredPrivatePermission,
        // Even a compatibility value must never route the structured request
        // through the lossy legacy endpoint or reach the structured endpoint.
        space_permission: SpacePermission.Public,
        initial_page: {
          layout: ViewLayout.Document,
          name: 'First page',
          page_data: { blocks: [] },
          view_id: 'page-id',
          prev_view_id: null,
        },
      })
    ).resolves.toEqual({
      space: { view_id: 'space-id' },
      page: { view_id: 'page-id' },
    });

    expect(post).toHaveBeenNthCalledWith(1, '/api/workspace/workspace-id/spaces', {
      name: 'Private space',
      space_icon: 'icon',
      space_icon_color: '#000000',
      view_id: 'space-id',
      permission: structuredPrivatePermission,
    });
    expect(post).toHaveBeenNthCalledWith(2, '/api/workspace/workspace-id/page-view', {
      parent_view_id: 'space-id',
      layout: ViewLayout.Document,
      name: 'First page',
      page_data: { blocks: [] },
      view_id: 'page-id',
      collab_id: 'page-id',
      prev_view_id: null,
    });
    expect(post.mock.calls.map(([url]) => url)).not.toContain('/api/workspace/workspace-id/v2/space');
    expect(deleteRequest).not.toHaveBeenCalled();
  });

  it('removes an internally identified structured space when creating its initial page fails', async () => {
    const pageError = new Error('initial page failed');
    const requestOrder: string[] = [];

    post.mockImplementation(async (url: string) => {
      requestOrder.push(url);
      if (url === '/api/workspace/workspace-id/spaces') return apiResponse({ view_id: 'generated-space-id' });
      if (url === '/api/workspace/workspace-id/page-view') throw pageError;
      if (url === '/api/workspace/workspace-id/page-view/generated-space-id/move-to-trash') {
        return apiResponse(undefined);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    deleteRequest.mockImplementation(async (url: string) => {
      requestOrder.push(url);
      return apiResponse(undefined);
    });

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Private space',
        space_icon: '',
        space_icon_color: '',
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document },
      })
    ).rejects.toBe(pageError);

    expect(requestOrder).toEqual([
      '/api/workspace/workspace-id/spaces',
      '/api/workspace/workspace-id/page-view',
      '/api/workspace/workspace-id/page-view/generated-space-id/move-to-trash',
      '/api/workspace/workspace-id/trash/generated-space-id',
    ]);
    const pageRequestBody = post.mock.calls.find(([url]) => url === '/api/workspace/workspace-id/page-view')?.[1];

    expect(pageRequestBody).not.toHaveProperty('view_id');
    expect(pageRequestBody).not.toHaveProperty('collab_id');
  });

  it('does not remove a caller-owned space ID when initial-page creation fails', async () => {
    const pageError = new Error('initial page failed');

    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') return apiResponse({ view_id: 'explicit-space-id' });
      if (url === '/api/workspace/workspace-id/page-view') throw pageError;
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Private space',
        space_icon: '',
        space_icon_color: '',
        view_id: 'explicit-space-id',
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document },
      })
    ).rejects.toBe(pageError);

    expect(post).toHaveBeenCalledTimes(2);
    expect(deleteRequest).not.toHaveBeenCalled();
  });

  it('does not trash a caller-owned ID when structured creation rejects', async () => {
    const createError = new Error('response lost');

    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') throw createError;
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Private space',
        space_icon: '',
        space_icon_color: '',
        view_id: 'requested-space-id',
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document },
      })
    ).rejects.toBe(createError);

    expect(post).toHaveBeenCalledTimes(1);
    expect(deleteRequest).not.toHaveBeenCalled();
  });

  it('uses a fresh internal ID to clean up an ambiguous structured-create failure', async () => {
    const createError = new Error('response lost');

    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') throw createError;
      if (url === '/api/workspace/workspace-id/page-view/generated-space-id/move-to-trash') {
        return apiResponse(undefined);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Private space',
        space_icon: '',
        space_icon_color: '',
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document },
      })
    ).rejects.toBe(createError);

    expect(createError).toMatchObject({ clientGeneratedCleanupSucceeded: true });

    expect(post).toHaveBeenNthCalledWith(
      1,
      '/api/workspace/workspace-id/spaces',
      expect.objectContaining({ view_id: 'generated-space-id' })
    );
    expect(post).toHaveBeenNthCalledWith(2, '/api/workspace/workspace-id/page-view/generated-space-id/move-to-trash');
    expect(deleteRequest).toHaveBeenCalledWith('/api/workspace/workspace-id/trash/generated-space-id');
  });

  it('marks an ambiguous client-generated create when permanent cleanup cannot be confirmed', async () => {
    const createError = new Error('response lost');

    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') throw createError;
      if (url === '/api/workspace/workspace-id/page-view/draft-space-id/move-to-trash') {
        throw new Error('trash unavailable');
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    deleteRequest.mockRejectedValue(new Error('delete unavailable'));

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Draft space',
        view_id: 'draft-space-id',
        client_generated_view_id: true,
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document, view_id: 'draft-page-id' },
      })
    ).rejects.toBe(createError);

    expect(createError).toMatchObject({ clientGeneratedCleanupSucceeded: false });
    expect(post).toHaveBeenNthCalledWith(2, '/api/workspace/workspace-id/page-view/draft-space-id/move-to-trash');
    expect(deleteRequest).toHaveBeenCalledWith('/api/workspace/workspace-id/trash/draft-space-id');
  });

  it('treats a confirmed move to trash as compensation even when permanent purge fails', async () => {
    const createError = new Error('response lost');

    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') throw createError;
      if (url === '/api/workspace/workspace-id/page-view/draft-space-id/move-to-trash') {
        return apiResponse(undefined);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    deleteRequest.mockRejectedValue(new Error('delete unavailable'));

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Draft space',
        view_id: 'draft-space-id',
        client_generated_view_id: true,
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document, view_id: 'draft-page-id' },
      })
    ).rejects.toBe(createError);

    expect(createError).toMatchObject({ clientGeneratedCleanupSucceeded: true });
  });

  it('does not compensate or mark a definitive structured space-create rejection as ambiguous', async () => {
    const createError = { code: 422, httpStatus: 422, message: 'invalid space name' };

    post.mockRejectedValue(createError);
    deleteRequest.mockRejectedValue(new Error('cleanup unavailable'));

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Rejected draft',
        view_id: 'draft-space-id',
        client_generated_view_id: true,
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document, view_id: 'draft-page-id' },
      })
    ).rejects.toBe(createError);

    expect(createError).not.toHaveProperty('clientGeneratedCleanupSucceeded');
    expect(post).toHaveBeenCalledTimes(1);
    expect(deleteRequest).not.toHaveBeenCalled();
  });

  it('owns an explicitly client-generated ID and cleans it up when page creation fails', async () => {
    const pageError = new Error('initial page failed');

    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') return apiResponse({ view_id: 'draft-space-id' });
      if (url === '/api/workspace/workspace-id/page-view') throw pageError;
      if (url === '/api/workspace/workspace-id/page-view/draft-space-id/move-to-trash') {
        return apiResponse(undefined);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    deleteRequest.mockResolvedValue(apiResponse(undefined));

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Draft space',
        view_id: 'draft-space-id',
        client_generated_view_id: true,
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document, view_id: 'draft-page-id' },
      })
    ).rejects.toBe(pageError);

    expect(post).toHaveBeenNthCalledWith(1, '/api/workspace/workspace-id/spaces', {
      name: 'Draft space',
      view_id: 'draft-space-id',
      permission: structuredPrivatePermission,
    });
    expect(post).toHaveBeenNthCalledWith(3, '/api/workspace/workspace-id/page-view/draft-space-id/move-to-trash');
    expect(deleteRequest).toHaveBeenCalledWith('/api/workspace/workspace-id/trash/draft-space-id');
  });

  it('rejects a mismatched client-generated space response and compensates only the requested space', async () => {
    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') return apiResponse({ view_id: 'unexpected-space-id' });
      if (url === '/api/workspace/workspace-id/page-view/draft-space-id/move-to-trash') {
        return apiResponse(undefined);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    deleteRequest.mockResolvedValue(apiResponse(undefined));

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Draft space',
        view_id: 'draft-space-id',
        client_generated_view_id: true,
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document, view_id: 'draft-page-id' },
      })
    ).rejects.toMatchObject({
      code: -1,
      clientGeneratedExpectedViewId: 'draft-space-id',
      clientGeneratedReturnedViewId: 'unexpected-space-id',
      clientGeneratedCleanupSucceeded: true,
    });

    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith('/api/workspace/workspace-id/page-view/draft-space-id/move-to-trash');
    expect(deleteRequest).toHaveBeenCalledWith('/api/workspace/workspace-id/trash/draft-space-id');
  });

  it('rejects a mismatched initial-page response before handoff and removes its client-owned parent', async () => {
    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') return apiResponse({ view_id: 'draft-space-id' });
      if (url === '/api/workspace/workspace-id/page-view') return apiResponse({ view_id: 'unexpected-page-id' });
      if (url === '/api/workspace/workspace-id/page-view/draft-space-id/move-to-trash') {
        return apiResponse(undefined);
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    deleteRequest.mockResolvedValue(apiResponse(undefined));

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Draft space',
        view_id: 'draft-space-id',
        client_generated_view_id: true,
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document, view_id: 'draft-page-id' },
      })
    ).rejects.toMatchObject({
      code: -1,
      clientGeneratedExpectedViewId: 'draft-page-id',
      clientGeneratedReturnedViewId: 'unexpected-page-id',
      clientGeneratedCleanupSucceeded: true,
    });

    expect(deleteRequest).toHaveBeenCalledWith('/api/workspace/workspace-id/trash/draft-space-id');
  });

  it('reconciles AlreadyExists for exact client-generated space and page IDs on retry', async () => {
    const alreadyExists = {
      code: ERROR_CODE.RECORD_ALREADY_EXISTS,
      message: 'already exists',
      httpStatus: 409,
    };

    post.mockRejectedValue(alreadyExists);

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Draft space',
        view_id: 'draft-space-id',
        client_generated_view_id: true,
        permission: structuredPrivatePermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document, view_id: 'draft-page-id' },
      })
    ).resolves.toEqual({
      space: { view_id: 'draft-space-id' },
      page: { view_id: 'draft-page-id' },
    });

    expect(post).toHaveBeenNthCalledWith(1, '/api/workspace/workspace-id/spaces', {
      name: 'Draft space',
      view_id: 'draft-space-id',
      permission: structuredPrivatePermission,
    });
    expect(post).toHaveBeenNthCalledWith(2, '/api/workspace/workspace-id/page-view', {
      parent_view_id: 'draft-space-id',
      layout: ViewLayout.Document,
      name: undefined,
      page_data: { blocks: [] },
      view_id: 'draft-page-id',
      collab_id: 'draft-page-id',
      prev_view_id: undefined,
    });
    expect(deleteRequest).not.toHaveBeenCalled();
  });

  it('keeps the legacy atomic endpoint for callers without structured permissions', async () => {
    const response = {
      space: { view_id: 'legacy-space-id' },
      page: { view_id: 'legacy-page-id' },
    };

    post.mockResolvedValue(apiResponse(response));

    const payload = {
      name: 'Legacy space',
      space_icon: '',
      space_icon_color: '',
      space_permission: SpacePermission.Private,
      initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document },
    };

    await expect(createSpaceWithInitialPage('workspace-id', payload)).resolves.toEqual(response);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/workspace/workspace-id/v2/space', payload);
  });

  it.each([
    ['missing', undefined, 'legacy-page-id'],
    ['mismatched space', 'other-space-id', 'legacy-page-id'],
    ['mismatched page', 'legacy-space-id', 'other-page-id'],
  ])('rejects a %s atomic response for explicit client-generated IDs', async (_label, spaceId, pageId) => {
    post.mockResolvedValue(
      apiResponse({
        space: { view_id: spaceId },
        page: { view_id: pageId },
      })
    );

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Legacy retry space',
        view_id: 'legacy-space-id',
        client_generated_view_id: true,
        space_permission: SpacePermission.Private,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document, view_id: 'legacy-page-id' },
      })
    ).rejects.toMatchObject({ code: -1 });
  });

  it.each([
    [SpaceVisibility.Public, SpacePermission.Private],
    [SpaceVisibility.Private, SpacePermission.Public],
  ])('uses structured endpoints for a default %s permission draft', async (visibility, staleLegacyPermission) => {
    const permission = { ...privatePermission, visibility };

    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') return apiResponse({ view_id: 'space-id' });
      if (url === '/api/workspace/workspace-id/page-view') return apiResponse({ view_id: 'page-id' });
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(
      createSpaceWithInitialPage('workspace-id', {
        name: 'Default space',
        space_icon: '',
        space_icon_color: '',
        view_id: 'space-id',
        client_generated_view_id: true,
        permission,
        // The structured visibility is authoritative when both forms are
        // present, so a stale compatibility field cannot select a legacy path.
        space_permission: staleLegacyPermission,
        initial_page: { page_data: { blocks: [] }, layout: ViewLayout.Document, view_id: 'page-id' },
      })
    ).resolves.toEqual({
      space: { view_id: 'space-id' },
      page: { view_id: 'page-id' },
    });

    expect(post).toHaveBeenNthCalledWith(1, '/api/workspace/workspace-id/spaces', {
      name: 'Default space',
      space_icon: '',
      space_icon_color: '',
      view_id: 'space-id',
      permission,
    });
    expect(post).toHaveBeenNthCalledWith(2, '/api/workspace/workspace-id/page-view', {
      parent_view_id: 'space-id',
      layout: ViewLayout.Document,
      name: undefined,
      page_data: { blocks: [] },
      view_id: 'page-id',
      collab_id: 'page-id',
      prev_view_id: undefined,
    });
    expect(post.mock.calls.map(([url]) => url)).not.toContain('/api/workspace/workspace-id/v2/space');
    expect(deleteRequest).not.toHaveBeenCalled();
  });
});

describe('upgradeDatabaseContainer', () => {
  it('gets the server-authoritative upgrade eligibility', async () => {
    const get = jest.fn().mockResolvedValue(
      apiResponse({
        eligible: true,
        already_upgraded: false,
      })
    );

    jest.mocked(getAxios).mockReturnValue({ get } as never);
    (executeAPIRequest as jest.Mock).mockImplementationOnce(
      async (request: () => Promise<ReturnType<typeof apiResponse>>) => (await request()).data.data
    );

    await expect(getDatabaseContainerUpgradeStatus('workspace-id', 'database-view-id')).resolves.toEqual({
      eligible: true,
      already_upgraded: false,
    });
    expect(get).toHaveBeenCalledWith(
      '/api/workspace/workspace-id/page-view/database-view-id/upgrade-database-container'
    );
  });

  it('posts to the legacy database upgrade endpoint and returns its IDs', async () => {
    const post = jest.fn().mockResolvedValue(
      apiResponse({
        database_id: 'database-id',
        database_view_id: 'database-view-id',
        container_view_id: 'container-view-id',
        upgraded: true,
      })
    );

    jest.mocked(getAxios).mockReturnValue({ post } as never);
    (executeAPIRequest as jest.Mock).mockImplementationOnce(
      async (request: () => Promise<ReturnType<typeof apiResponse>>) => (await request()).data.data
    );

    await expect(upgradeDatabaseContainer('workspace-id', 'database-view-id')).resolves.toEqual({
      database_id: 'database-id',
      database_view_id: 'database-view-id',
      container_view_id: 'container-view-id',
      upgraded: true,
    });
    expect(post).toHaveBeenCalledWith(
      '/api/workspace/workspace-id/page-view/database-view-id/upgrade-database-container'
    );
  });
});

describe('createSpace legacy fallback', () => {
  const post = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getAxios).mockReturnValue({ post } as never);
    (executeAPIRequest as jest.Mock).mockImplementation(
      async (request: () => Promise<ReturnType<typeof apiResponse>>) => {
        const response = await request();

        return response.data.data;
      }
    );
  });

  const endpointMissing = { code: 404, message: 'Not Found', httpStatus: 404 };

  function structuredPayload(visibility: SpaceVisibility): SpacePermissionSettings {
    return { ...privatePermission, visibility };
  }

  it.each([
    [SpaceVisibility.Public, SpacePermission.Public],
    [SpaceVisibility.Private, SpacePermission.Private],
  ])('downgrades %s visibility to the legacy binary permission on a 404', async (visibility, expectedLegacy) => {
    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') throw endpointMissing;
      if (url === '/api/workspace/workspace-id/space') return apiResponse({ view_id: 'space-id' });
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(
      createSpace('workspace-id', { name: 'A space', permission: structuredPayload(visibility) })
    ).resolves.toBe('space-id');

    expect(post).toHaveBeenNthCalledWith(2, '/api/workspace/workspace-id/space', {
      name: 'A space',
      space_permission: expectedLegacy,
    });
  });

  it('does not downgrade an edited Public ACL when the structured endpoint is unavailable', async () => {
    const editedPublicPermission = {
      ...structuredPayload(SpaceVisibility.Public),
      member_default_access_level: AccessLevel.ReadOnly,
    };

    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') throw endpointMissing;
      if (url === '/api/workspace/workspace-id/space') return apiResponse({ view_id: 'space-id' });
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(
      createSpace('workspace-id', { name: 'Edited public space', permission: editedPublicPermission })
    ).rejects.toBe(endpointMissing);

    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls.map(([url]) => url)).not.toContain('/api/workspace/workspace-id/space');
  });

  it('rethrows structured-endpoint failures that are not endpoint-unavailable', async () => {
    const serverError = { code: 500, message: 'boom', httpStatus: 500 };

    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') throw serverError;
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(createSpace('workspace-id', { name: 'A space', permission: privatePermission })).rejects.toBe(
      serverError
    );

    expect(post).toHaveBeenCalledTimes(1);
  });

  it('creates a custom space through the structured endpoint only', async () => {
    const customPermission = structuredPayload(SpaceVisibility.Custom);

    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') return apiResponse({ view_id: 'custom-space-id' });
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(
      createSpace('workspace-id', {
        name: 'Custom space',
        permission: customPermission,
        // A stray compatibility value must never reach either endpoint.
        space_permission: SpacePermission.Private,
      })
    ).resolves.toBe('custom-space-id');

    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/api/workspace/workspace-id/spaces', {
      name: 'Custom space',
      permission: customPermission,
    });
  });

  it('reuses an exact client-generated ID after an ambiguous response without leaking the retry marker', async () => {
    const transportError = { code: -1, message: 'response lost' };
    const alreadyExists = {
      code: ERROR_CODE.RECORD_ALREADY_EXISTS,
      message: 'already exists',
      httpStatus: 409,
    };
    const payload = {
      name: 'Idempotent draft',
      view_id: 'draft-space-id',
      client_generated_view_id: true,
      permission: privatePermission,
    };

    post.mockRejectedValueOnce(transportError).mockRejectedValueOnce(alreadyExists);

    await expect(createSpace('workspace-id', payload)).rejects.toBe(transportError);
    await expect(createSpace('workspace-id', payload)).resolves.toBe('draft-space-id');

    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenNthCalledWith(1, '/api/workspace/workspace-id/spaces', {
      name: 'Idempotent draft',
      view_id: 'draft-space-id',
      permission: privatePermission,
    });
    expect(post).toHaveBeenNthCalledWith(2, '/api/workspace/workspace-id/spaces', {
      name: 'Idempotent draft',
      view_id: 'draft-space-id',
      permission: privatePermission,
    });
  });

  it('does not silently downgrade a custom space to the legacy endpoint on a 404', async () => {
    post.mockImplementation(async (url: string) => {
      if (url === '/api/workspace/workspace-id/spaces') throw endpointMissing;
      if (url === '/api/workspace/workspace-id/space') return apiResponse({ view_id: 'space-id' });
      throw new Error(`Unexpected URL: ${url}`);
    });

    await expect(
      createSpace('workspace-id', { name: 'Custom space', permission: structuredPayload(SpaceVisibility.Custom) })
    ).rejects.toBe(endpointMissing);

    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls.map(([url]) => url)).not.toContain('/api/workspace/workspace-id/space');
  });
});

describe('legacy space permission mapping', () => {
  it.each([
    [SpaceVisibility.Public, SpacePermission.Public],
    [SpaceVisibility.Private, SpacePermission.Private],
    // Custom is non-private: its legacy marker is 0, like Public.
    [SpaceVisibility.Custom, SpacePermission.Public],
    // A visibility this client does not know yet is public-like, never private.
    ['invite_only' as SpaceVisibility, SpacePermission.Public],
  ])('maps %s visibility to legacy space_permission %s', (visibility, expectedLegacy) => {
    expect(legacySpacePermission(visibility)).toBe(expectedLegacy);
  });

  it.each([
    [SpaceVisibility.Public, true],
    [SpaceVisibility.Private, true],
    [SpaceVisibility.Custom, false],
    ['invite_only' as SpaceVisibility, false],
  ])('treats %s visibility as legacy-compatible: %s', (visibility, expected) => {
    expect(isLegacyCompatibleSpaceVisibility(visibility)).toBe(expected);
  });
});


describe('default atomic page composition', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([ViewLayout.Document, ViewLayout.Grid, ViewLayout.Form])('delegates default layout %s without the legacy body endpoint', async (layout) => {
    jest.mocked(createDefaultPage).mockResolvedValueOnce({ view_id: 'created-page' });
    const activation = { assertCurrent: jest.fn(), activate: jest.fn() };

    await expect(addAppPage('workspace-id', 'parent-id', { layout }, activation)).resolves.toEqual({ view_id: 'created-page' });
    expect(createDefaultPage).toHaveBeenCalledWith('workspace-id', 'parent-id', { layout }, activation);
    expect(executeAPIRequest).not.toHaveBeenCalled();
  });

  it('retains a newly created space when its atomic initial page has a pending outcome', async () => {
    const post = jest.fn().mockResolvedValue(apiResponse({ view_id: 'space-id' }));
    const deleteRequest = jest.fn();

    jest.mocked(getAxios).mockReturnValue({ post, delete: deleteRequest } as never);
    jest.mocked(executeAPIRequest).mockImplementation(async (request) => (await request()!).data.data);
    const pending = new AtomicCreationPendingError({ id: 'journal-id', requestId: 'request-id' } as never, new Error('response lost'));

    jest.mocked(createDefaultPage).mockRejectedValueOnce(pending);
    await expect(createSpaceWithInitialPage('workspace-id', {
      name: 'New space',
      permission: structuredPrivatePermission,
      initial_page: { layout: ViewLayout.Document },
    })).rejects.toBe(pending);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0][0]).toBe('/api/workspace/workspace-id/spaces');
    expect(deleteRequest).not.toHaveBeenCalled();
  });
});

it('passes the initial-page activation owner through structured space composition', async () => {
  jest.clearAllMocks();
  const post = jest.fn().mockResolvedValue(apiResponse({ view_id: 'space-id' }));
  const activation = { assertCurrent: jest.fn(), activate: jest.fn(async () => {}) };

  jest.mocked(getAxios).mockReturnValue({ post } as never);
  jest.mocked(executeAPIRequest).mockImplementation(async (request) => (await request()!).data.data);
  jest.mocked(createDefaultPage).mockResolvedValueOnce({ view_id: 'page-id' });
  const initial_page = { layout: ViewLayout.Document, view_id: 'page-id' };

  await createSpaceWithInitialPage('workspace-id', { name: 'Space', permission: structuredPrivatePermission, initial_page }, activation);
  expect(createDefaultPage).toHaveBeenCalledWith('workspace-id', 'space-id', initial_page, activation);
  expect(activation.assertCurrent).toHaveBeenCalled();
});

it('does not issue compensation under a replaced owner after the space response', async () => {
  jest.clearAllMocks();
  let replaced = false;
  const post = jest.fn(async () => { replaced = true; return apiResponse({ view_id: 'space-id' }); });
  const activation = { assertCurrent: () => { if (replaced) throw new Error('owner replaced'); } };

  jest.mocked(getAxios).mockReturnValue({ post } as never);
  jest.mocked(executeAPIRequest).mockImplementation(async (request) => (await request()!).data.data);
  await expect(createSpaceWithInitialPage('workspace-id', {
    name: 'Space', permission: structuredPrivatePermission, initial_page: { layout: ViewLayout.Document },
  }, activation)).rejects.toThrow('owner replaced');
  expect(createDefaultPage).not.toHaveBeenCalled();
  expect(executeAPIVoidRequest).not.toHaveBeenCalled();
});
