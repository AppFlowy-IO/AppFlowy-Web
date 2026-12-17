import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { db } from '@/application/db';
import { WorkspaceService } from '@/application/services/domains';
import { MentionablePerson } from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';
import { useCurrentWorkspaceIdOptional } from '@/components/app/app.hooks';
import { recordMentionRoster } from '@/components/editor/components/panels/mention-panel/mentionLocalIndex';

interface CacheEntry {
  users: MentionablePerson[];
  timestamp: number;
  /** Display-only profiles from IndexedDB, never a complete roster for formulas. */
  partial?: MentionablePerson[];
}

// Module-level in-memory cache: workspaceId -> CacheEntry
const cache = new Map<string, CacheEntry>();
const listeners = new Map<string, Set<() => void>>();
const diskLoads = new Map<string, Promise<void>>();
const refreshes = new Map<string, Promise<MentionablePerson[]>>();
const userIndexes = new WeakMap<readonly MentionablePerson[], ReadonlyMap<string, MentionablePerson>>();
const EMPTY_USERS: MentionablePerson[] = [];
const MEMORY_CACHE_TTL_MS = 30 * 1000; // 30 seconds for in-memory
const DISK_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes for IndexedDB
/**
 * When a workspace's full member list was last fetched (`saveToDisk`). The
 * viewer's own profile and profile change notifications put single rows in
 * the same table, so the rows alone never say that the list is complete.
 */
const MEMBER_LIST_SYNCED_AT_PREFIX = 'af_mentionable_users_synced_at:';

function readMemberListSyncedAt(workspaceId: string): number | null {
  try {
    const value = localStorage.getItem(`${MEMBER_LIST_SYNCED_AT_PREFIX}${workspaceId}`);
    const syncedAt = value === null ? NaN : Number(value);

    return Number.isFinite(syncedAt) ? syncedAt : null;
  } catch {
    return null;
  }
}

function writeMemberListSyncedAt(workspaceId: string, syncedAt: number): void {
  try {
    localStorage.setItem(`${MEMBER_LIST_SYNCED_AT_PREFIX}${workspaceId}`, String(syncedAt));
  } catch {
    // Without the stamp the next cold load refreshes from the API.
  }
}

/** Caches a member list in memory, and gives it to the mention picker's local candidates. */
function cacheUsers(workspaceId: string, users: MentionablePerson[], fresh = true): void {
  if (fresh) {
    cache.set(workspaceId, { users, timestamp: Date.now() });
    recordMentionRoster(workspaceId, users);
  } else {
    const previous = cache.get(workspaceId);

    cache.set(workspaceId, { users: previous?.users ?? EMPTY_USERS, timestamp: 0, partial: users });
  }

  listeners.get(workspaceId)?.forEach((notify) => notify());
}

function isMemoryCacheValid(entry: CacheEntry | undefined): entry is CacheEntry {
  if (!entry || entry.partial) return false;
  return Date.now() - entry.timestamp < MEMORY_CACHE_TTL_MS;
}

function needsDiskRead(workspaceId: string) {
  return !refreshes.has(workspaceId) && !isMemoryCacheValid(cache.get(workspaceId));
}

// Check the required actor only against cached data. An API response
// without that actor is final for this request, including for late readers.
function cachedRoster(workspaceId: string, requiredUid?: string | null) {
  const cached = cache.get(workspaceId);

  if (refreshes.has(workspaceId) || !isMemoryCacheValid(cached)) return;
  if (requiredUid && !getMentionableUserIndex(cached.users).has(requiredUid)) return;
  return cached.users;
}

/**
 * The last member list loaded for a workspace, however old. For one-off reads
 * outside React (e.g. keeping member names when a formula is converted).
 */
export function peekMentionableUsers(workspaceId: string | undefined): readonly MentionablePerson[] {
  return (workspaceId && cache.get(workspaceId)?.users) || EMPTY_USERS;
}

/** Await names before persisting a derived value; a cold cache is not an empty member list. */
export async function loadMentionableUsers(workspaceId: string | undefined): Promise<readonly MentionablePerson[]> {
  if (!workspaceId) throw new Error('A workspace is required to resolve formula member names');
  if (needsDiskRead(workspaceId)) await loadFromDiskDeduplicated(workspaceId);

  return cachedRoster(workspaceId) ?? refreshFromApi(workspaceId);
}

/** Build one lossless UID index per shared member-list snapshot. */
export function getMentionableUserIndex(
  users: readonly MentionablePerson[]
): ReadonlyMap<string, MentionablePerson> {
  const cached = userIndexes.get(users);

  if (cached) return cached;

  const index = new Map<string, MentionablePerson>();

  users.forEach((user) => {
    const uid = canonicalizeUserUid(user.uid);

    if (uid !== null) index.set(uid, user);
  });
  userIndexes.set(users, index);

  return index;
}

/**
 * Load mentionable users from IndexedDB (workspace_member_profiles table).
 * Returns the users if any exist for this workspace, fresh while the full
 * list was fetched within the TTL (a table holding only the viewer's own
 * profile is not a member list: a newly joined member would stay unknown
 * until the TTL ran out), otherwise empty array.
 */
