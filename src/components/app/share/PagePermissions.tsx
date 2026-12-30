import { createContext, ReactNode, useContext, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ERROR_CODE } from '@/application/constants';
import { AccessService } from '@/application/services/domains';
import { AccessLevel, InheritedPermissionChange, PageSharingSettings } from '@/application/types';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { notify } from '@/components/_shared/notify';
import { RAW_INTERPOLATION } from '@/components/mcp/rawInterpolation';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { isAPIErrorCode, isUnsupportedRouteError } from '@/utils/errors';

interface Props {
  children: ReactNode;
  workspaceId?: string;
  viewId: string;
  settings?: PageSharingSettings;
  unavailable: boolean;
  onChanged: () => Promise<void>;
}

function UnlinkIcon({ className }: { className: string }) {
  return (
    <svg aria-hidden='true' className={className} viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.7' strokeLinecap='round' strokeLinejoin='round'>
      <path d='M12 21v-7L3.5 5.5M3.5 11V5.5H9M12 14l8.5-8.5M15 5.5h5.5V11' />
    </svg>
  );
}

function AccessPreview({ changes }: { changes: NonNullable<PageSharingSettings['changes']> }) {
  const { t } = useTranslation();
  const label = (level: AccessLevel | null) => {
    switch (level) {
      case AccessLevel.FullAccess:
        return t('shareAction.fullAccess');
      case AccessLevel.ReadAndWrite:
        return t('shareAction.canEdit');
      case AccessLevel.ReadAndComment:
        return t('shareAction.canViewAndComment');
      case AccessLevel.ReadOnly:
        return t('shareAction.canView');
      default:
        return t('pageSharing.noAccess');
    }
  };

  return (
    <div className='max-h-44 overflow-y-auto text-sm' data-testid='page-sharing-preview' tabIndex={0}>
      {changes.length === 0 && <p>{t('pageSharing.noChanges')}</p>}
      {changes.map(({ name, email, before, after }) => (
        <div key={email} className='flex flex-col border-b border-border-primary py-1'>
          <span className='truncate' title={email}>
            {name || email}
          </span>
          <span className='text-xs text-text-secondary'>
            {before === null
              ? t('pageSharing.gains')
              : after === null
              ? t('pageSharing.loses')
              : t('pageSharing.changes')}
            {' · '}
            {label(before)} → {label(after)}
          </span>
        </div>
      ))}
    </div>
  );
}

type Review =
  | { mode: 'inherit'; version: string; changes: NonNullable<PageSharingSettings['changes']> }
  | { mode: 'restricted'; version: string }
  | { mode: 'change'; version: string; change: InheritedPermissionChange; name: string };

interface SharingActions {
  unavailable: boolean;
  source?: string;
  direct?: PageSharingSettings['direct_grants'];
  edit: (change: InheritedPermissionChange, name: string) => void;
  restrict?: () => void;
}

const SharingContext = createContext<SharingActions | null>(null);

export function usePagePermissions() {
  return useContext(SharingContext);
}

