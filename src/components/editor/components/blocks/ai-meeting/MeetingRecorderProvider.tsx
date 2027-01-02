import { type ReactNode, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { APP_EVENTS } from '@/application/constants';
import { type MeetingBackup, meetingBackupWav, type MeetingTarget } from '@/application/integrations/meeting-recovery';
import { AccessService } from '@/application/services/domains';
import { type BindViewSync, Types } from '@/application/types';
import { isPermissionDeniedError } from '@/application/utils/error-utils';
import { ReactComponent as MoreIcon } from '@/assets/ai-transcript/summary-more.svg';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';
import { onMeetingFocus } from '@/components/app/hooks/meeting-focus';
import { isCollabObjectPermissionForTarget } from '@/components/app/layers/permissionProbe';
import { canLeaveRowPeek, RowPeekGuardRefContext } from '@/components/database/row-peek/RowPeekGuards';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAppLocale } from '@/i18n/useAppLocale';
import { cn } from '@/lib/utils';
import { downloadBlob } from '@/utils/download';

import { matches, MeetingRecorder } from './meeting-recorder';
import { MeetingRecorderContext } from './MeetingRecorderContext';
import { FloatingRecordingControls, MeetingRecordingAlert, recordingButtonClass } from './MeetingRecordingControls';

import './meeting-recorder.css';

interface ProviderProps {
  children: ReactNode;
  userId?: string;
  workspaceId: string;
  enabled: boolean | undefined;
  bindViewSync?: BindViewSync;
  scheduleDeferredCleanup?: (id: string) => void;
  toView: (id: string, blockId?: string) => Promise<unknown>;
}

async function lostRecordingAccess(target: MeetingTarget) {
  const databaseId = target.rowId && target.databaseId;
  const collabObjectId = databaseId || target.viewId;
  const collabType = databaseId ? Types.Database : Types.Document;

  try {
    const permission = await AccessService.getObjectPermission(target.workspaceId, collabObjectId, collabType);

    return isCollabObjectPermissionForTarget(permission, { collabObjectId, collabType }) &&
      (!permission.can_read || !permission.can_write);
  } catch (error) {
    return isPermissionDeniedError(error);
  }
}

// The parent keys the workspace tree by account and workspace. A retained sync
// binding keeps the original document writable across page and row navigation.
export function MeetingRecorderProvider(props: ProviderProps) {
  const { workspaceId, userId, enabled, children, toView } = props;
  const events = useContext(AppEventEmitterContext);
  const operations = useLatest(props);
  const guard = useRef<(() => Promise<boolean>) | null>(null);
  const disabled = enabled === false;
  const [recorder] = useState(
    () =>
      new MeetingRecorder(workspaceId, userId, (doc) => {
        const { bindViewSync, scheduleDeferredCleanup } = operations.current;
        const binding = scheduleDeferredCleanup && bindViewSync?.(doc, { retain: true });

        return binding ? () => scheduleDeferredCleanup(binding.doc.guid) : undefined;
      })
  );

  useEffect(() => {
    // The route stops checking the original document after navigation.
    // A transient failure or a late answer for a previous session must not stop capture.
    let revision = 0;
    const checkAccess = () => {
      const { active } = recorder.getSnapshot();

      if (!active) return;
      const request = ++revision;

      void lostRecordingAccess(active).then((lost) => {
        if (lost && revision === request && recorder.getSnapshot().active?.session === active.session)
          recorder.revoke({ viewId: active.viewId });
      });
    };

    const onStatus = (state: number) => {
      if (state === WebSocket.OPEN) checkAccess();
    };

    const stopFocus = onMeetingFocus(checkAccess);

    window.addEventListener('online', checkAccess);
    events?.on(APP_EVENTS.PERMISSION_CHANGED, checkAccess);
    events?.on(APP_EVENTS.SHARE_VIEWS_CHANGED, checkAccess);
    events?.on(APP_EVENTS.WEBSOCKET_STATUS, onStatus);
    events?.on(APP_EVENTS.VIEW_ACCESS_REVOKED, recorder.revoke);
    return () => {
      revision++;
      stopFocus();
      window.removeEventListener('online', checkAccess);
      events?.off(APP_EVENTS.PERMISSION_CHANGED, checkAccess);
      events?.off(APP_EVENTS.SHARE_VIEWS_CHANGED, checkAccess);
      events?.off(APP_EVENTS.WEBSOCKET_STATUS, onStatus);
      events?.off(APP_EVENTS.VIEW_ACCESS_REVOKED, recorder.revoke);
    };
  }, [events, recorder]);

  useEffect(() => {
    if (!enabled) return;
    void recorder.refresh();
    // Allow time for a crashed tab's last heartbeat to expire without Web Locks.
    const retry = !navigator.locks?.query ? setTimeout(recorder.refresh, 91_000) : undefined;
    const unsubscribe = onMeetingFocus(recorder.refresh);

    return () => {
      clearTimeout(retry);
      unsubscribe();
    };
  }, [enabled, recorder]);

  // Keep the recording alive while the server-info refresh loop retries.
  useEffect(() => {
    if (disabled) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!recorder.getSnapshot().active) return;
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('pagehide', recorder.interrupt);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('pagehide', recorder.interrupt);
      recorder.interrupt();
    };
  }, [disabled, recorder]);

  const returnToNote: ProviderProps['toView'] = async (id, blockId) => {
    if (guard.current && !(await canLeaveRowPeek(guard))) return;
    return toView(id, blockId);
  };

  return (
    <MeetingRecorderContext.Provider value={recorder}>
      <RowPeekGuardRefContext.Provider value={guard}>{children}</RowPeekGuardRefContext.Provider>
      {!disabled && <RecordingBar recorder={recorder} toView={returnToNote} showBackups={!!enabled} />}
    </MeetingRecorderContext.Provider>
  );
}