async function loadFromDisk(workspaceId: string): Promise<{ users: MentionablePerson[]; fresh: boolean }> {
  try {
    const profiles = await db.workspace_member_profiles
      .where('workspace_id')
      .equals(workspaceId)
      .toArray();

    if (profiles.length === 0) {
      return { users: [], fresh: false };
    }

    const syncedAt = readMemberListSyncedAt(workspaceId);
    // Profiles cached before attribution fields were introduced do not have
    // the numeric uid needed to resolve created_by/last_edited_by values.
    const users = profiles.map((profile) => {
      const uid = canonicalizeUserUid(profile.uid);

      return uid === null ? profile : { ...profile, uid };
    });
    const hasAttributionIdentifiers = users.every((profile) => canonicalizeUserUid(profile.uid) !== null);
    const fresh = hasAttributionIdentifiers && syncedAt !== null && Date.now() - syncedAt < DISK_CACHE_TTL_MS;

    return { users, fresh };
  } catch (error) {
    console.error('Failed to load mentionable users from disk:', error);
    return { users: [], fresh: false };
  }
}

function loadFromDiskDeduplicated(workspaceId: string) {
  let load = diskLoads.get(workspaceId);

  if (!load) {
    const before = cache.get(workspaceId);

    load = loadFromDisk(workspaceId).then(({ users, fresh }) => {
      // A forced refresh can finish while an earlier IndexedDB read is pending.
      if (cache.get(workspaceId) !== before || refreshes.has(workspaceId)) return;
      if (users.length) cacheUsers(workspaceId, users, fresh);
    });
    diskLoads.set(workspaceId, load);
    void load.finally(() => {
      if (diskLoads.get(workspaceId) === load) diskLoads.delete(workspaceId);
    });
  }

  return load;
}

/**
 * Persist mentionable users to IndexedDB.
 */
async function saveToDisk(workspaceId: string, users: MentionablePerson[]): Promise<void> {
  try {
    const now = Date.now();
    const records = users.map((user) => ({
      ...user,
      workspace_id: workspaceId,
      user_uuid: user.person_id,
      updated_at: now,
    }));

    // Delete stale entries for this workspace before writing fresh data
    await db.workspace_member_profiles.where('workspace_id').equals(workspaceId).delete();
    await db.workspace_member_profiles.bulkPut(records);
    writeMemberListSyncedAt(workspaceId, now);
  } catch (error) {
    console.error('Failed to save mentionable users to disk:', error);
  }
}

function refreshFromApi(workspaceId: string): Promise<MentionablePerson[]> {
  const pending = refreshes.get(workspaceId);

  if (pending) return pending;

  const refresh: Promise<MentionablePerson[]> = WorkspaceService.getMentionableUsers(workspaceId)
    .then((users) => {
      cacheUsers(workspaceId, users);
      // The request and its persistence are shared by every mounted cell.
      void saveToDisk(workspaceId, users);
      return users;
    })
    .finally(() => {
      if (refreshes.get(workspaceId) === refresh) refreshes.delete(workspaceId);
    });

  refreshes.set(workspaceId, refresh);
  return refresh;
}

export function useMentionableUsers(enabled = true, requiredUid?: string | null) {
  const workspaceId = useCurrentWorkspaceIdOptional();
  const workspaceIdRef = useRef(workspaceId);

  workspaceIdRef.current = workspaceId;

  const subscribe = useCallback((notify: () => void) => {
    if (!workspaceId || !enabled) return () => undefined;
    const readers = listeners.get(workspaceId) ?? new Set<() => void>();

    listeners.set(workspaceId, readers);
    readers.add(notify);
    return () => {
      readers.delete(notify);
      if (!readers.size) listeners.delete(workspaceId);
    };
  }, [workspaceId, enabled]);
  const getSnapshot = () => workspaceId ? cache.get(workspaceId) : undefined;
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const [loadingWorkspace, setLoadingWorkspace] = useState<string>();
  const users = useMemo(() => {
    if (snapshot?.partial) return snapshot.partial;
    return isMemoryCacheValid(snapshot) ? snapshot.users : EMPTY_USERS;
  }, [snapshot]);

  const fetchUsers = useCallback(async (forceRefresh = false) => {
    if (!workspaceId || (!forceRefresh && cachedRoster(workspaceId, requiredUid))) return;

    setLoadingWorkspace(workspaceId);
    try {
      if (!forceRefresh && needsDiskRead(workspaceId)) {
        await loadFromDiskDeduplicated(workspaceId);
        if (workspaceIdRef.current !== workspaceId || cachedRoster(workspaceId, requiredUid)) return;
      }

      await refreshFromApi(workspaceId);
    } catch (error) {
      if (workspaceIdRef.current === workspaceId) {
        console.error('Failed to fetch mentionable users:', error);
      }
    } finally {
      setLoadingWorkspace((loading) => loading === workspaceId ? undefined : loading);
    }
  }, [workspaceId, requiredUid]);

  const invalidateCache = useCallback(() => {
    if (workspaceId && cache.delete(workspaceId)) listeners.get(workspaceId)?.forEach((notify) => notify());
  }, [workspaceId]);

  return {
    users,
    loading: !!workspaceId && loadingWorkspace === workspaceId,
    fetchUsers,
    invalidateCache,
  };
}

export function useMentionableUsersWithAutoFetch(shouldFetch: boolean, requiredUid?: string | null) {
  const { users, loading, fetchUsers } = useMentionableUsers(shouldFetch, requiredUid);
  const usersByUid = useMemo(() => getMentionableUserIndex(users), [users]);

  useEffect(() => {
    if (shouldFetch) void fetchUsers();
  }, [shouldFetch, fetchUsers]);

  return { users, usersByUid, loading };
}
