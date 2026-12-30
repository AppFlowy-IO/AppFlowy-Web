import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { APP_EVENTS, ERROR_CODE } from '@/application/constants';
import { AccessService, WorkspaceService } from '@/application/services/domains';
import {
  AccessLevel,
  IPeopleWithAccessType,
  normalizeKnownLegacySpaceVisibility,
  ObjectPermission,
  Role,
  ShareAccessDetails,
  SpacePermissionResponse,
  SpacePermissionSettings,
  SpaceVisibility,
  WorkspaceGroupViewPermission,
} from '@/application/types';
import { findAncestors, findView } from '@/components/_shared/outline/utils';
import { useAppOutline, useCurrentWorkspaceId, useEventEmitter, useUserWorkspaceInfo } from '@/components/app/app.hooks';
import { resolveCurrentUserAccessLevel } from '@/components/app/share/shareAccessLevel';
import { resolveShareSectionType, ShareSectionType } from '@/components/app/share/shareSectionType';
import { useCurrentUser } from '@/components/main/app.hooks';
import { isUnsupportedRouteError } from '@/utils/errors';

const ACCESS_DETAILS_MAX_TRANSIENT_RETRIES = 1;
const ACCESS_DETAILS_DEFAULT_RETRY_MS = 300;
const ACCESS_DETAILS_MAX_RETRY_MS = 3_000;

const ACCESS_DETAILS_DENIED_CODES = new Set<number>([
  ERROR_CODE.RECORD_NOT_FOUND,
  ERROR_CODE.NOT_LOGGED_IN,
  ERROR_CODE.NOT_HAS_PERMISSION,
  ERROR_CODE.USER_UNAUTHORIZED,
  401,
  403,
  404,
]);

const ACCESS_DETAILS_TRANSIENT_CODES = new Set<number>([
  ERROR_CODE.RETRY_LATER,
  ERROR_CODE.SERVICE_TEMPORARY_UNAVAILABLE,
  ERROR_CODE.REQUEST_TIMEOUT,
  ERROR_CODE.TOO_MANY_REQUESTS,
]);

interface AccessDetailsError {
  code?: number;
  retryAfterSecs?: number;
}

export interface ShareAccessRefreshResult {
  effectiveGroups: WorkspaceGroupViewPermission[];
  directGroups: WorkspaceGroupViewPermission[];
  effectiveGroupsLoaded: boolean;
  directGroupsLoaded: boolean;
}

interface DirectGroupSnapshot {
  scopeKey: string;
  groups: WorkspaceGroupViewPermission[];
  loaded: boolean;
}

interface ShareAuthority {
  canShare?: boolean;
  canManageGroupAccess?: boolean;
  canManageFullAccess: boolean;
  generalAccessLevel?: AccessLevel | null;
}

function resolveStructuredGeneralAccessLevel(permission: SpacePermissionSettings): AccessLevel | null | undefined {
  const visibility = normalizeKnownLegacySpaceVisibility(permission.visibility);

  switch (visibility) {
    case SpaceVisibility.Public:
      return permission.member_default_access_level ?? AccessLevel.ReadAndWrite;
    case SpaceVisibility.Custom:
      // Older Custom-capable servers may omit this additive field. The PRD default is Can view;
      // an explicit null is distinct and means No access.
      return permission.everyone_else_access_level === undefined
        ? AccessLevel.ReadOnly
        : permission.everyone_else_access_level;
    case SpaceVisibility.Private:
      return null;
    default:
      return undefined;
  }
}

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

// Only pre-capability servers need this approximation for the Full Access menu.
// A failed space lookup (null) cannot establish legacy ownership.
function legacyCanManageFullAccess(
  permission: ObjectPermission | null | undefined,
  space: SpacePermissionResponse | null | undefined,
  workspaceRole: Role | undefined
) {
  if (space === null) return false;

  if (space) {
    const visibility = normalizeKnownLegacySpaceVisibility(space.permission.visibility);

    if (visibility === SpaceVisibility.Private || visibility === SpaceVisibility.Custom) {
      return space.can_manage_space === true;
    }
  }

  return workspaceRole === Role.Owner || permission?.object_creator === true || permission?.ancestor_creator === true;
}