function RecordingBar({
  recorder,
  toView,
  showBackups,
}: {
  recorder: MeetingRecorder;
  toView: ProviderProps['toView'];
  showBackups: boolean;
}) {
  const { t } = useTranslation();
  const { active, attached, backups, recoveryDocument, error, usageStop } = useSyncExternalStore(
    recorder.subscribe,
    recorder.getSnapshot
  );
  // The inline controls leave the tree as soon as a transcript exists. Keep
  // the cause of an interruption visible even if no local backup could be saved.
  const interruptedId = !active ? error?.interruptedSessionId : undefined;
  const available = showBackups ? backups.find((entry) => !entry.discarded) : undefined;
  const backup = !interruptedId || available?.id === interruptedId ? available : undefined;
  const target = interruptedId ? error?.target : active ?? backup;
  const [openFailed, setOpenFailed] = useState(false);

  if ((!target && !usageStop) || (active && attached)) return null;
  const open = async (note: MeetingTarget) => {
    setOpenFailed(false);
    try {
      if (note.rowId && note.databaseViewId) await toView(note.databaseViewId, note.rowId);
      else await toView(note.viewId, note.blockId);
    } catch {
      setOpenFailed(true);
    }
  };

  const bound = backup && recoveryDocument?.backupId === backup.id;

  return createPortal(
    <section
      className={cn(
        'fixed inset-x-4 bottom-5 z-50 mx-auto flex max-w-lg flex-col rounded-400 bg-surface-primary text-sm text-text-primary shadow-toolbar',
        active
          ? 'ai-meeting-recorder w-fit gap-1.5 p-100 ring-1 ring-inset ring-border-primary'
          : 'gap-2 border border-border-primary p-400'
      )}
      aria-label={t('document.aiMeeting.meetingSpace')}
    >
      {!active && usageStop && (
        <div className='flex items-center gap-2'>
          <p role='alert' className='text-text-error'>{t(`document.aiMeeting.recordingErrors.${usageStop}`)}</p>
          <Button variant='ghost' className={recordingButtonClass} onClick={() => recorder.dismissUsageStop()}>
            {t('document.aiMeeting.dismiss')}
          </Button>
        </div>
      )}
      {active ? (
        <FloatingRecordingControls active={active} recorder={recorder} onOpen={() => void open(active)} />
      ) : target && (
        <RecoveryActions
          key={backup?.id ?? interruptedId}
          recorder={recorder}
          backup={backup}
          bound={!!bound}
          canRecover={!!bound && recoveryDocument.canRecover}
          interruption={interruptedId ? { id: interruptedId, failure: error?.failure } : undefined}
          onOpen={() => void open(target)}
        />
      )}
      {openFailed && (
        <p role='alert' className='text-text-error'>
          {t('document.aiMeeting.launchFailed')}
        </p>
      )}
      {active?.state === 'paused' && matches(error?.target, active.viewId, active.blockId) && (
        <MeetingRecordingAlert failure={error?.failure} />
      )}
    </section>,
    document.body
  );
}

