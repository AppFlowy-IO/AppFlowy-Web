import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AccessService } from '@/application/services/domains';
import { AccessLevel, PageSharingMode, PageSharingSettings } from '@/application/types';
import { ReactComponent as LockIcon } from '@/assets/icons/lock.svg';
import { notify } from '@/components/_shared/notify';
import { Button } from '@/components/ui/button';
import { isUnsupportedRouteError } from '@/utils/errors';

interface Props {
  workspaceId: string;
  viewId: string;
  settings: PageSharingSettings;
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

// A restore is confirmed against the version returned with its preview. A background
// refresh must never silently replace that version while a decision is pending.
export function PagePermissions({ workspaceId, viewId, settings, onChanged }: Props) {
  const { t } = useTranslation();
  const [choice, setChoice] = useState<PageSharingMode | null>(null);
  const [review, setReview] = useState<PageSharingSettings | null>(null);
  const [pending, setPending] = useState(false);
  const independent = settings.mode !== 'inherit';
  const parent = settings.parent_name || t('pageSharing.parent');

  const cancel = () => {
    setReview(null);
    setChoice(null);
  };

  const restore = async () => {
    setPending(true);
    try {
      const preview = await AccessService.getPageSharingSettings(workspaceId, viewId, true);

      if (!preview.changes) throw new Error('Missing permission preview');
      setReview(preview);
      setChoice('inherit');
    } catch {
      notify.error(t('pageSharing.failed'));
    } finally {
      setPending(false);
    }
  };

  const confirm = async () => {
    if (!choice || !review || pending) return;
    setPending(true);
    try {
      await AccessService.updatePageSharingSettings(workspaceId, viewId, choice, review.version);
      cancel();
      await onChanged();
    } catch {
      cancel();
      notify.error(t('pageSharing.failed'));
      await onChanged();
    } finally {
      setPending(false);
    }
  };

  return (
    <section
      className='mb-2 flex w-full flex-col gap-2 border-b border-border-primary px-2 pb-2 text-sm'
      data-testid='page-sharing-policy'
    >
      <div className='flex items-center justify-between gap-2'>
        <span className='text-xs font-medium text-text-secondary'>{t('pageSharing.pagePermissions')}</span>
        {settings.can_manage && !choice && !independent && (
          <Button
            size='sm'
            variant='link'
            disabled={pending}
            onClick={() => {
              setReview(settings);
              setChoice('copy');
            }}
          >
            {t('pageSharing.customize')}
          </Button>
        )}
      </div>
      <div className='flex items-center gap-2'>
        {independent && <LockIcon className='h-4 w-4 shrink-0 text-icon-secondary' />}
        <span className='truncate' title={parent}>
          {independent ? t('pageSharing.unlinked', { parent }) : t('pageSharing.inheritFrom', { parent })}
        </span>
      </div>
      {settings.has_exceptions && !independent && (
        <p className='text-xs text-text-secondary'>{t('pageSharing.exceptions')}</p>
      )}
      {(independent || settings.has_exceptions) && settings.can_manage && !choice && (
        <Button size='sm' className='self-start px-0' variant='link' disabled={pending} onClick={() => void restore()}>
          {t('pageSharing.restore')}
        </Button>
      )}
      {choice && settings.can_manage && (
        <>
          {choice === 'inherit' ? (
            <>
              <p className='text-xs text-text-secondary'>{t('pageSharing.restoreHint')}</p>
              {review?.changes && <AccessPreview changes={review.changes} />}
            </>
          ) : (
            <>
              <p className='text-xs text-text-secondary'>{t('pageSharing.unlinkHint')}</p>
              {(['copy', 'restricted'] as const).map((mode) => (
                <label
                  key={mode}
                  className='flex cursor-pointer items-start gap-2 rounded-300 p-1 hover:bg-fill-content-hover'
                >
                  <input
                    type='radio'
                    name='page-sharing'
                    className='mt-1'
                    checked={choice === mode}
                    onChange={() => setChoice(mode)}
                    disabled={pending}
                  />
                  <span>
                    {mode === 'copy' ? t('pageSharing.copy') : t('pageSharing.restricted')}
                    <span className='block text-xs text-text-secondary'>
                      {mode === 'copy' ? t('pageSharing.copyHint') : t('pageSharing.restrictedHint')}
                    </span>
                  </span>
                </label>
              ))}
            </>
          )}
          <div className='flex justify-end gap-2'>
            <Button size='sm' variant='ghost' onClick={cancel} disabled={pending}>
              {t('pageSharing.cancel')}
            </Button>
            <Button size='sm' onClick={() => void confirm()} disabled={pending}>
              {choice === 'inherit' ? t('pageSharing.confirmRestore') : t('pageSharing.confirm')}
            </Button>
          </div>
        </>
      )}
    </section>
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

  useEffect(() => {
    if (loading || !workspaceId || !available) return;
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
  }, [workspaceId, viewId, loading, scope, available]);

  const refresh = useCallback(() => setReload((value) => value + 1), []);

  return {
    settings: current?.settings,
    failed: current?.state === 'failed',
    showGeneralAccess: !available || current?.state === 'unsupported' || current?.state === 'ready',
    refresh,
  };
}