function resolveShareAuthority(
  detail: ShareAccessDetails,
  space: SpacePermissionResponse | null | undefined,
  workspaceRole: Role | undefined
): ShareAuthority {
  const permission = detail.current_user_permission;
  const capabilities = detail.share_capabilities;
  const generalAccessLevel = space ? resolveStructuredGeneralAccessLevel(space.permission) : undefined;

  if (capabilities !== undefined) {
    const canShare = permission?.can_read === true && permission.can_share === true;

    return {
      canShare,
      canManageFullAccess: canShare && capabilities?.can_manage_full_access === true,
      canManageGroupAccess: canShare && capabilities?.can_manage_group_access === true,
      generalAccessLevel,
    };
  }

  const canShare =
    permission?.can_share === undefined ? undefined : permission.can_read !== false && permission.can_share === true;

  return {
    canShare,
    canManageFullAccess: canShare !== false && legacyCanManageFullAccess(permission, space, workspaceRole),
    generalAccessLevel,
  };
}

function parseAccessDetailsError(error: unknown): AccessDetailsError {
  if (typeof error !== 'object' || error === null) return {};

  const candidate = error as { code?: unknown; retryAfterSecs?: unknown };

  return {
    code: typeof candidate.code === 'number' ? candidate.code : undefined,
    retryAfterSecs: typeof candidate.retryAfterSecs === 'number' ? candidate.retryAfterSecs : undefined,
  };
}

function retryDelayMs(error: AccessDetailsError, retryIndex: number) {
  if (error.retryAfterSecs !== undefined) {
    return Math.min(error.retryAfterSecs * 1_000, ACCESS_DETAILS_MAX_RETRY_MS);
  }

  return Math.min(ACCESS_DETAILS_DEFAULT_RETRY_MS * 2 ** retryIndex, ACCESS_DETAILS_MAX_RETRY_MS);
}

function waitBeforeRetry(delayMs: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (delayMs <= 0) return Promise.resolve(true);

  return new Promise((resolve) => {
    let settled = false;

    function finish(shouldRetry: boolean) {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', handleAbort);
      resolve(shouldRetry);
    }

    function handleAbort() {
      finish(false);
    }

    const timeoutId = setTimeout(() => finish(true), delayMs);

    signal?.addEventListener('abort', handleAbort, { once: true });

    // Cover an abort racing with listener registration.
    if (signal?.aborted) handleAbort();
  });
}

