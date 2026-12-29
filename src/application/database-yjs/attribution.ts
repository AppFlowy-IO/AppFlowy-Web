import dayjs from 'dayjs';

import { User, YDatabaseRow, YjsDatabaseKey } from '@/application/types';
import { canonicalizeUserUid, UserUid } from '@/application/user-uid';

export type AttributionUid = UserUid;

/**
 * Display-only identity for rows created by the Cloud or local repeat worker.
 * Keep it out of the workspace roster, assignments and mentions.
 */
export const AUTOMATION_ATTRIBUTION = {
  uid: '9007199254740991',
  name: 'AppFlowy Automation',
  email: '',
  avatar_url: null,
} as const;

/** Name of a member by user id: undefined while it is not known, null where there is no member list to wait for. */
export type AttributionNameLookup = (uid: string) => string | null | undefined;

/** Resolve a canonical attribution UID without depending on a member for automated rows. */
export function attributionName(uid: string, lookup?: AttributionNameLookup): string | null | undefined {
  return uid === AUTOMATION_ATTRIBUTION.uid ? AUTOMATION_ATTRIBUTION.name : lookup?.(uid);
}

/**
 * Convert API and collab user IDs to the lossless primitive stored in rows.
 */
export function normalizeAttributionUid(uid: AttributionUid): string | null {
  return canonicalizeUserUid(uid);
}

/** Resolve only the exact actor UID supplied by the current profile response. */
export function resolveUserAttributionUid(
  user: Pick<User, 'uid' | 'attributionUid'> | null | undefined
): string | null {
  if (!user) return null;

  return normalizeAttributionUid(user.attributionUid);
}

/** Initialize immutable creator and current-editor metadata for a new row. */
export function initializeRowAttribution(row: YDatabaseRow, uid: AttributionUid): void {
  const actorUid = normalizeAttributionUid(uid);

  if (actorUid === null) return;

  row.set(YjsDatabaseKey.created_by, actorUid);
  row.set(YjsDatabaseKey.last_edited_by, actorUid);
}

/** Update the row's last-touch timestamp and editor in the caller's transaction. */
export function touchRowAttribution(
  row: YDatabaseRow,
  uid: AttributionUid,
  timestamp = String(dayjs().unix())
): void {
  row.set(YjsDatabaseKey.last_modified, timestamp);

  const actorUid = normalizeAttributionUid(uid);

  if (actorUid !== null) {
    row.set(YjsDatabaseKey.last_edited_by, actorUid);
  }
}
