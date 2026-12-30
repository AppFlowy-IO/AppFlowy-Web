import { WEB_LIVE_MEETINGS_ENABLED } from '@/application/integrations/meeting-start';
import { Role } from '@/application/types';
import { useAIEnabled, useCurrentWorkspaceId, useUserWorkspaceInfo } from '@/components/app/app.hooks';
import { useMeetingEnabled } from '@/components/app/hooks/useMeetingEnabled';

export function useMeetingsAccess() {
  const workspaceId = useCurrentWorkspaceId();
  const { selectedWorkspace, userId } = useUserWorkspaceInfo() ?? {};
  const enabled = useMeetingEnabled();
  const ai = useAIEnabled();
  const member = selectedWorkspace?.role === Role.Owner || selectedWorkspace?.role === Role.Member;
  const ready = !!workspaceId && selectedWorkspace?.id === workspaceId && !!userId;

  const eligible = ready && member && WEB_LIVE_MEETINGS_ENABLED && ai;

  return { workspaceId, userId, ready, eligible, available: eligible && enabled };
}
