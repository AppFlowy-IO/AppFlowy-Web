import { useMayKnowVerification } from '@/application/page-verification/capability';
import { useVerification, verificationStore } from '@/application/page-verification/store';
import { usePublishContext } from '@/application/publish';
import { useCurrentWorkspaceIdOptional } from '@/components/app/app.hooks';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';

/** The verification of a page for the person who is signed in. Published pages and older servers have none. */
export function usePageVerification(targetId?: string, pageWorkspaceId?: string) {
  const currentWorkspaceId = useCurrentWorkspaceIdOptional();
  const workspaceId = pageWorkspaceId ?? currentWorkspaceId;
  const userId = useAuthenticatedUserIdOptional();
  const published = usePublishContext();
  const mayKnow = useMayKnowVerification();
  const store = mayKnow && !published && workspaceId && userId ? verificationStore(workspaceId, userId) : undefined;
  const { data } = useVerification(store, targetId);

  return { store, workspaceId, userId, data };
}
