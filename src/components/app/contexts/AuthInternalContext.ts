import { createContext, useContext } from 'react';

import { UserWorkspaceInfo } from '@/application/types';
import type { AppError } from '@/application/utils/error-utils';

/**
 * Authentication layer context.
 *
 * **Provider:** `AppAuthLayer` (outermost app layer)
 *
 * **Provider hierarchy:**
 * ```
 * AFConfigContext (root)            ← login state, currentUser
 *   └─ AppAuthLayer                ← provides THIS context
 *       └─ ConditionalWorkspaceLayers
 *           └─ AppSyncLayer        ← websocket sync
 *               └─ AppBusinessLayer ← provides Navigation/Outline/Operations/Sync contexts
 * ```
 *
 * Contains workspace-level auth state derived from `AFConfigContext`.
 * Available as soon as AppProvider mounts; does NOT depend on WebSocket
 * being connected.
 *
 * **Hooks:** `useCurrentWorkspaceId`, `useCurrentWorkspaceIdOptional`,
 *            `useUserWorkspaceInfo`, `usePageHistoryEnabled`, `useIsOfficialHosted`
 */
export interface AuthInternalContextType {
  /** All workspace info for the current user, including workspace list and selected workspace. */
  userWorkspaceInfo?: UserWorkspaceInfo;
  /** The ID of the currently active workspace. Derived from `userWorkspaceInfo.selectedWorkspace.id`. */
  currentWorkspaceId?: string;
  /** Whether the user is currently authenticated. */
  isAuthenticated: boolean;
  /** Whether page history (version snapshots) is enabled for the current workspace plan. */
  enablePageHistory?: boolean;
  /** Requires preview, checkpoint-required restore jobs, and restore synchronization support. */
  enableDatabaseHistory?: boolean;
  /** Server capabilities are known, including a legacy server with no server-info endpoint. */
  databaseHistoryCapabilityLoaded?: boolean;
  /** Whether server-backed AI features are enabled for this deployment/workspace. */
  aiEnabled?: boolean;
  /** Maximum raw Yjs update accepted by the realtime WebSocket lane. */
  maxUpdateBytes?: number;
  /** Maximum raw Yjs update accepted by the opt-in HTTP slow lane. */
  maxSlowSyncUpdateBytes?: number;
  /**
   * Whether the server-info request that owns the sync limits succeeded.
   * `false` is distinct from an older server successfully omitting the
   * optional limit fields.
   */
  syncLimitsLoaded?: boolean;
  /** Server explicitly advertises transport UpdateAck responses. */
  supportsRealtimeUpdateAck?: boolean;
  /** Switch the active workspace. Triggers full data reload. */
  onChangeWorkspace: (workspaceId: string) => Promise<void>;
  /** Error from loading workspace info — allows consumers to show error/retry UI. */
  workspaceInfoError?: AppError;
  /** Retry loading workspace info after a failure. */
  retryLoadWorkspaceInfo?: () => Promise<UserWorkspaceInfo | undefined>;
  /**
   * Force-refresh the workspace list. Call after mutations that change it
   * (rename/delete/leave a workspace, membership changes) so consumers of
   * `userWorkspaceInfo` don't keep a stale snapshot.
   */
  refreshUserWorkspaceInfo?: () => Promise<UserWorkspaceInfo | undefined>;
}

export const AuthInternalContext = createContext<AuthInternalContextType | null>(null);

// Hook to access auth internal context
export function useAuthInternal() {
  const context = useContext(AuthInternalContext);

  if (!context) {
    throw new Error('useAuthInternal must be used within an AuthInternalProvider');
  }

  return context;
}
