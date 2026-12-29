import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AccessLevel, IPeopleWithAccessType } from '@/application/types';
import { ReactComponent as ArrowDownIcon } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as CommentIcon } from '@/assets/icons/titlebar_comment.svg';
import { ReactComponent as CrownIcon } from '@/assets/icons/crown.svg';
import { ReactComponent as EditIcon } from '@/assets/icons/edit.svg';
import { ReactComponent as ViewIcon } from '@/assets/icons/show.svg';
import { notify } from '@/components/_shared/notify';
import { RemoveAccessConfirmDialog } from '@/components/app/share/RemoveAccessConfirmDialog';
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
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { usePagePermissions } from './PagePermissions';

interface AccessLevelDropdownProps {
  person: IPeopleWithAccessType;
  canModify: boolean;
  currentUserHasFullAccess: boolean;
  currentUserCanGrantFullAccess?: boolean;
  disabledReason?: string;
  isYou: boolean;
  onAccessLevelChange: (email: string, accessLevel: AccessLevel) => Promise<void>;
  onRemoveAccess: (email: string) => Promise<void>;
}

export function AccessLevelDropdown({
  person,
  canModify,
  currentUserHasFullAccess,
  currentUserCanGrantFullAccess = false,
  disabledReason,
  isYou,
  onAccessLevelChange,
  onRemoveAccess,
}: AccessLevelDropdownProps) {
  const { t } = useTranslation();
  const sharing = usePagePermissions();
  const inherited = sharing?.direct && !person.pending_invitation && !sharing.direct.emails.includes(person.email.toLowerCase());
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const [showRemoveDialog, setShowRemoveDialog] = useState(false);

  const getAccessLevelText = (accessLevel?: AccessLevel) => {
    switch (accessLevel) {
      case AccessLevel.FullAccess:
        return t('shareAction.fullAccess');
      case AccessLevel.ReadAndWrite:
        return t('shareAction.readAndWrite');
      case AccessLevel.ReadAndComment:
        return t('shareAction.canComment');
      case AccessLevel.ReadOnly:
        return t('shareAction.readOnly');
      default:
        return t('shareAction.readOnly');
    }
  };

  const changeInherited = useCallback((level: AccessLevel | null) => {
    if (!inherited) return false;
    setOpen(false);
    if (level !== person.access_level) {
      sharing.edit({ target: { email: person.email }, access_level: level }, person.name || person.email);
    }

    return true;
  }, [inherited, sharing, person.access_level, person.email, person.name]);

  const handleRemoveAccess = useCallback(async () => {
    if (changeInherited(null)) return;
    setLoading('remove');
    try {
      await onRemoveAccess(person.email);
      setOpen(false);
      setShowRemoveDialog(false);
      notify.success(t('shareAction.removeAccessSuccess', { email: person.email }));
    } catch (error) {
      notify.error(t('shareAction.removeAccessError'));
    } finally {
      setLoading(null);
    }
  }, [changeInherited, onRemoveAccess, person.email, t]);

  const renderRemoveAccess = useCallback(() => {
    return (
      <DropdownMenuItem
        variant={inherited ? 'default' : 'destructive'}
        disabled={loading === 'remove'}
        onSelect={(e) => {
          e.preventDefault();
          if (isYou) {
            setShowRemoveDialog(true);
          } else {
            void handleRemoveAccess();
          }
        }}
      >
        {inherited ? t('pageSharing.noAccess') : t('shareAction.removeAccess')}
        {loading === 'remove' && <Progress variant='primary' />}
      </DropdownMenuItem>
    );
  }, [loading, isYou, inherited, handleRemoveAccess, t]);

  if (!canModify || disabledReason) {
    const accessLabel = (
      <div
        aria-disabled={disabledReason ? true : undefined}
        className={cn(
          'mr-2 flex min-w-fit items-center justify-center whitespace-nowrap px-3 py-1.5 text-sm text-text-secondary',
          disabledReason && 'cursor-not-allowed'
        )}
        data-testid={disabledReason ? 'access-level-change-disabled' : undefined}
        tabIndex={disabledReason ? 0 : undefined}
      >
        {getAccessLevelText(person.access_level)}
      </div>
    );

    if (!disabledReason) return accessLabel;

    return (
      <Tooltip disableHoverableContent>
        <TooltipTrigger asChild>{accessLabel}</TooltipTrigger>
        <TooltipContent side='top'>{disabledReason}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button title={inherited ? sharing.source : undefined} variant='ghost' className='flex items-center justify-center gap-1.5' disabled={!canModify}>
            {getAccessLevelText(person.access_level)}
            <ArrowDownIcon className='text-icon-secondary' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          {currentUserHasFullAccess && !isYou && (
            <>
              <DropdownMenuItem
                disabled={loading === 'view'}
                onSelect={async (e) => {
                  e.preventDefault();
                  if (changeInherited(AccessLevel.ReadOnly)) return;
                  setLoading('view');
                  try {
                    await onAccessLevelChange(person.email, AccessLevel.ReadOnly);
                    setOpen(false);
                    notify.success(t('shareAction.changeAccessSuccess', { email: person.email }));
                  } catch (error) {
                    notify.error(t('shareAction.changeAccessError'));
                  } finally {
                    setLoading(null);
                  }
                }}
              >
                <div className='flex items-center gap-2'>
                  <ViewIcon />
                  <div className='flex flex-col'>
                    <div className='text-sm text-text-primary'>{t('shareAction.canView')}</div>
                    <div className='text-xs text-text-tertiary'>{t('shareAction.canViewDescription')}</div>
                  </div>
                </div>
                {!loading && person.access_level === AccessLevel.ReadOnly && <DropdownMenuItemTick />}
                {loading === 'view' && <Progress variant='primary' />}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={loading === 'comment'}
                onSelect={async (e) => {
                  e.preventDefault();
                  if (changeInherited(AccessLevel.ReadAndComment)) return;
                  setLoading('comment');
                  try {
                    await onAccessLevelChange(person.email, AccessLevel.ReadAndComment);
                    setOpen(false);
                    notify.success(t('shareAction.changeAccessSuccess', { email: person.email }));
                  } catch (error) {
                    notify.error(t('shareAction.changeAccessError'));
                  } finally {
                    setLoading(null);
                  }
                }}
              >
                <div className='flex items-center gap-2'>
                  <CommentIcon />
                  <div className='flex flex-col'>
                    <div className='text-sm text-text-primary'>{t('shareAction.canComment')}</div>
                    <div className='text-xs text-text-tertiary'>{t('shareAction.canCommentDescription')}</div>
                  </div>
                </div>
                {!loading && person.access_level === AccessLevel.ReadAndComment && <DropdownMenuItemTick />}
                {loading === 'comment' && <Progress variant='primary' />}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={loading === 'edit'}
                onSelect={async (e) => {
                  e.preventDefault();
                  if (changeInherited(AccessLevel.ReadAndWrite)) return;
                  setLoading('edit');
                  try {
                    await onAccessLevelChange(person.email, AccessLevel.ReadAndWrite);
                    setOpen(false);
                    notify.success(t('shareAction.changeAccessSuccess', { email: person.email }));
                  } catch (error) {
                    notify.error(t('shareAction.changeAccessError'));
                  } finally {
                    setLoading(null);
                  }
                }}
              >
                <div className='flex items-center gap-2'>
                  <EditIcon />
                  <div className='flex flex-col'>
                    <div className='text-sm text-text-primary'>{t('shareAction.canEdit')}</div>
                    <div className='text-xs text-text-tertiary'>{t('shareAction.canEditDescription')}</div>
                  </div>
                </div>
                {!loading && person.access_level === AccessLevel.ReadAndWrite && <DropdownMenuItemTick />}
                {loading === 'edit' && <Progress variant='primary' />}
              </DropdownMenuItem>
              {currentUserCanGrantFullAccess && (
                <DropdownMenuItem
                  disabled={loading === 'full'}
                  onSelect={async (e) => {
                    e.preventDefault();
                    if (changeInherited(AccessLevel.FullAccess)) return;
                    setLoading('full');
                    try {
                      await onAccessLevelChange(person.email, AccessLevel.FullAccess);
                      setOpen(false);
                      notify.success(t('shareAction.changeAccessSuccess', { email: person.email }));
                    } catch (error) {
                      notify.error(t('shareAction.changeAccessError'));
                    } finally {
                      setLoading(null);
                    }
                  }}
                >
                  <div className='flex items-center gap-2'>
                    <CrownIcon />
                    <div className='flex flex-col'>
                      <div className='text-sm text-text-primary'>{t('shareAction.fullAccess')}</div>
                      <div className='text-xs text-text-tertiary'>{t('shareAction.fullAccessDescription')}</div>
                    </div>
                  </div>
                  {!loading && person.access_level === AccessLevel.FullAccess && <DropdownMenuItemTick />}
                  {loading === 'full' && <Progress variant='primary' />}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {renderRemoveAccess()}
            </>
          )}
          {isYou && renderRemoveAccess()}
        </DropdownMenuContent>
      </DropdownMenu>

      <RemoveAccessConfirmDialog
        open={showRemoveDialog}
        onOpenChange={setShowRemoveDialog}
        onConfirm={handleRemoveAccess}
        loading={loading === 'remove'}
      />
    </>
  );
}
