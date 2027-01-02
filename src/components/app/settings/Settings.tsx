import Dialog from '@mui/material/Dialog';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';

import {
  isMeetingSettingsUnsupported,
  subscribeMeetingSettingsSupport,
} from '@/application/integrations/meeting-settings';
import { isLegacyPublicationOwner } from '@/application/publication-access';
import { getMcpServerStatus } from '@/application/services/domains/mcp';
import { Role, SettingMenuItem } from '@/application/types';
import { useCurrentWorkspaceId, useIsOfficialHosted, useUserWorkspaceInfo } from '@/components/app/app.hooks';
import { useServerInfoState } from '@/components/app/hooks/useServerInfo';
import { AccountAppPanel } from '@/components/app/settings/AccountAppPanel';
import { ManageDataPanel } from '@/components/app/settings/ManageDataPanel';
import { useMcpPendingRequestCount } from '@/components/app/settings/mcp/pendingRequestCount';
import { MembersPanel } from '@/components/app/settings/MembersPanel';
import { ProfilePanel } from '@/components/app/settings/ProfilePanel';
import SettingMenu from '@/components/app/settings/SettingMenu';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { useMcpConfiguration } from '@/components/mcp/useMcpConfiguration';
import { Progress } from '@/components/ui/progress';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { canManageWorkspaceBilling } from '@/utils/subscription';

const PublishManage = lazy(() => import('@/components/app/publish-manage/PublishManage'));
const MeetingNotesPanel = lazy(() => import('@/components/app/settings/MeetingNotesPanel'));
const ConnectionsPanel = lazy(() =>
  import('@/components/app/settings/ConnectionsPanel').then((module) => ({ default: module.ConnectionsPanel }))
);
const PlanPanel = lazy(() =>
  import('@/components/app/settings/PlanPanel').then((module) => ({ default: module.PlanPanel }))
);
const BillingPanel = lazy(() =>
  import('@/components/app/settings/BillingPanel').then((module) => ({ default: module.BillingPanel }))
);
const McpPanel = lazy(() => import('@/components/app/settings/mcp/McpPanel'));

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  onRequestOpen?: () => void;
}

