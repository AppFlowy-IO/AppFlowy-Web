import { omit } from 'lodash-es';
import { v4 as uuidv4 } from 'uuid';

import { AtomicCreationPendingError } from '@/application/atomic-creation';
import { ERROR_CODE } from '@/application/constants';
import { serializeVideoDocumentRequest } from '@/application/slate-yjs/utils/serialize-block-data';
import {
  AccessLevel,
  CreateDatabaseViewPayload,
  CreateDatabaseViewResponse,
  DatabaseContainerUpgradeStatusResponse,
  DuplicatePageOptions,
  CreatePagePayload,
  CreatePageResponse,
  CreateSpacePayload,
  CreateSpaceWithInitialPagePayload,
  CreateSpaceWithInitialPageResponse,
  isLegacyCompatibleSpaceVisibility,
  legacySpacePermission,
  SpaceInvitePolicy,
  SpacePermissionSettings,
  SpaceSidebarEditPolicy,
  UpdatePagePayload,
  UpdateSpacePayload,
  UpgradeDatabaseContainerResponse,
  ViewIconType,
  View,
  ViewLayout,
} from '@/application/types';
import { assertViewCreationOnline } from '@/application/view-online-policy';
import { getErrorMessage, isUnsupportedRouteError } from '@/utils/errors';
import { Log } from '@/utils/log';

import { APIResponse, executeAPIRequest, executeAPIVoidRequest, getAxios } from './core';
import { createDefaultPage, PageCreationActivation, usesDefaultPageCreation } from './page-default-creation';
import { executeRetryLaterRequest } from './retry-later';
import { getView } from './view-api';

function isLosslessLegacyPermission(permission: SpacePermissionSettings): boolean {
  return (
    isLegacyCompatibleSpaceVisibility(permission.visibility) &&
    permission.owner_access_level === AccessLevel.FullAccess &&
    permission.member_default_access_level === AccessLevel.ReadAndWrite &&
    (permission.everyone_else_access_level === null || permission.everyone_else_access_level === undefined) &&
    permission.invite_policy === SpaceInvitePolicy.OwnersOnly &&
    permission.sidebar_edit_policy === SpaceSidebarEditPolicy.OwnersOnly &&
    permission.invite_link_enabled === false &&
    permission.security.disable_guests === false &&
    permission.security.disable_public_links === false &&
    permission.security.disable_export === false
  );
}

function isAlreadyExistsError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;

  const candidate = error as {
    code?: unknown;
    httpStatus?: unknown;
    response?: { status?: unknown; data?: { code?: unknown } };
  };

  return (
    candidate.code === ERROR_CODE.RECORD_ALREADY_EXISTS ||
    candidate.response?.data?.code === ERROR_CODE.RECORD_ALREADY_EXISTS ||
    candidate.httpStatus === 409 ||
    candidate.response?.status === 409
  );
}

function mayHaveCommittedMutation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return true;
  const candidate = error as {
    code?: unknown;
    httpStatus?: unknown;
    response?: { status?: unknown; data?: { code?: unknown } };
  };
  const code = candidate.code ?? candidate.response?.data?.code;
  const explicitHttpStatus = candidate.httpStatus ?? candidate.response?.status;
  const httpStatus =
    typeof explicitHttpStatus === 'number'
      ? explicitHttpStatus
      : typeof code === 'number' && code >= 100 && code <= 599
      ? code
      : undefined;

  return (
    (code === undefined && httpStatus === undefined) ||
    code === -1 ||
    httpStatus === 408 ||
    httpStatus === 409 ||
    (httpStatus !== undefined && httpStatus >= 500 && httpStatus <= 599)
  );
}

function isMissingOrDeletedResource(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as {
    code?: unknown;
    httpStatus?: unknown;
    response?: { status?: unknown; data?: { code?: unknown } };
  };
  const code = candidate.code ?? candidate.response?.data?.code;
  const httpStatus = candidate.httpStatus ?? candidate.response?.status;

  return (
    code === ERROR_CODE.RECORD_NOT_FOUND ||
    code === ERROR_CODE.RECORD_DELETED ||
    httpStatus === 404 ||
    httpStatus === 410
  );
}

