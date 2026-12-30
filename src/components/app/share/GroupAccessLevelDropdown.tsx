import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AccessLevel, WorkspaceGroupViewPermission } from '@/application/types';
import { ReactComponent as ArrowDownIcon } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as CrownIcon } from '@/assets/icons/crown.svg';
import { ReactComponent as EditIcon } from '@/assets/icons/edit.svg';
import { ReactComponent as ViewIcon } from '@/assets/icons/show.svg';
import { ReactComponent as CommentIcon } from '@/assets/icons/titlebar_comment.svg';
import { notify } from '@/components/_shared/notify';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemTick,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';

import { usePagePermissions } from './PagePermissions';

interface GroupAccessLevelDropdownProps {
  group: WorkspaceGroupViewPermission;
  canModify: boolean;
  currentUserHasFullAccess: boolean;
  canManageFullAccess: boolean;
  onAccessLevelChange: (groupId: string, accessLevel: AccessLevel) => Promise<AccessLevel | null | undefined>;
  onRemoveAccess: (groupId: string, inheritedSpaceId?: string) => Promise<AccessLevel | null | undefined>;
}

export function GroupAccessLevelDropdown({
  group,
  canModify,
  currentUserHasFullAccess,
  canManageFullAccess,
  onAccessLevelChange,
  onRemoveAccess,
}: GroupAccessLevelDropdownProps) {
  const { t } = useTranslation();
  const sharing = usePagePermissions();
  const inherited = sharing?.direct && !sharing.direct.group_ids.includes(group.group_id);
  const legacySpaceGrant = !inherited && group.inherited_space_id;
  const source = inherited ? sharing.source : group.inherited_space_id ? t('pageSharing.spaceSource') : undefined;
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const mutationPendingRef = useRef(false);

  const getAccessLevelText = (accessLevel?: AccessLevel) => {
    switch (accessLevel) {
      case AccessLevel.FullAccess:
        return t('shareAction.fullAccess');
      case AccessLevel.ReadAndWrite:
        return t('shareAction.readAndWrite');
      case AccessLevel.ReadAndComment:
        return t('shareAction.canComment');
      case AccessLevel.ReadOnly:
      default:
        return t('shareAction.readOnly');
    }
  };

  const changeAccess = useCallback(
    async (loadingKey: string, accessLevel: AccessLevel) => {
      if (mutationPendingRef.current || (accessLevel === AccessLevel.FullAccess && !canManageFullAccess)) return;

      if (inherited) {
        setOpen(false);
        if (accessLevel !== group.access_level) {
          sharing.edit({ target: { group_id: group.group_id }, access_level: accessLevel }, group.name);
        }

        return;
      }

      mutationPendingRef.current = true;
      setLoading(loadingKey);
      try {
        const effectiveAccessLevel = await onAccessLevelChange(group.group_id, accessLevel);

        setOpen(false);
        if (effectiveAccessLevel !== undefined && effectiveAccessLevel !== accessLevel) {
          notify.error(t('shareAction.groupAccessInheritedStronger', { group: group.name }));
        } else {
          notify.success(t('shareAction.changeGroupAccessSuccess', { group: group.name }));
        }
      } catch (error) {
        notify.error(t('shareAction.changeAccessError'));
      } finally {
        mutationPendingRef.current = false;
        setLoading(null);
      }
    },
    [canManageFullAccess, inherited, sharing, group.access_level, group.group_id, group.name, onAccessLevelChange, t]
  );

  const handleRemoveAccess = useCallback(async () => {
    if (mutationPendingRef.current || (group.access_level === AccessLevel.FullAccess && !canManageFullAccess)) return;

    if (inherited) {
      setOpen(false);
      sharing.edit({ target: { group_id: group.group_id }, access_level: null }, group.name);
      return;
    }

    mutationPendingRef.current = true;
    setLoading('remove');
    try {
      const effectiveAccessLevel = await onRemoveAccess(group.group_id, group.inherited_space_id);

      setOpen(false);
      if (effectiveAccessLevel !== undefined && effectiveAccessLevel !== null) {
        notify.error(t('shareAction.groupAccessStillInherited', { group: group.name }));
      } else {
        notify.success(t('shareAction.removeGroupAccessSuccess', { group: group.name }));
      }
    } catch (error) {
      notify.error(t('shareAction.removeAccessError'));
    } finally {
      mutationPendingRef.current = false;
      setLoading(null);
    }
  }, [canManageFullAccess, inherited, sharing, group.access_level, group.group_id, group.inherited_space_id, group.name, onRemoveAccess, t]);

  if (!canModify || (group.access_level === AccessLevel.FullAccess && !canManageFullAccess)) {
    return (
      <div title={source} className='mr-2 flex min-w-fit items-center justify-center whitespace-nowrap px-3 py-1.5 text-sm text-text-secondary'>
        {getAccessLevelText(group.access_level)}
      </div>
    );
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant='ghost'
          className='flex items-center justify-center gap-1.5'
          title={source}
        >
          {getAccessLevelText(group.access_level)}
          <ArrowDownIcon className='text-icon-secondary' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end'>
        {currentUserHasFullAccess && !legacySpaceGrant && (
          <>
            <DropdownMenuItem
              disabled={loading !== null}
              onSelect={(e) => {
                e.preventDefault();
                void changeAccess('view', AccessLevel.ReadOnly);
              }}
            >
              <div className='flex items-center gap-2'>
                <ViewIcon />
                <div className='flex flex-col'>
                  <div className='text-sm text-text-primary'>{t('shareAction.canView')}</div>
                  <div className='text-xs text-text-tertiary'>{t('shareAction.canViewDescription')}</div>
                </div>
              </div>
              {!loading && group.access_level === AccessLevel.ReadOnly && <DropdownMenuItemTick />}
              {loading === 'view' && <Progress variant='primary' />}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={loading !== null}
              onSelect={(e) => {
                e.preventDefault();
                void changeAccess('comment', AccessLevel.ReadAndComment);
              }}
            >
              <div className='flex items-center gap-2'>
                <CommentIcon />
                <div className='flex flex-col'>
                  <div className='text-sm text-text-primary'>{t('shareAction.canComment')}</div>
                  <div className='text-xs text-text-tertiary'>{t('shareAction.canCommentDescription')}</div>
                </div>
              </div>
              {!loading && group.access_level === AccessLevel.ReadAndComment && <DropdownMenuItemTick />}
              {loading === 'comment' && <Progress variant='primary' />}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={loading !== null}
              onSelect={(e) => {
                e.preventDefault();
                void changeAccess('edit', AccessLevel.ReadAndWrite);
              }}
            >
              <div className='flex items-center gap-2'>
                <EditIcon />
                <div className='flex flex-col'>
                  <div className='text-sm text-text-primary'>{t('shareAction.canEdit')}</div>
                  <div className='text-xs text-text-tertiary'>{t('shareAction.canEditDescription')}</div>
                </div>
              </div>
              {!loading && group.access_level === AccessLevel.ReadAndWrite && <DropdownMenuItemTick />}
              {loading === 'edit' && <Progress variant='primary' />}
            </DropdownMenuItem>
            {canManageFullAccess && (
              <DropdownMenuItem
                disabled={loading !== null}
                onSelect={(e) => {
                  e.preventDefault();
                  void changeAccess('full', AccessLevel.FullAccess);
                }}
              >
                <div className='flex items-center gap-2'>
                  <CrownIcon />
                  <div className='flex flex-col'>
                    <div className='text-sm text-text-primary'>{t('shareAction.fullAccess')}</div>
                    <div className='text-xs text-text-tertiary'>{t('shareAction.fullAccessDescription')}</div>
                  </div>
                </div>
                {!loading && group.access_level === AccessLevel.FullAccess && <DropdownMenuItemTick />}
                {loading === 'full' && <Progress variant='primary' />}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        {currentUserHasFullAccess && (
          <DropdownMenuItem
            variant={inherited ? 'default' : 'destructive'}
            disabled={loading !== null}
            onSelect={(e) => {
              e.preventDefault();
              void handleRemoveAccess();
            }}
          >
            {inherited
              ? t('pageSharing.noAccess')
              : legacySpaceGrant
              ? t('shareAction.removeSpaceGroupFromPage')
              : t('shareAction.removeAccess')}
            {loading === 'remove' && <Progress variant='primary' />}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
