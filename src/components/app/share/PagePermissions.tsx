import { createContext, ReactNode, useContext, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AccessService } from '@/application/services/domains';
import { AccessLevel, InheritedPermissionChange, PageSharingSettings } from '@/application/types';
import { ReactComponent as LockIcon } from '@/assets/icons/lock.svg';
import { notify } from '@/components/_shared/notify';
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
import { isUnsupportedRouteError } from '@/utils/errors';

interface Props {
  children: ReactNode;
  workspaceId?: string;
  viewId: string;
  settings?: PageSharingSettings;
  unavailable: boolean;
  onChanged: () => Promise<void>;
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
    <div className='max-h-44 overflow-y-auto text-sm' data-testid='page-sharing-preview'>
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
    source: linked ? t('pageSharing.inheritFrom', { parent }) : undefined,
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
      notify.error(t('pageSharing.failed'));
    } finally {
      setPending(false);
    }
  };

  const confirm = async () => {
    if (!workspaceId || !settings?.can_manage || !review || pending) return;
    setPending(true);
    try {
      await AccessService.updatePageSharingSettings(
        workspaceId, viewId, review.mode, review.version, review.mode === 'change' ? review.change : undefined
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
        <div className='mb-2 flex w-full items-start gap-2 border-b border-border-primary px-2 pb-2 text-sm' data-testid='page-sharing-policy'>
          <LockIcon className='mt-0.5 h-4 w-4 shrink-0 text-icon-secondary' />
          <div className='flex min-w-0 flex-col items-start'>
            <span className='max-w-full truncate' title={parent}>
              {linked ? t('pageSharing.exceptions') : t('pageSharing.unlinked', { parent })}
            </span>
            {settings.can_manage && (
              <Button size='sm' className='px-0' variant='link' disabled={pending} onClick={() => void restore()}>
                {t('pageSharing.restore')}
              </Button>
            )}
          </div>
        </div>
      )}
      {children}
      {review && (
        <AlertDialog open onOpenChange={(open) => { if (!open && !pending) setReview(null); }}>
          <AlertDialogContent className='sm:max-w-md'>
            <AlertDialogHeader>
              <AlertDialogTitle className='break-words'>
                {review.mode === 'inherit'
                  ? t('pageSharing.restore')
                  : review.mode === 'restricted'
                  ? t('pageSharing.restricted')
                  : review.change.access_level === null
                  ? t('pageSharing.removeTitle', { name: review.name })
                  : t('pageSharing.changeTitle', { name: review.name })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {review.mode === 'inherit' ? t('pageSharing.restoreHint') : (
                  <>
                    {review.mode === 'restricted' && t('pageSharing.restrictedHint') + ' '}
                    {t('pageSharing.unlinkHint', { parent })}
                  </>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {review.mode === 'inherit' && <AccessPreview changes={review.changes} />}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>{t('pageSharing.cancel')}</AlertDialogCancel>
              <Button onClick={() => void confirm()} disabled={pending || !settings?.can_manage}>
                {review.mode === 'inherit' ? t('pageSharing.confirmRestore') : t('pageSharing.confirm')}
              </Button>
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

    // Only an absent route permits the legacy space fallback. A failed read
    // cannot establish whether this page still inherits the space audience.
    void AccessService.getPageSharingSettings(workspaceId, viewId)
      .then((settings) => {
        if (active) setResult({ scope, settings, state: 'ready' });
      })
      .catch((error: unknown) => {
        if (active) setResult({ scope, state: isUnsupportedRouteError(error) ? 'unsupported' : 'failed' });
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
