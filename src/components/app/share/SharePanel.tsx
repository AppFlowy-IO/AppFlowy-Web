import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  AccessLevel,
  IPeopleWithAccessType,
  MentionablePerson,
  Role,
  WorkspaceGroupViewPermission,
} from '@/application/types';
import { isSameUserUid } from '@/application/user-uid';
import { notify } from '@/components/_shared/notify';
import { useLoadMentionableUsers, useGetSubscriptions, useUserWorkspaceInfo } from '@/components/app/app.hooks';
import { useIsOfficialHosted } from '@/components/app/hooks/useServerInfo';
import { useWorkspaceSubscriptionPlan } from '@/components/app/hooks/useWorkspaceSubscriptionPlan';
import { CopyLink } from '@/components/app/share/CopyLink';
import { GeneralAccess } from '@/components/app/share/GeneralAccess';
import { InviteGuest } from '@/components/app/share/InviteGuest';
import { PagePermissions, usePageSharingSettings } from '@/components/app/share/PagePermissions';
import { PeopleWithAccess } from '@/components/app/share/PeopleWithAccess';
import { ShareSectionType } from '@/components/app/share/shareSectionType';
import { UpgradeBanner } from '@/components/app/share/UpgradeBanner';
import { useCurrentUser } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';

import type { ShareAccessRefreshResult } from './useShareAccessDetails';