export function SettingsDialog({ open, onClose, onRequestOpen }: SettingsDialogProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useSearchParams();
  const workspaceId = useCurrentWorkspaceId();
  const userWorkspaceInfo = useUserWorkspaceInfo();
  const currentUser = useCurrentUserOptional();
  const isOfficialHosted = useIsOfficialHosted();
  // The app's auth layer runs the server-info loop this reads.
  const serverInfo = useServerInfoState();
  const mcpConfiguration = useMcpConfiguration();
  const mcpStatus = getMcpServerStatus(serverInfo);
  const [selectedItem, setSelectedItem] = useState<SettingMenuItem>(SettingMenuItem.ACCOUNT);

  const currentWorkspace = useMemo(
    () => userWorkspaceInfo?.workspaces.find((workspace) => workspace.id === workspaceId),
    [userWorkspaceInfo?.workspaces, workspaceId]
  );
  // PublishManage checks the server's page and site permissions before enabling edits.
  const waitingForWorkspace = !userWorkspaceInfo;
  const showSites =
    userWorkspaceInfo?.selectedWorkspace?.id === workspaceId &&
    (currentWorkspace?.role === Role.Owner ||
      currentWorkspace?.role === Role.Member ||
      isLegacyPublicationOwner(currentWorkspace, currentUser?.uid));
  const settingsUnsupported = useSyncExternalStore(subscribeMeetingSettingsSupport, isMeetingSettingsUnsupported);
  const meetingScope = JSON.stringify([getCloudBaseURL(), workspaceId, userWorkspaceInfo?.userId]);
  const [editingScope, setEditingScope] = useState<string>();
  const checkingMeetings = serverInfo.status === 'loading' || serverInfo.status === 'unavailable';
  const editingMeetings = open && selectedItem === SettingMenuItem.MEETING_NOTES;
  const showMeetings =
    !settingsUnsupported &&
    (currentWorkspace?.role === Role.Owner || currentWorkspace?.role === Role.Member) &&
    (checkingMeetings
      ? editingMeetings && editingScope === meetingScope
      : serverInfo.info?.enable_meeting === true && serverInfo.info.ai_enabled !== false);

  // Never open settings from an unknown capability, but keep an existing draft
  // mounted for this server, account and workspace during transient failures.
  useEffect(() => {
    setEditingScope(editingMeetings && showMeetings ? meetingScope : undefined);
  }, [editingMeetings, showMeetings, meetingScope]);

  // Billing exists only on the official cloud, and only the owner can change a workspace's plan.
  const showBilling = canManageWorkspaceBilling(currentWorkspace, currentUser?.uid, isOfficialHosted);
  const mcpBaseUrl = mcpConfiguration.status === 'configured' ? mcpConfiguration.baseUrl : undefined;
  const hasMcpEndpoint = mcpBaseUrl !== undefined;
  // A disabled deployment can still list and disconnect existing connections.
  const showAiApps = mcpStatus === 'license_required' || (mcpStatus !== undefined && hasMcpEndpoint);
  const aiAppsMissing = !showAiApps && (serverInfo.status === 'available' || serverInfo.status === 'unsupported');
  // Owners see how many AI app approval requests are waiting.
  const aiAppsPendingRequests = useMcpPendingRequestCount(
    workspaceId,
    open && hasMcpEndpoint && mcpStatus === 'enabled' && currentWorkspace?.role === Role.Owner
  );

  useEffect(() => {
    if (selectedItem === SettingMenuItem.MEETING_NOTES && !showMeetings && !checkingMeetings) {
      setSelectedItem(SettingMenuItem.ACCOUNT);
    }
  }, [selectedItem, checkingMeetings, showMeetings]);

  useEffect(() => {
    if (!showSites && selectedItem === SettingMenuItem.SITES) setSelectedItem(SettingMenuItem.ACCOUNT);
  }, [selectedItem, showSites]);

  useEffect(() => {
    if (!showBilling && (selectedItem === SettingMenuItem.PLAN || selectedItem === SettingMenuItem.BILLING)) {
      setSelectedItem(SettingMenuItem.ACCOUNT);
    }
  }, [selectedItem, showBilling]);

  useEffect(() => {
    // While server-info loads, a `?setting=AI_APPS` deep link waits for the answer.
    if (aiAppsMissing && selectedItem === SettingMenuItem.AI_APPS) {
      setSelectedItem(SettingMenuItem.ACCOUNT);
    }
  }, [selectedItem, aiAppsMissing]);

  useEffect(() => {
    const item = search.get('setting');

    if (item === SettingMenuItem.SITES && waitingForWorkspace) return;
    if (item) {
      const requested = Object.values(SettingMenuItem).find((value) => value === item) ?? SettingMenuItem.ACCOUNT;

      const unavailable =
        (requested === SettingMenuItem.AI_APPS && aiAppsMissing) || (requested === SettingMenuItem.SITES && !showSites);

      setSelectedItem(unavailable ? SettingMenuItem.ACCOUNT : requested);
      onRequestOpen?.();
      setSearch((prev) => {
        prev.delete('setting');
        return prev;
      });
    }
  }, [search, setSearch, onRequestOpen, aiAppsMissing, showSites, waitingForWorkspace]);

  const handleImport = useCallback(() => {
    // Reuse the workspace importer after closing Settings so only one dialog owns focus.
    onClose();
    setSearch((prev) => {
      const next = new URLSearchParams(prev);

      next.set('action', 'import');
      next.set('source', 'appflowy');
      return next;
    });
  }, [onClose, setSearch]);

  return (
    <Dialog
      classes={{
        paper: 'w-[1120px] h-[760px] max-w-[96vw] max-h-[92vh] flex flex-row overflow-hidden bg-surface-primary',
      }}
      open={open}
      onClose={onClose}
      PaperProps={{ 'data-testid': 'settings-dialog' }}
    >
      <SettingMenu
        onSelectItem={setSelectedItem}
        selectedItem={selectedItem}
        showBilling={showBilling}
        showAiApps={showAiApps}
        showMeetings={showMeetings}
        showSites={showSites}
        aiAppsPendingRequests={aiAppsPendingRequests}
      />
      <div className='flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'>
        {selectedItem === SettingMenuItem.ACCOUNT && <AccountAppPanel />}
        {selectedItem === SettingMenuItem.PROFILE && <ProfilePanel />}
        {selectedItem === SettingMenuItem.MEMBERS && <MembersPanel />}
        {selectedItem === SettingMenuItem.MANAGE_DATA && <ManageDataPanel onImport={handleImport} />}
        {open && showSites && selectedItem === SettingMenuItem.SITES && (
          <Suspense fallback={<PanelFallback label={t('settings.sites.title')} />}>
            <div className='appflowy-scroller flex-1 overflow-y-auto px-8 py-6'>
              <PublishManage onClose={onClose} />
            </div>
          </Suspense>
        )}
        {editingMeetings && showMeetings && workspaceId && (
          <Suspense fallback={<Progress variant='primary' />}>
            <MeetingNotesPanel
              key={meetingScope}
              workspaceId={workspaceId}
              paused={checkingMeetings}
              isOwner={currentWorkspace?.role === Role.Owner}
            />
          </Suspense>
        )}
        {open && selectedItem === SettingMenuItem.CONNECTIONS && workspaceId && (
          <Suspense
            fallback={
              <div
                role='status'
                aria-label={t('settings.connections.loading')}
                className='flex h-full items-center justify-center'
              >
                <Progress variant='primary' />
              </div>
            }
          >
            <ConnectionsPanel key={workspaceId} workspaceId={workspaceId} />
          </Suspense>
        )}
        {open &&
          selectedItem === SettingMenuItem.AI_APPS &&
          workspaceId &&
          !aiAppsMissing &&
          (showAiApps ? (
            <Suspense fallback={<PanelFallback label={t('settings.mcp.loading')} />}>
              <McpPanel
                key={`${workspaceId}:${mcpStatus}:${mcpBaseUrl ?? ''}`}
                workspaceId={workspaceId}
                serverStatus={mcpStatus}
                hasMcpEndpoint={hasMcpEndpoint}
                onOpenConnections={() => setSelectedItem(SettingMenuItem.CONNECTIONS)}
              />
            </Suspense>
          ) : (
            <PanelFallback label={t('settings.mcp.loading')} />
          ))}
        {open && showBilling && selectedItem === SettingMenuItem.PLAN && workspaceId && (
          <Suspense fallback={<PanelFallback label={t('settings.planPage.title')} />}>
            <PlanPanel key={workspaceId} workspaceId={workspaceId} />
          </Suspense>
        )}
        {open && showBilling && selectedItem === SettingMenuItem.BILLING && workspaceId && (
          <Suspense fallback={<PanelFallback label={t('settings.billingPage.title')} />}>
            <BillingPanel key={workspaceId} workspaceId={workspaceId} />
          </Suspense>
        )}
      </div>
    </Dialog>
  );
}

function PanelFallback({ label }: { label: string }) {
  return (
    <div role='status' aria-label={label} className='flex h-full items-center justify-center'>
      <Progress variant='primary' />
    </div>
  );
}

export default SettingsDialog;
