import { Role } from '@/application/types';
import { useUserWorkspaceInfoOptional } from '@/components/app/app.hooks';

/** The server never gives a guest the lists of groups and of a database's automations. */
export function useGuest(workspace?: string) {
  return useUserWorkspaceInfoOptional()?.workspaces.find((w) => w.id === workspace)?.role === Role.Guest;
}