function withClientGeneratedCleanupOutcome(error: unknown, succeeded: boolean): unknown {
  const annotation = { clientGeneratedCleanupSucceeded: succeeded };

  if ((typeof error === 'object' && error !== null) || typeof error === 'function') {
    try {
      return Object.assign(error, annotation);
    } catch {
      // A frozen error still needs to carry the reconciliation outcome.
    }
  }

  const candidate = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : {};

  return {
    ...candidate,
    code: typeof candidate.code === 'number' ? candidate.code : -1,
    message: getErrorMessage(error),
    ...annotation,
  };
}

function assertClientGeneratedId(resource: 'space' | 'page', expected: string, actual: unknown): string {
  if (typeof actual === 'string' && actual.length > 0 && actual === expected) return actual;

  // The caller supplied this identity as the idempotency boundary. Handing a
  // different (or missing) ID to the editor can open a folder view whose
  // document collab lives under the requested ID, and makes retries target the
  // wrong resource. Treat a broken echo as an ambiguous response so the
  // composed flow compensates the caller-owned space instead.
  throw Object.assign(new Error(`Create ${resource} returned an unexpected view ID`), {
    code: -1,
    clientGeneratedExpectedViewId: expected,
    clientGeneratedReturnedViewId: actual,
  });
}

export async function addAppPage(
  workspaceId: string,
  parentViewId: string,
  payload: CreatePagePayload,
  activation?: PageCreationActivation
) {
  if (usesDefaultPageCreation(payload)) return createDefaultPage(workspaceId, parentViewId, payload, activation);
  const { layout, name, page_data, view_id, prev_view_id } = payload;

  assertViewCreationOnline(layout);
  const url = `/api/workspace/${workspaceId}/page-view`;

  Log.debug('[addAppPage] request', { url, workspaceId, parentViewId, layout, name, prev_view_id });

  const request = {
    parent_view_id: parentViewId,
    layout,
    name,
    page_data,
    // The backend otherwise generates a different document-collab ID from
    // an explicitly supplied folder-view ID. Keep both identities aligned
    // so opening the returned view loads the document that was just created.
    ...(view_id ? { view_id, collab_id: view_id } : {}),
    prev_view_id,
  };
  const videoRequest = serializeVideoDocumentRequest(request);
  const response = await executeAPIRequest<CreatePageResponse>(() =>
    videoRequest === undefined
      ? getAxios()?.post<APIResponse<CreatePageResponse>>(url, request)
      : getAxios()?.post<APIResponse<CreatePageResponse>>(url, videoRequest, {
          headers: { 'Content-Type': 'application/json' },
          transformRequest: [(body: string) => body],
        })
  );

  if (view_id) assertClientGeneratedId('page', view_id, response.view_id);

  Log.debug('[addAppPage] response', { view_id: response.view_id, database_id: response.database_id });

  return response;
}

export async function updatePage(workspaceId: string, viewId: string, data: UpdatePagePayload) {
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}`;

  return executeAPIVoidRequest(() => getAxios()?.patch<APIResponse>(url, data));
}

export async function favoritePageView(
  workspaceId: string,
  viewId: string,
  isFavorite: boolean,
  isPinned: boolean = true
): Promise<void> {
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}/favorite`;

  return executeAPIVoidRequest(() =>
    getAxios()?.post<APIResponse>(url, { is_favorite: isFavorite, is_pinned: isPinned })
  );
}

export async function updatePageIcon(
  workspaceId: string,
  viewId: string,
  icon: {
    ty: ViewIconType;
    value: string;
  }
): Promise<void> {
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}/update-icon`;

  return executeAPIVoidRequest(() => getAxios()?.post<APIResponse>(url, { icon }));
}

export async function updatePageName(workspaceId: string, viewId: string, name: string): Promise<void> {
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}/update-name`;

  return executeAPIVoidRequest(() => getAxios()?.post<APIResponse>(url, { name }));
}