export function useShareAccessDetails(viewId: string, opened: boolean) {
  const currentUser = useCurrentUser();
  const currentUserEmail = currentUser?.email;
  const currentWorkspaceId = useCurrentWorkspaceId();
  const eventEmitter = useEventEmitter();
  const userWorkspaceInfo = useUserWorkspaceInfo();
  const outline = useAppOutline();
  // A page can stay open while the active account or workspace changes.
  const scopeKey = JSON.stringify([currentWorkspaceId, viewId, currentUser?.uid, currentUserEmail]);
  const [people, setPeople] = useState<IPeopleWithAccessType[]>([]);
  const [groups, setGroups] = useState<WorkspaceGroupViewPermission[]>([]);
  const [directGroups, setDirectGroups] = useState<WorkspaceGroupViewPermission[]>([]);
  const [directGroupsLoaded, setDirectGroupsLoaded] = useState(false);
  const directGroupSnapshotRef = useRef<DirectGroupSnapshot>({ scopeKey, groups: [], loaded: false });
  const [isLoadingPeople, setIsLoadingPeople] = useState(false);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const hasCurrentDetails = loadedScope === scopeKey;
  const [currentUserPermission, setCurrentUserPermission] = useState<ObjectPermission | null>(null);
  const [shareAuthority, setShareAuthority] = useState<ShareAuthority>();
  const loadPeopleRequestSeq = useRef(0);
  const currentScopeKey = useRef(scopeKey);
  const pendingRevocations = useRef<{ scopeKey: string; emails: Map<string, number> }>({
    scopeKey,
    emails: new Map(),
  });
  const pendingGroupUpdates = useRef<{
    scopeKey: string;
    updates: Map<string, { accessLevel: AccessLevel | null; requestSeq: number }>;
  }>({
    scopeKey,
    updates: new Map(),
  });
  const viewAncestry = useMemo(() => findAncestors(outline || [], viewId), [outline, viewId]);
  // Outline snapshots replace objects after unrelated navigation updates.
  // Only ancestry and authority changes should restart these permission reads.
  const ancestorViewIdsKey = JSON.stringify(viewAncestry?.map((item) => item.view_id) || []);
  const ancestorViewIds = useMemo(() => JSON.parse(ancestorViewIdsKey) as string[], [ancestorViewIdsKey]);
  const hasAncestry = Boolean(viewAncestry?.length);
  const spaceId = viewAncestry?.find(
    (view) => (view.is_space === true || view.extra?.is_space === true) && !view.extra?.is_hidden_space
  )?.view_id;
  const hasPrivateAncestor = viewAncestry?.some((view) => view.is_private) ?? false;
  const workspaceRole = userWorkspaceInfo?.selectedWorkspace?.role;

  currentScopeKey.current = scopeKey;
  if (directGroupSnapshotRef.current.scopeKey !== scopeKey) {
    directGroupSnapshotRef.current = { scopeKey, groups: [], loaded: false };
  }

  const loadPeople = useCallback(
    async (signal?: AbortSignal, policyChanged = false) => {
      if (!currentWorkspaceId || !viewId || !currentUserEmail) {
        return;
      }

      // A change that ends after its page was left must not empty the list of the page open now.
      if (currentScopeKey.current !== scopeKey) return;

      const requestSeq = ++loadPeopleRequestSeq.current;

      // A restore can remove copied grants without an individual group mutation.
      // Even a failed refresh must not make the old grants editable again.
      if (policyChanged) {
        directGroupSnapshotRef.current = { scopeKey, groups: [], loaded: false };
        setDirectGroups([]);
        setDirectGroupsLoaded(false);
        setGroups([]);
      }

      // Space settings supply General access and the fallback for older servers.
      let settledDirectGroups: PromiseSettledResult<WorkspaceGroupViewPermission[]> | undefined;
      const directGroupsPromise = Promise.allSettled([AccessService.getSharedGroups(currentWorkspaceId, viewId)]).then(
        ([result]) => {
          settledDirectGroups = result;
          return result;
        }
      );
      const spacePermissionPromise = spaceId
        ? WorkspaceService.getSpacePermission(currentWorkspaceId, spaceId).catch((error) =>
            isUnsupportedRouteError(error) ? undefined : null
          )
        : Promise.resolve(hasAncestry && !hasPrivateAncestor ? undefined : null);

      setIsLoadingPeople(true);

      try {
        for (let retryIndex = 0; retryIndex <= ACCESS_DETAILS_MAX_TRANSIENT_RETRIES; retryIndex += 1) {
          try {
            const detail = await AccessService.getShareDetail(currentWorkspaceId, viewId, ancestorViewIds, signal);
            const authority = resolveShareAuthority(detail, await spacePermissionPromise, workspaceRole);
            const listedGroupIds = detail.groups && new Set(detail.groups.map((group) => group.group_id));
            const publishAccessDetails = (
              directGroupResult: PromiseSettledResult<WorkspaceGroupViewPermission[]> | undefined
            ) => {
              if (signal?.aborted || requestSeq !== loadPeopleRequestSeq.current) return;

              const previousDirectGroupSnapshot = directGroupSnapshotRef.current;
              const canReuseDirectGroupSnapshot =
                previousDirectGroupSnapshot.scopeKey === scopeKey && previousDirectGroupSnapshot.loaded;
              const directGroupSnapshot =
                directGroupResult?.status === 'fulfilled'
                  ? directGroupResult.value
                  : canReuseDirectGroupSnapshot
                  ? previousDirectGroupSnapshot.groups.filter(
                      (group) => !listedGroupIds || listedGroupIds.has(group.group_id)
                    )
                  : [];
              const hasLoadedDirectGroups = directGroupResult?.status === 'fulfilled';

              if (pendingRevocations.current.scopeKey !== scopeKey) {
                pendingRevocations.current = { scopeKey, emails: new Map() };
              }

              if (pendingGroupUpdates.current.scopeKey !== scopeKey) {
                pendingGroupUpdates.current = { scopeKey, updates: new Map() };
              }

              const revokedEmails = pendingRevocations.current.emails;
              const groupUpdates = pendingGroupUpdates.current.updates;
              const currentUserRevokedAt = revokedEmails.get(normalizeEmail(currentUserEmail));
              const currentUserWasRevoked = currentUserRevokedAt !== undefined && requestSeq <= currentUserRevokedAt;

              // Filter only requests that were already in flight when the revoke
              // completed. A later request starts after cache invalidation and is
              // authoritative, so it can also surface a legitimate re-share.
              const visiblePeople = detail.shared_with.filter((person) => {
                const revokedAtRequestSeq = revokedEmails.get(normalizeEmail(person.email));

                return revokedAtRequestSeq === undefined || requestSeq > revokedAtRequestSeq;
              });

              for (const [email, revokedAtRequestSeq] of revokedEmails) {
                if (requestSeq > revokedAtRequestSeq) revokedEmails.delete(email);
              }

              // Some deployments can omit direct rows from effective details. Keep
              // them visible, then let the effective response win for duplicate
              // group IDs, matching Desktop's direct/effective merge semantics.
              const effectiveGroupsById = new Map(directGroupSnapshot.map((group) => [group.group_id, group] as const));

              for (const group of detail.groups ?? []) {
                effectiveGroupsById.set(group.group_id, group);
              }

              const visibleGroups = Array.from(effectiveGroupsById.values()).reduce<WorkspaceGroupViewPermission[]>(
                (current, group) => {
                  const pendingUpdate = groupUpdates.get(group.group_id);

                  if (!pendingUpdate || requestSeq > pendingUpdate.requestSeq) {
                    current.push(group);
                  } else if (pendingUpdate.accessLevel !== null) {
                    current.push({ ...group, access_level: pendingUpdate.accessLevel });
                  }

                  return current;
                },
                []
              );

              for (const [groupId, pendingUpdate] of groupUpdates) {
                if (requestSeq > pendingUpdate.requestSeq) groupUpdates.delete(groupId);
              }

              setPeople(visiblePeople);
              setGroups(visibleGroups);
              if (hasLoadedDirectGroups) {
                directGroupSnapshotRef.current = { scopeKey, groups: directGroupSnapshot, loaded: true };
                setDirectGroups(directGroupSnapshot);
                setDirectGroupsLoaded(true);
              } else if (!canReuseDirectGroupSnapshot) {
                directGroupSnapshotRef.current = { scopeKey, groups: [], loaded: false };
                setDirectGroups([]);
                setDirectGroupsLoaded(false);
              } else {
                // A missing lookup cannot bring back groups omitted by newer details.
                // A policy change clears this snapshot entirely, even if the same
                // group appears again through an inherited grant.
                directGroupSnapshotRef.current = { scopeKey, groups: directGroupSnapshot, loaded: true };
                setDirectGroups(directGroupSnapshot);
                setDirectGroupsLoaded(directGroupResult !== undefined);
              }

              setCurrentUserPermission(currentUserWasRevoked ? null : detail.current_user_permission ?? null);
              setShareAuthority(currentUserWasRevoked ? undefined : authority);
              setLoadedScope(scopeKey);
              setIsLoadingPeople(false);
              return {
                effectiveGroups: visibleGroups,
                directGroups: directGroupSnapshot,
                effectiveGroupsLoaded: true,
                directGroupsLoaded:
                  hasLoadedDirectGroups ||
                  (directGroupResult !== undefined && canReuseDirectGroupSnapshot && previousDirectGroupSnapshot.loaded),
              } satisfies ShareAccessRefreshResult;
            };

            // Effective access is sufficient to show the roster. Direct grants
            // can use a slower legacy Folder lookup; only their edit controls
            // depend on that lookup. Keep the final refresh result complete for
            // callers confirming a mutation, without hiding the ready roster.
            if (!settledDirectGroups) publishAccessDetails(undefined);
            return publishAccessDetails(await directGroupsPromise);
          } catch (error) {
            if (signal?.aborted || requestSeq !== loadPeopleRequestSeq.current) return;

            const accessDetailsError = parseAccessDetailsError(error);

            if (accessDetailsError.code !== undefined && ACCESS_DETAILS_DENIED_CODES.has(accessDetailsError.code)) {
              pendingRevocations.current.emails.clear();
              pendingGroupUpdates.current = { scopeKey, updates: new Map() };
              setPeople([]);
              setGroups([]);
              directGroupSnapshotRef.current = { scopeKey, groups: [], loaded: false };
              setDirectGroups([]);
              setDirectGroupsLoaded(false);
              setCurrentUserPermission(null);
              setShareAuthority(undefined);
              setLoadedScope(scopeKey);
              return;
            }

            const canRetry =
              accessDetailsError.code !== undefined &&
              ACCESS_DETAILS_TRANSIENT_CODES.has(accessDetailsError.code) &&
              retryIndex < ACCESS_DETAILS_MAX_TRANSIENT_RETRIES;

            if (!canRetry) {
              // Keep the last confirmed list for transient and unknown failures.
              console.error(error);
              return;
            }

            const shouldRetry = await waitBeforeRetry(retryDelayMs(accessDetailsError, retryIndex), signal);

            if (!shouldRetry || requestSeq !== loadPeopleRequestSeq.current) return;
            AccessService.invalidateShareDetailCache(currentWorkspaceId);
          }
        }
      } finally {
        if (!signal?.aborted && requestSeq === loadPeopleRequestSeq.current) {
          setIsLoadingPeople(false);
        }
      }
    },
    [
      ancestorViewIds,
      currentUserEmail,
      currentWorkspaceId,
      hasAncestry,
      hasPrivateAncestor,
      scopeKey,
      spaceId,
      viewId,
      workspaceRole,
    ]
  );

  useEffect(() => {
    if (!opened) return;

    const controller = new AbortController();

    void loadPeople(controller.signal);
    return () => controller.abort();
  }, [loadPeople, opened]);

  useEffect(() => {
    if (!opened || !eventEmitter || !currentWorkspaceId) return;

    const controller = new AbortController();
    const handleShareViewsChanged = (payload?: { viewId?: string | null }) => {
      const changedViewId = payload?.viewId;

      // Sharing an ancestor can change effective access for this view. Payloads
      // without an ID are refreshed conservatively for older servers.
      if (changedViewId && changedViewId !== viewId && !ancestorViewIds.includes(changedViewId)) return;

      AccessService.invalidateShareDetailCache(currentWorkspaceId);
      void loadPeople(controller.signal);
    };

    const handlePermissionChanged = () => {
      // Group grants and membership changes use this broader notification, so
      // they cannot be safely filtered to a view from the event payload. The
      // always-mounted workspace layer invalidates access details and reloads
      // the outline synchronously; defer this panel-only row refresh until all
      // event listeners have observed the notification.
      queueMicrotask(() => {
        if (!controller.signal.aborted) void loadPeople(controller.signal);
      });
    };

    eventEmitter.on(APP_EVENTS.SHARE_VIEWS_CHANGED, handleShareViewsChanged);
    eventEmitter.on(APP_EVENTS.PERMISSION_CHANGED, handlePermissionChanged);
    return () => {
      controller.abort();
      eventEmitter.off(APP_EVENTS.SHARE_VIEWS_CHANGED, handleShareViewsChanged);
      eventEmitter.off(APP_EVENTS.PERMISSION_CHANGED, handlePermissionChanged);
    };
  }, [ancestorViewIds, currentWorkspaceId, eventEmitter, loadPeople, opened, viewId]);

  const removePersonFromAccessList = useCallback(
    (email: string) => {
      const normalizedEmail = normalizeEmail(email);

      if (pendingRevocations.current.scopeKey !== scopeKey) {
        pendingRevocations.current = { scopeKey, emails: new Map() };
      }

      pendingRevocations.current.emails.set(normalizedEmail, loadPeopleRequestSeq.current);
      setPeople((currentPeople) => currentPeople.filter((person) => normalizeEmail(person.email) !== normalizedEmail));

      if (normalizedEmail === normalizeEmail(currentUserEmail || '')) {
        setCurrentUserPermission(null);
        setShareAuthority(undefined);
      }
    },
    [currentUserEmail, scopeKey]
  );

  const updateGroupInAccessList = useCallback(
    (groupId: string, accessLevel: AccessLevel | null) => {
      if (pendingGroupUpdates.current.scopeKey !== scopeKey) {
        pendingGroupUpdates.current = { scopeKey, updates: new Map() };
      }

      pendingGroupUpdates.current.updates.set(groupId, {
        accessLevel,
        requestSeq: loadPeopleRequestSeq.current,
      });
      setGroups((currentGroups) => {
        if (accessLevel === null) {
          return currentGroups.filter((group) => group.group_id !== groupId);
        }

        return currentGroups.map((group) =>
          group.group_id === groupId ? { ...group, access_level: accessLevel } : group
        );
      });
      // The mutation response confirms the direct grant, so retain that
      // snapshot if a subsequent direct-grant refresh fails.
      const currentDirectSnapshot = directGroupSnapshotRef.current;
      const directSnapshotWasLoaded = currentDirectSnapshot.scopeKey === scopeKey && currentDirectSnapshot.loaded;
      const updatedDirectGroups =
        accessLevel === null
          ? currentDirectSnapshot.groups.filter((group) => group.group_id !== groupId)
          : currentDirectSnapshot.groups.map((group) =>
              group.group_id === groupId ? { ...group, access_level: accessLevel } : group
            );

      directGroupSnapshotRef.current = {
        scopeKey,
        groups: updatedDirectGroups,
        loaded: directSnapshotWasLoaded,
      };
      setDirectGroups(updatedDirectGroups);
      setDirectGroupsLoaded(directSnapshotWasLoaded);
    },
    [scopeKey]
  );

  const outlineView = useMemo(() => findView(outline || [], viewId), [outline, viewId]);
  const peopleForCurrentView = useMemo(() => (hasCurrentDetails ? people : []), [hasCurrentDetails, people]);
  const groupsForCurrentView = useMemo(() => (hasCurrentDetails ? groups : []), [groups, hasCurrentDetails]);
  const directGroupsForCurrentView = useMemo(
    () => (hasCurrentDetails ? directGroups : []),
    [directGroups, hasCurrentDetails]
  );
  const editableGroupIds = useMemo(() => {
    if (!directGroupsLoaded || !hasCurrentDetails) return new Set<string>();

    const effectiveAccessByGroupId = new Map(
      groupsForCurrentView.map((group) => [group.group_id, group.access_level] as const)
    );

    return new Set(
      directGroupsForCurrentView
        .filter((group) => effectiveAccessByGroupId.get(group.group_id) === group.access_level)
        .map((group) => group.group_id)
    );
  }, [directGroupsForCurrentView, directGroupsLoaded, groupsForCurrentView, hasCurrentDetails]);
  const currentUserPermissionForCurrentView = hasCurrentDetails ? currentUserPermission : null;
  const authority = hasCurrentDetails ? shareAuthority : undefined;
  const accessDetailsDenied = hasCurrentDetails && !authority;
  const canShare = authority ? authority.canShare : false;
  const currentUserAccessLevel = useMemo(() => {
    if (accessDetailsDenied) return undefined;

    return resolveCurrentUserAccessLevel({
      currentUserEmail,
      currentUserPermission: currentUserPermissionForCurrentView,
      outlineAccessLevel: outlineView?.access_level,
      sharedPeople: peopleForCurrentView,
    });
  }, [
    accessDetailsDenied,
    currentUserEmail,
    currentUserPermissionForCurrentView,
    outlineView?.access_level,
    peopleForCurrentView,
  ]);
  const sectionType = useMemo(() => {
    if (!authority) {
      return ShareSectionType.Unknown;
    }

    return resolveShareSectionType({
      outline: outline || [],
      viewId,
      sharedPeople: peopleForCurrentView,
      sharedGroups: groupsForCurrentView,
      workspaceMemberCount: userWorkspaceInfo?.selectedWorkspace?.memberCount,
    });
  }, [
    authority,
    outline,
    peopleForCurrentView,
    groupsForCurrentView,
    userWorkspaceInfo?.selectedWorkspace?.memberCount,
    viewId,
  ]);

  return {
    people: peopleForCurrentView,
    groups: groupsForCurrentView,
    editableGroupIds,
    isLoadingPeople,
    loadPeople,
    removePersonFromAccessList,
    updateGroupInAccessList,
    currentUserAccessLevel,
    hasFullAccess: canShare ?? (currentUserAccessLevel === AccessLevel.FullAccess),
    canShare,
    canManageFullAccess: authority?.canManageFullAccess === true,
    canManageGroupAccess: authority?.canManageGroupAccess,
    generalAccessLevel: authority?.generalAccessLevel,
    sectionType,
  };
}
