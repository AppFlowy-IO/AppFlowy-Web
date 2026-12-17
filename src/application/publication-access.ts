import { Role, type Workspace } from '@/application/types';
import { isSameUserUid, type UserUid } from '@/application/user-uid';

// A Cloud error can have HTTP status 404 even when the route exists.
export function isMissingPublicationRoute(error: unknown): boolean {
  const failure = error as { sourceDomain?: string; httpStatus?: number } | null;

  return failure?.sourceDomain === 'http' && (failure.httpStatus === 404 || failure.httpStatus === 405);
}

export function isLegacyPublicationOwner(workspace: Workspace | undefined, uid: UserUid): boolean {
  if (!uid || (workspace?.role && workspace.role !== Role.Owner)) return false;
  return isSameUserUid(workspace?.owner?.uid, uid);
}