export async function duplicatePage(
  workspaceId: string,
  viewId: string,
  options: DuplicatePageOptions = {},
  onDuplicated?: (viewId: string) => void
) {
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}/duplicate`;
  const payload: Record<string, unknown> = {};

  if (options.openAfterDuplicate !== undefined) payload.open_after_duplicate = options.openAfterDuplicate;
  if (options.includeChildren !== undefined) payload.include_children = options.includeChildren;
  if (options.parentViewId) payload.parent_view_id = options.parentViewId;
  if (options.suffix) payload.suffix = options.suffix;
  if (options.source !== undefined) payload.source = options.source;

  // Older servers return no duplicate ID. Snapshot both possible parents before
  // the request so the compatibility path never picks an existing sibling.
  const source = await getView(workspaceId, viewId, options.includeChildren === false ? 0 : 50);

  const parentIds = [...new Set([source?.parent_view_id, options.parentViewId].filter((id): id is string => !!id))];
  const before = onDuplicated ? await Promise.all(parentIds.map((id) => getView(workspaceId, id, 1))) : [];
  const existingIds = new Set(before.flatMap((view) => view.children?.map((child) => child.view_id) ?? []));
  let taskId: string | undefined;

  await executeAPIVoidRequest(async () => {
    const response = await getAxios()?.post<APIResponse>(url, payload);

    taskId = response?.headers?.['x-appflowy-duplicate-task-id'];
    return response;
  });
  if (!onDuplicated) return;
  let duplicatedId: string | undefined;

  if (taskId) {
    const task = await executeAPIRequest<{ result?: { duplicated_view_id?: string } }>(() =>
      getAxios()?.get(`${url}/${taskId}`)
    );

    duplicatedId = task.result?.duplicated_view_id;
  } else {
    for (let attempt = 0; attempt < 20 && !duplicatedId; attempt++) {
      const parents = await Promise.all(parentIds.map((id) => executeAPIRequest<View>(() =>
        getAxios()?.get(`/api/workspace/${workspaceId}/view/${id}?depth=1&_t=${Date.now()}`)
      )));
      const candidates = parents.flatMap((parent) => parent.children ?? []).filter((view) =>
        !existingIds.has(view.view_id) && view.view_id !== viewId && view.layout === source?.layout &&
        view.name === `${source?.name}${options.suffix || ' (Copy)'}`
      );

      if (candidates.length > 1) throw new Error('Could not identify the duplicated page');
      duplicatedId = candidates[0]?.view_id;
      if (!duplicatedId) await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }

  if (!duplicatedId || duplicatedId === viewId) throw new Error('Could not find the duplicated page');
  // Register the created page for rollback before any subsequent lookup or move
  // can fail. Callers still await this operation before inserting its block.
  onDuplicated(duplicatedId);
  if (options.parentViewId) {
    const duplicate = await getView(workspaceId, duplicatedId);

    if (duplicate.parent_view_id !== options.parentViewId) await movePageTo(workspaceId, duplicatedId, options.parentViewId);
  }
}

export async function deleteTrash(workspaceId: string, viewId?: string) {
  if (viewId) {
    const url = `/api/workspace/${workspaceId}/trash/${viewId}`;

    return executeAPIVoidRequest(() => getAxios()?.delete<APIResponse>(url));
  } else {
    const url = `/api/workspace/${workspaceId}/delete-all-pages-from-trash`;

    return executeAPIVoidRequest(() => getAxios()?.post<APIResponse>(url));
  }
}

export async function moveToTrash(workspaceId: string, viewId: string) {
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}/move-to-trash`;

  return executeAPIVoidRequest(() => getAxios()?.post<APIResponse>(url));
}

export async function restorePage(workspaceId: string, viewId?: string) {
  const url = viewId
    ? `/api/workspace/${workspaceId}/page-view/${viewId}/restore-from-trash`
    : `/api/workspace/${workspaceId}/restore-all-pages-from-trash`;

  return executeAPIVoidRequest(() => getAxios()?.post<APIResponse>(url));
}

