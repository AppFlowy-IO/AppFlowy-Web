import { type ReactNode, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { APP_EVENTS } from '@/application/constants';
import { type MeetingBackup, meetingBackupWav, type MeetingTarget } from '@/application/integrations/meeting-recovery';
import { AccessService } from '@/application/services/domains';
import { type BindViewSync, Types } from '@/application/types';
import { isPermissionDeniedError } from '@/application/utils/error-utils';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';
import { onMeetingFocus } from '@/components/app/hooks/meeting-focus';
import { isCollabObjectPermissionForTarget } from '@/components/app/layers/permissionProbe';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { downloadBlob } from '@/utils/download';

import { matches, MeetingRecorder } from './meeting-recorder';
import { MeetingRecorderContext } from './MeetingRecorderContext';
import { FloatingRecordingControls, MeetingRecordingAlert, recordingButtonClass } from './MeetingRecordingControls';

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

  return (
    <MeetingRecorderContext.Provider value={recorder}>
      {children}
      {!disabled && <RecordingBar recorder={recorder} toView={toView} showBackups={!!enabled} />}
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
  const { active, attached, backups, recoveryDocument, error } = useSyncExternalStore(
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

  if (!target || (active && attached)) return null;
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
        'fixed inset-x-4 bottom-5 z-50 mx-auto flex max-w-lg flex-col rounded-400 border border-border-primary bg-surface-primary text-sm text-text-primary shadow-toolbar',
        active ? 'w-fit gap-1.5 p-300' : 'gap-2 p-400'
      )}
      aria-label={t('document.aiMeeting.meetingSpace')}
    >
      {active ? (
        <FloatingRecordingControls active={active} recorder={recorder} onOpen={() => void open(active)} />
      ) : (
        <div className='flex flex-wrap items-center justify-between gap-1.5'>
          <strong className='mr-auto'>{t('document.aiMeeting.recovery.title')}</strong>
          {interruptedId ? (
            <Button
              variant='ghost'
              className={recordingButtonClass}
              onClick={() => recorder.dismissInterruption(interruptedId)}
            >
              {t('document.aiMeeting.dismiss')}
            </Button>
          ) : backup && (
            <Button variant='ghost' className={recordingButtonClass} onClick={() => recorder.deferBackup(backup)}>
              {t('document.aiMeeting.recovery.later')}
            </Button>
          )}
          {!bound && (
            <Button variant='ghost' className={recordingButtonClass} onClick={() => void open(target)}>
              {t('document.aiMeeting.openMeeting')}
            </Button>
          )}
        </div>
      )}
      {openFailed && (
        <p role='alert' className='text-text-error'>
          {t('document.aiMeeting.launchFailed')}
        </p>
      )}
      {interruptedId && <MeetingRecordingAlert failure={error?.failure} />}
      {active?.state === 'paused' && matches(error?.target, active.viewId, active.blockId) && (
        <MeetingRecordingAlert failure={error?.failure} />
      )}
      {!active && backup && (
        <RecoveryActions
          key={backup.id}
          recorder={recorder}
          backup={backup}
          bound={!!bound}
          canRecover={!!bound && recoveryDocument.canRecover}
        />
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
}: {
  recorder: MeetingRecorder;
  backup: MeetingBackup;
  bound: boolean;
  canRecover: boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const perform = async (action: 'download' | 'recover' | 'discard') => {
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
      <p className='text-text-secondary' role='status'>
        {new Date(backup.createdAt).toLocaleString()} ·{' '}
        {t(
          backup.recovered || (bound && !canRecover)
            ? 'document.aiMeeting.recovery.saved'
            : canRecover
            ? 'document.aiMeeting.recovery.available'
            : 'document.aiMeeting.recovery.hint'
        )}
      </p>
      <div className='flex flex-wrap gap-1.5'>
        {canRecover && !backup.recovered && (
          <Button
            className='max-w-full whitespace-normal break-words focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill'
            disabled={busy}
            onClick={() => void perform('recover')}
          >
            {t('document.aiMeeting.recovery.restore')}
          </Button>
        )}
        {backup.bytes > 0 && (
          <Button
            variant='outline'
            className={recordingButtonClass}
            disabled={busy}
            onClick={() => void perform('download')}
          >
            {t('document.aiMeeting.recovery.download')}
          </Button>
        )}
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant='destructive-outline' className={recordingButtonClass} disabled={busy}>
              {t('document.aiMeeting.recovery.discard')}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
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
      </div>
      {failed && (
        <p role='alert' className='text-text-error'>
          {t('document.aiMeeting.recovery.error')}
        </p>
      )}
    </>
  );
}