function SharePanel({
  viewId,
  shareUrl,
  people,
  groups,
  editableGroupIds,
  isLoadingPeople,
  onPeopleChange,
  onPersonRemoved,
  updateGroupInAccessList,
  hasFullAccess,
  canManageFullAccess,
  canManageGroupAccess: serverCanManageGroupAccess,
  disablePersonAccessChanges,
  currentUserAccessLevel,
  generalAccessLevel,
  sectionType,
}: {
  viewId: string;
  shareUrl?: string;
  people: IPeopleWithAccessType[];
  groups: WorkspaceGroupViewPermission[];
  editableGroupIds: ReadonlySet<string>;
  isLoadingPeople: boolean;
  onPeopleChange: (policyChanged?: boolean) => Promise<ShareAccessRefreshResult | void>;
  onPersonRemoved: (email: string) => void;
  updateGroupInAccessList: (groupId: string, accessLevel: AccessLevel | null) => void;
  hasFullAccess: boolean;
  canManageFullAccess: boolean;
  canManageGroupAccess?: boolean;
  disablePersonAccessChanges: boolean;
  currentUserAccessLevel?: AccessLevel;
  generalAccessLevel?: AccessLevel | null;
  sectionType: ShareSectionType;
}) {
  const { t } = useTranslation();
  const userWorkspaceInfo = useUserWorkspaceInfo();
  const currentUser = useCurrentUser();
  const selectedWorkspace = userWorkspaceInfo?.selectedWorkspace;
  const role = selectedWorkspace?.role;
  const loadMentionableUsers = useLoadMentionableUsers();
  const [mentionable, setMentionable] = useState<MentionablePerson[]>([]);
  const [isLoadingMentionable, setIsLoadingMentionable] = useState(false);
  const [mentionableError, setMentionableError] = useState<string | null>(null);
  const isOwner = role === Role.Owner || isSameUserUid(selectedWorkspace?.owner?.uid, currentUser?.uid);
  const isMember = role === Role.Member;
  const showInviteControls =
    !disablePersonAccessChanges &&
    (hasFullAccess || (currentUserAccessLevel !== undefined && currentUserAccessLevel !== AccessLevel.ReadOnly));
  // Only older servers require the workspace role fallback.
  const canManageGroupAccess =
    !disablePersonAccessChanges && hasFullAccess && (serverCanManageGroupAccess ?? (isOwner || isMember));

  const workspaceId = selectedWorkspace?.id;
  const { settings, failed, showGeneralAccess, refresh: refreshPolicy } = usePageSharingSettings(
    workspaceId, viewId, isLoadingPeople
  );
  const spaceDefaultsBlocked = settings?.space_defaults_blocked;
  const sharingSection = spaceDefaultsBlocked ? ShareSectionType.Shared : sectionType;

  // Load mentionable users
  const loadMentionableData = useCallback(async () => {
    if (!showInviteControls || !loadMentionableUsers) return;

    setIsLoadingMentionable(true);
    setMentionableError(null);

    try {
      const res = await loadMentionableUsers();

      if (res) {
        setMentionable(res);
      }
    } catch (error) {
      setMentionableError(error instanceof Error ? error.message : 'Failed to load users');
      console.error(error);
    } finally {
      setIsLoadingMentionable(false);
    }
  }, [loadMentionableUsers, showInviteControls]);

  // Load mentionable data on component mount
  useEffect(() => {
    if (!showInviteControls) return;

    void loadMentionableData();
  }, [loadMentionableData, showInviteControls]);

  // Refresh people list after invite or other changes
  const refreshPeople = useCallback(async (policyChanged = false) => {
    // Invites and group exceptions advance the version used to confirm a policy change.
    refreshPolicy();
    const [, accessResult] = await Promise.allSettled([loadMentionableData(), onPeopleChange(policyChanged)]);

    if (accessResult.status === 'rejected') {
      const error = accessResult.reason;

      notify.error(error instanceof Error ? error.message : String(error));
      return undefined;
    }

    return accessResult.value;
  }, [onPeopleChange, loadMentionableData, refreshPolicy]);

  const getSubscriptions = useGetSubscriptions();

  const isHosted = useIsOfficialHosted();
  const { activeSubscriptionPlan } = useWorkspaceSubscriptionPlan({
    getSubscriptions,
    workspaceId: selectedWorkspace?.id,
    enabled: showInviteControls && (isOwner || isMember),
  });

  return (
    <div className='flex flex-col items-start gap-1 self-stretch py-4'>
      <div className='flex flex-col items-start self-stretch px-2'>
        {failed && (
          <div role='alert' className='flex w-full items-center justify-between gap-2 px-2 text-sm'>
            <span>{t('pageSharing.loadFailed')}</span>
            <Button size='sm' variant='link' onClick={refreshPolicy}>
              {t('landingPage.error.retry')}
            </Button>
          </div>
        )}
        <PagePermissions
          key={JSON.stringify([workspaceId, viewId])}
          workspaceId={workspaceId}
          viewId={viewId}
          settings={disablePersonAccessChanges ? undefined : settings}
          unavailable={failed || !showGeneralAccess}
          onChanged={async () => {
            await refreshPeople(true);
          }}
        >
          {showInviteControls && (
            <>
              <InviteGuest
                viewId={viewId}
                sharedPeople={people}
                sharedGroups={groups}
                isLoadingPeople={isLoadingPeople}
                mentionable={mentionable}
                isLoadingMentionable={isLoadingMentionable}
                mentionableError={mentionableError}
                onInviteSuccess={async () => {
                  await refreshPeople();
                }}
                hasFullAccess={hasFullAccess}
                canGrantFullAccess={canManageFullAccess}
                canManageGroupAccess={canManageGroupAccess}
                isWorkspaceOwner={isOwner}
              />
              {isHosted && <UpgradeBanner activeSubscriptionPlan={activeSubscriptionPlan} />}
            </>
          )}
          <PeopleWithAccess
            viewId={viewId}
            people={people}
            groups={groups}
            editableGroupIds={editableGroupIds}
            isLoading={isLoadingPeople}
            onPeopleChange={refreshPeople}
            onPersonRemoved={onPersonRemoved}
            updateGroupInAccessList={updateGroupInAccessList}
            hasFullAccess={hasFullAccess}
            canManageGroupAccess={canManageGroupAccess}
            canManageFullAccess={canManageFullAccess}
            canGrantFullAccess={canManageFullAccess}
            // Listing a group's members is a workspace-owner capability on the server.
            canExploreGroupMembers={isOwner}
            disablePersonAccessChanges={disablePersonAccessChanges}
            sectionType={sharingSection}
          />
          {showGeneralAccess && (
            <GeneralAccess sectionType={sharingSection} accessLevel={spaceDefaultsBlocked ? null : generalAccessLevel} />
          )}
        </PagePermissions>
        <CopyLink url={shareUrl} />
      </div>
    </div>
  );
}

export default SharePanel;