export async function movePageTo(workspaceId: string, viewId: string, parentViewId: string, prevViewId?: string | null) {
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}/move`;

  return executeAPIVoidRequest(() =>
    getAxios()?.post<APIResponse>(url, {
      new_parent_view_id: parentViewId,
      prev_view_id: prevViewId,
    })
  );
}

export async function createSpace(workspaceId: string, payload: CreateSpacePayload): Promise<string> {
  if (payload.permission) {
    const url = `/api/workspace/${workspaceId}/spaces`;
    const {
      space_permission: _legacyPermission,
      client_generated_view_id: clientGeneratedViewId,
      ...structuredPayload
    } = payload;

    try {
      const data = await executeAPIRequest<{ view_id: string }>(() =>
        getAxios()?.post<APIResponse<{ view_id: string }>>(url, structuredPayload)
      );

      if (clientGeneratedViewId && payload.view_id) {
        assertClientGeneratedId('space', payload.view_id, data.view_id);
      }

      return data.view_id;
    } catch (error) {
      if (clientGeneratedViewId && payload.view_id && isAlreadyExistsError(error)) return payload.view_id;
      if (!isUnsupportedRouteError(error)) throw error;

      const { permission, ...legacyPayload } = payload;

      // Older servers do not expose the structured endpoint. Fall back only
      // when every requested setting equals the binary endpoint's defaults;
      // otherwise it would silently discard the draft ACL.
      if (!isLosslessLegacyPermission(permission)) {
        Log.warn('[createSpace] structured /spaces endpoint unavailable and permission has no lossless legacy form', {
          workspaceId,
          visibility: permission.visibility,
        });
        throw error;
      }

      Log.warn('[createSpace] structured /spaces endpoint unavailable, falling back to legacy /space', {
        workspaceId,
      });

      return createSpace(workspaceId, {
        ...legacyPayload,
        space_permission: legacySpacePermission(permission.visibility),
      });
    }
  }

  const url = `/api/workspace/${workspaceId}/space`;
  const { client_generated_view_id: clientGeneratedViewId, ...requestPayload } = payload;

  try {
    const data = await executeAPIRequest<{ view_id: string }>(() =>
      getAxios()?.post<APIResponse<{ view_id: string }>>(url, requestPayload)
    );

    if (clientGeneratedViewId && payload.view_id) {
      assertClientGeneratedId('space', payload.view_id, data.view_id);
    }

    return data.view_id;
  } catch (error) {
    if (clientGeneratedViewId && payload.view_id && isAlreadyExistsError(error)) return payload.view_id;
    throw error;
  }
}

export async function createSpaceWithInitialPage(
  workspaceId: string,
  payload: CreateSpaceWithInitialPagePayload,
  activation?: PageCreationActivation
) {
  if (payload.permission) {
    // The atomic /v2/space endpoint accepts only the binary permission model;
    // it does not persist a structured ACL or a creator-owner row. Compose the
    // structured endpoints for every permission-aware draft so the requested
    // ownership contract is retained. This is compensating, not
    // server-transactional.
    const clientGeneratedViewId = payload.client_generated_view_id === true;
    const ownsSpaceId = payload.view_id === undefined || clientGeneratedViewId;
    const requestedSpaceId = payload.view_id ?? uuidv4();
    const { initial_page, ...spacePayload } = payload;
    let spaceId: string;

    try {
      activation?.assertCurrent?.();
      spaceId = await createSpace(workspaceId, {
        ...spacePayload,
        view_id: requestedSpaceId,
      });
    } catch (error) {
      activation?.assertCurrent?.();
      // A transport failure can happen after the server commits. Because the
      // client generated a fresh ID, a best-effort trash operation also covers
      // that ambiguous outcome without risking a caller-owned existing space.
      if (ownsSpaceId && mayHaveCommittedMutation(error)) {
        const cleanupSucceeded = await removePartiallyCreatedSpace(workspaceId, requestedSpaceId, true);

        throw withClientGeneratedCleanupOutcome(error, cleanupSucceeded);
      }

      throw error;
    }

    try {
      activation?.assertCurrent?.();
      const page = await addAppPage(workspaceId, spaceId, initial_page, activation);

      activation?.assertCurrent?.();

      return {
        space: { view_id: spaceId },
        page,
      };
    } catch (error) {
      // An atomic command may already be committed. Retain its parent and exact
      // journaled request so current-state hydration can finish on explicit retry.
      if (error instanceof AtomicCreationPendingError) throw error;
      activation?.assertCurrent?.();

      // The Create Space draft supplies fresh stable IDs for both resources.
      // If the initial-page response was lost, an AlreadyExists retry confirms
      // that the exact requested page was committed.
      if (clientGeneratedViewId && initial_page.view_id && isAlreadyExistsError(error)) {
        return {
          space: { view_id: spaceId },
          page: { view_id: initial_page.view_id },
        };
      }

      if (ownsSpaceId) {
        const cleanupSucceeded = await removePartiallyCreatedSpace(workspaceId, spaceId, true);

        throw withClientGeneratedCleanupOutcome(error, cleanupSucceeded);
      }

      throw error;
    }
  }

  const url = `/api/workspace/${workspaceId}/v2/space`;
  const {
    client_generated_view_id: clientGeneratedViewId,
    permission: _structuredPermission,
    space_permission: requestedLegacyPermission,
    ...legacyPayload
  } = payload;
  const requestPayload = {
    ...legacyPayload,
    space_permission: requestedLegacyPermission,
  };

  try {
    const result = await executeAPIRequest<CreateSpaceWithInitialPageResponse>(() =>
      getAxios()?.post<APIResponse<CreateSpaceWithInitialPageResponse>>(url, requestPayload)
    );

    if (clientGeneratedViewId && payload.view_id && payload.initial_page.view_id) {
      assertClientGeneratedId('space', payload.view_id, result.space.view_id);
      assertClientGeneratedId('page', payload.initial_page.view_id, result.page.view_id);
    }

    return result;
  } catch (error) {
    if (clientGeneratedViewId && payload.view_id && payload.initial_page.view_id && isAlreadyExistsError(error)) {
      return {
        space: { view_id: payload.view_id },
        page: { view_id: payload.initial_page.view_id },
      };
    }

    throw error;
  }
}

async function removePartiallyCreatedSpace(workspaceId: string, spaceId: string, permanently: boolean) {
  let absenceConfirmed = false;

  try {
    await moveToTrash(workspaceId, spaceId);
    absenceConfirmed = true;
  } catch (cleanupError) {
    if (isMissingOrDeletedResource(cleanupError)) {
      absenceConfirmed = true;
    } else {
      Log.error('[createSpaceWithInitialPage] Failed to clean up partially created structured space', {
        workspaceId,
        spaceId,
        cleanupError,
      });
    }
  }

  if (!permanently) return absenceConfirmed;

  try {
    await deleteTrash(workspaceId, spaceId);
    return true;
  } catch (cleanupError) {
    if (!isMissingOrDeletedResource(cleanupError)) {
      Log.error('[createSpaceWithInitialPage] Failed to permanently remove partially created structured space', {
        workspaceId,
        spaceId,
        cleanupError,
      });
    }

    // Once move-to-trash (or an already missing/deleted response) is
    // confirmed, the ID cannot remain as an active space. Permanent purge is
    // best-effort and must not make a later retry reuse a trashed tombstone.
    return absenceConfirmed;
  }
}

export async function updateSpace(workspaceId: string, payload: UpdateSpacePayload) {
  const url = `/api/workspace/${workspaceId}/space/${payload.view_id}`;
  const data = omit(payload, ['view_id', 'client_generated_view_id']);

  return executeAPIVoidRequest(() => getAxios()?.patch<APIResponse>(url, data));
}

/**
 * The server answers a new chart with RetryLater while it is still saving the database's last
 * change, as when a copied dashboard creates one view after another. Up to 11 s of waiting.
 */
const CHART_CREATION_RETRY = { attempts: 10, maxDelayMs: 2_000 };

export async function createDatabaseView(workspaceId: string, viewId: string, payload: CreateDatabaseViewPayload) {
  assertViewCreationOnline(payload.layout);
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}/database-view`;
  const request = {
    parent_view_id: payload.parent_view_id,
    prev_view_id: payload.prev_view_id,
    database_id: payload.database_id,
    layout: payload.layout,
    name: payload.name,
    embedded: payload.embedded ?? false,
  };

  Log.debug('[createDatabaseView]', { url, workspaceId, viewId, payload });

  if (payload.layout === ViewLayout.Chart) {
    // The hosted service refuses a new chart that has no id of the client's. The id also makes
    // a repeat safe, as it names the chart being created. A server that does not need one may
    // still pick its own, so use the id it returns.
    const chart = { ...request, view_id: uuidv4() };

    return executeRetryLaterRequest<CreateDatabaseViewResponse>(
      () => getAxios()?.post<APIResponse<CreateDatabaseViewResponse>>(url, chart),
      CHART_CREATION_RETRY
    );
  }

  return executeAPIRequest<CreateDatabaseViewResponse>(() =>
    getAxios()?.post<APIResponse<CreateDatabaseViewResponse>>(url, request)
  );
}

export async function upgradeDatabaseContainer(
  workspaceId: string,
  viewId: string
): Promise<UpgradeDatabaseContainerResponse> {
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}/upgrade-database-container`;

  return executeAPIRequest<UpgradeDatabaseContainerResponse>(() =>
    getAxios()?.post<APIResponse<UpgradeDatabaseContainerResponse>>(url)
  );
}

export async function getDatabaseContainerUpgradeStatus(
  workspaceId: string,
  viewId: string
): Promise<DatabaseContainerUpgradeStatusResponse> {
  const url = `/api/workspace/${workspaceId}/page-view/${viewId}/upgrade-database-container`;

  return executeAPIRequest<DatabaseContainerUpgradeStatusResponse>(() =>
    getAxios()?.get<APIResponse<DatabaseContainerUpgradeStatusResponse>>(url)
  );
}