// Keep the version the user saw when choosing a row or reviewing a restore.
// A refresh while the dialog is open must never authorize a different snapshot.
export function PagePermissions({ children, workspaceId, viewId, settings, unavailable, onChanged }: Props) {
  const { t } = useTranslation();
  const [review, setReview] = useState<Review | null>(null);
  const [pending, setPending] = useState(false);
  const linked = settings?.mode === 'inherit';
  const parent = settings?.parent_name || t('pageSharing.parent');
  const canEdit = linked && settings.can_manage && !pending;
  const actions: SharingActions = {
    unavailable: unavailable || pending,
    source: linked ? t('pageSharing.inheritFrom', { parent, ...RAW_INTERPOLATION }) : undefined,
    direct: linked && settings.can_manage ? settings.direct_grants : undefined,
    edit: (change, name) => {
      if (canEdit) setReview({ mode: 'change', version: settings.version, change, name });
    },
    restrict: canEdit ? () => setReview({ mode: 'restricted', version: settings.version }) : undefined,
  };

  const restore = async () => {
    if (!workspaceId || pending) return;
    setPending(true);
    try {
      const preview = await AccessService.getPageSharingSettings(workspaceId, viewId, true);

      if (!preview.changes) throw new Error('Missing permission preview');
      setReview({ mode: 'inherit', version: preview.version, changes: preview.changes });
    } catch {
      notify.error(t('pageSharing.loadFailed'));
    } finally {
      setPending(false);
    }
  };

  const confirm = async () => {
    if (!workspaceId || !settings?.can_manage || !review || pending) return;
    setPending(true);
    try {
      await AccessService.updatePageSharingSettings(
        workspaceId,
        viewId,
        review.mode,
        review.version,
        review.mode === 'change' ? review.change : undefined
      );
    } catch {
      notify.error(t('pageSharing.failed'));
    } finally {
      setReview(null);
      setPending(false);
      await onChanged();
    }
  };

  return (
    <SharingContext.Provider value={actions}>
      {settings && (!linked || settings.has_exceptions) && (
        <div className='w-full px-2 py-1' data-testid='page-sharing-policy'>
          <div className='flex items-start gap-2 rounded-300 bg-fill-content-hover px-2 py-1.5 text-sm text-text-secondary'>
            <UnlinkIcon className='mt-0.5 h-4 w-4 shrink-0' />
            <span className='line-clamp-2 min-w-0 flex-1 break-words' title={linked ? undefined : parent}>
              {linked ? t('pageSharing.exceptions') : t('pageSharing.unlinked', { parent, ...RAW_INTERPOLATION })}
            </span>
            {settings.can_manage && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    className='-my-0.5'
                    size='icon-sm'
                    variant='ghost'
                    aria-label={t('moreAction.moreOptions')}
                    disabled={pending}
                  >
                    <MoreIcon className='h-4 w-4' />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='end' className='min-w-0'>
                  <DropdownMenuItem onSelect={() => void restore()}>{t('pageSharing.restore')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
      )}
      {children}
      {review && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open && !pending) setReview(null);
          }}
        >
          <AlertDialogContent className='max-h-[90vh] overflow-y-auto p-5 sm:max-w-[340px]'>
            <AlertDialogHeader className='min-w-0 items-center sm:text-center'>
              <UnlinkIcon className='mb-1 h-6 w-6 text-icon-secondary' />
              <AlertDialogTitle className='max-w-full break-words text-base leading-snug'>
                {review.mode === 'inherit'
                  ? t('pageSharing.restore')
                  : review.mode === 'restricted'
                  ? t('pageSharing.restricted')
                  : review.change.access_level === null
                  ? t('pageSharing.removeTitle', { name: review.name, ...RAW_INTERPOLATION })
                  : t('pageSharing.changeTitle', { name: review.name, ...RAW_INTERPOLATION })}
              </AlertDialogTitle>
              <AlertDialogDescription className='max-w-full break-words text-sm text-text-secondary'>
                {review.mode === 'inherit' ? t('pageSharing.restoreHint') : (
                  <>
                    {review.mode === 'restricted' && t('pageSharing.restrictedHint') + ' '}
                    {t('pageSharing.unlinkHint', { parent, ...RAW_INTERPOLATION })}
                  </>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {review.mode === 'inherit' && <AccessPreview changes={review.changes} />}
            <AlertDialogFooter className='flex-col sm:flex-col'>
              <Button
                variant={review.mode === 'inherit' ? 'default' : 'destructive'}
                className='w-full'
                onClick={() => void confirm()}
                disabled={pending || !settings?.can_manage}
              >
                {review.mode === 'inherit' ? t('pageSharing.confirmRestore') : t('pageSharing.confirm')}
              </Button>
              <AlertDialogCancel className='w-full' disabled={pending}>
                {t('pageSharing.cancel')}
              </AlertDialogCancel>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </SharingContext.Provider>
  );
}

export function usePageSharingSettings(workspaceId: string | undefined, viewId: string, loading: boolean) {
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<{
    scope: string;
    state: 'ready' | 'unsupported' | 'failed';
    settings?: PageSharingSettings;
  }>();
  const scope = JSON.stringify([workspaceId, viewId, reload]);
  const current = result?.scope === scope ? result : undefined;
  const available = Boolean(AccessService?.getPageSharingSettings);
  // Resolve a new page immediately. Refresh an existing policy once roster
  // updates settle, so repeated share notifications cannot starve the first read.
  const waitForRoster = loading && Boolean(current);

  useEffect(() => {
    if (waitForRoster || !workspaceId || !available) return;
    let active = true;

    // Only an absent route, or a space or database row that has no parent to
    // inherit from, permits the legacy space fallback. A failed read cannot
    // establish whether this page still inherits the space audience.
    void AccessService.getPageSharingSettings(workspaceId, viewId)
      .then((settings) => {
        if (active) setResult({ scope, settings, state: 'ready' });
      })
      .catch((error: unknown) => {
        const unsupported = isUnsupportedRouteError(error) || isAPIErrorCode(error, ERROR_CODE.INVALID_REQUEST);

        if (active) setResult({ scope, state: unsupported ? 'unsupported' : 'failed' });
      });
    return () => {
      active = false;
    };
  }, [workspaceId, viewId, waitForRoster, scope, available]);

  const refresh = useCallback(() => setReload((value) => value + 1), []);

  return {
    settings: current?.settings,
    failed: current?.state === 'failed',
    showGeneralAccess: !available || current?.state === 'unsupported' || current?.state === 'ready',
    refresh,
  };
}