function RecoveryActions({
  recorder,
  backup,
  bound,
  canRecover,
  interruption,
  onOpen,
}: {
  recorder: MeetingRecorder;
  backup?: MeetingBackup;
  bound: boolean;
  canRecover: boolean;
  interruption?: { id: string; failure: unknown };
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const more = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const perform = async (action: 'download' | 'recover' | 'discard') => {
    if (!backup || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      if (action === 'download') {
        downloadBlob(
          await meetingBackupWav(backup),
          `Meeting-${new Date(backup.createdAt).toISOString().replace(/:/g, '-')}.wav`
        );
      } else {
        await recorder.resolveBackup(backup, action === 'recover');
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className='flex items-center gap-2'>
        <div className='flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 break-words'>
          <strong>{t('document.aiMeeting.recovery.title')}</strong>
          {backup && (
            <time className='text-xs text-text-secondary' dateTime={new Date(backup.createdAt).toISOString()}>
              {new Date(backup.createdAt).toLocaleString(locale)}
            </time>
          )}
        </div>
        {backup && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={more}
                type='button'
                variant='ghost'
                size='icon-lg'
                aria-label={t('button.more')}
                disabled={busy}
                className='shrink-0 text-icon-secondary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
              >
                <MoreIcon aria-hidden className='h-5 w-5 [&_[fill]]:fill-current [&_[stroke]]:stroke-current' />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align='end'
              collisionPadding={8}
              onCloseAutoFocus={(event) => {
                if (confirming) event.preventDefault();
              }}
            >
              {!interruption && (
                <DropdownMenuItem onSelect={() => recorder.deferBackup(backup)}>
                  {t('document.aiMeeting.recovery.later')}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant='destructive' onSelect={() => setConfirming(true)}>
                {t('document.aiMeeting.recovery.discard')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {interruption && <MeetingRecordingAlert failure={interruption.failure} />}
      {backup && (
        <p className='text-text-secondary' role='status'>
          {t(
            backup.recovered || (bound && !canRecover)
              ? 'document.aiMeeting.recovery.saved'
              : canRecover
              ? 'document.aiMeeting.recovery.available'
              : 'document.aiMeeting.recovery.hint'
          )}
        </p>
      )}
      <div className='flex flex-wrap gap-1.5 empty:hidden'>
        {!bound && (
          <Button className={recordingButtonClass} onClick={onOpen} disabled={busy}>
            {t('document.aiMeeting.openMeeting')}
          </Button>
        )}
        {backup && canRecover && !backup.recovered && (
          <Button
            className='max-w-full whitespace-normal break-words focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill'
            disabled={busy}
            onClick={() => void perform('recover')}
          >
            {t('document.aiMeeting.recovery.restore')}
          </Button>
        )}
        {backup && backup.bytes > 0 && (
          <Button
            variant='outline'
            className={recordingButtonClass}
            disabled={busy}
            onClick={() => void perform('download')}
          >
            {t('document.aiMeeting.recovery.download')}
          </Button>
        )}
        {interruption && (
          <Button
            variant='ghost'
            className={recordingButtonClass}
            disabled={busy}
            onClick={() => recorder.dismissInterruption(interruption.id)}
          >
            {t('document.aiMeeting.dismiss')}
          </Button>
        )}
      </div>
      {backup && (
        <AlertDialog open={confirming} onOpenChange={setConfirming}>
          <AlertDialogContent
            onCloseAutoFocus={(event) => {
              // The menu item is unmounted by the time the dialog closes.
              event.preventDefault();
              more.current?.focus();
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>{t('document.aiMeeting.recovery.confirmTitle')}</AlertDialogTitle>
              <AlertDialogDescription>{t('document.aiMeeting.recovery.confirmBody')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className={recordingButtonClass}>{t('button.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                className={buttonVariants({
                  variant: 'destructive',
                  className: 'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill',
                })}
                onClick={() => void perform('discard')}
              >
                {t('document.aiMeeting.recovery.discard')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      {failed && (
        <p role='alert' className='text-text-error'>
          {t('document.aiMeeting.recovery.error')}
        </p>
      )}
    </>
  );
}
