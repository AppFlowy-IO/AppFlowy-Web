import { useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useSyncExternalStore, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import { ERROR_CODE } from '@/application/constants';
import { consumeMeetingStart } from '@/application/integrations/meeting-start';
import { MeetingAudioSource, MeetingRecordingError } from '@/application/integrations/meeting-transcription';
import { YjsEditor } from '@/application/slate-yjs';
import { SubscriptionPlan } from '@/application/types';
import { useSubscriptionPlan } from '@/components/app/hooks/useSubscriptionPlan';
import { RowPeekHostContext } from '@/components/database/row-peek/RowPeekGuards';
import { useEditorContext } from '@/components/editor/EditorContext';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { isAPIErrorCode } from '@/utils/errors';

import { matches, MeetingRecorder } from './meeting-recorder';
import { MeetingRecorderContext } from './MeetingRecorderContext';
import { MeetingRecordingAlert, MeetingRecordingControls } from './MeetingRecordingControls';
import { MeetingStartButton } from './MeetingStartButton';

export function AIMeetingRecording({
  workspaceId,
  viewId,
  blockId,
  transcriptBlockId,
  transcriptTabIndex,
  startSlot,
  transcriptSlot,
  hasTranscript = false,
  startWithTabRef,
  pendingDuration = 0,
  language,
  onFinished,
  speakerLabels = true,
  onActiveChange,
}: {
  workspaceId: string;
  viewId: string;
  blockId: string;
  transcriptBlockId?: string;
  transcriptTabIndex?: number;
  startSlot?: HTMLElement | null;
  transcriptSlot?: HTMLElement | null;
  hasTranscript?: boolean;
  startWithTabRef?: Ref<() => void>;
  pendingDuration?: number;
  language?: string;
  onFinished: () => void;
  speakerLabels?: boolean;
  onActiveChange?: (active: boolean) => void;
}) {
  const { t } = useTranslation();
  const { getSubscriptions, mentionContext } = useEditorContext();
  const userId = useAuthenticatedUserIdOptional();
  const editor = useSlateStatic() as YjsEditor;
  const shared = useContext(MeetingRecorderContext);
  const suspended = useContext(RowPeekHostContext)?.suspended;
  const recorder = useMemo(() => shared ?? new MeetingRecorder(workspaceId, userId), [shared, workspaceId, userId]);
  const active = useSyncExternalStore(recorder.subscribe, () => {
    const current = recorder.getSnapshot().active;

    return matches(current, viewId, blockId) ? current : undefined;
  });
  const failure = useSyncExternalStore(recorder.subscribe, () => {
    const { error, active } = recorder.getSnapshot();

    // A stopped session is surfaced at workspace level, even away from the note.
    if (shared && !active && error?.interruptedSessionId) return undefined;
    return matches(error?.target, viewId, blockId) ? error?.failure : undefined;
  });
  const finished = useRef(onFinished);
  const trigger = useRef<HTMLButtonElement>(null);

  const quotaExceeded =
    (failure instanceof MeetingRecordingError && failure.code === 'quotaExceeded') ||
    isAPIErrorCode(failure, ERROR_CODE.AI_MEETING_TRANSCRIPTION_LIMIT_EXCEEDED);
  const getMeetingSubscriptions = useCallback(async () => {
    const subscriptions = await getSubscriptions?.();

    if (!subscriptions) throw new Error('Workspace subscription details are unavailable');

    // AI Max has the same transcription allowance as Pro. Keep its paid
    // entitlement in a separate cache scope so this cannot grant other Pro features.
    return subscriptions.map((subscription) =>
      subscription.plan === SubscriptionPlan.AIMax ? { ...subscription, plan: SubscriptionPlan.Pro } : subscription
    );
  }, [getSubscriptions]);
  const { activeSubscriptionPlan } = useSubscriptionPlan(getSubscriptions ? getMeetingSubscriptions : undefined, {
    cacheKey: `meeting-quota:${workspaceId}`,
    enabled: quotaExceeded,
  });
  const quotaMessage =
    quotaExceeded && getSubscriptions && activeSubscriptionPlan === SubscriptionPlan.Free
      ? t('billingLimits.freeTranscriptionLimit', {
          defaultValue:
            'This workspace has reached its free transcription limit. Ask the workspace owner to upgrade to Pro for more transcription time.',
        })
      : undefined;

  useEffect(() => {
    finished.current = onFinished;
  }, [onFinished]);

  // Calendar can guide focus to the live button after navigation and layout.
  // Only a click on a recording action may open a capture device.
  useEffect(() => {
    if (!userId) return;
    const frame = requestAnimationFrame(() => {
      if (trigger.current && consumeMeetingStart({ workspaceId, userId, documentId: viewId })) {
        trigger.current.focus();
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [workspaceId, userId, viewId]);

  const session = active?.session;

  // Only visible inline controls replace the floating Stop button.
  useEffect(() => {
    if (session && shared && !suspended) return shared.attach();
  }, [session, shared, suspended]);

  useEffect(() => {
    if (!session || shared) return;
    onActiveChange?.(true);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      void session.stop();
      onActiveChange?.(false);
    };
  }, [session, shared, onActiveChange]);

  const target = {
    workspaceId,
    viewId,
    blockId,
    databaseId: mentionContext?.database_id,
    databaseViewId: mentionContext?.database_view_id,
    rowId: mentionContext?.row_id,
  };

  const start = (source: MeetingAudioSource) => {
    if (session || !transcriptBlockId) return;
    void recorder.start({
      target,
      editor,
      transcriptId: transcriptBlockId,
      transcriptTabIndex,
      source,
      pendingDuration,
      language,
      speakerLabels,
      onFinished: shared ? undefined : () => finished.current(),
    });
  };

  // Tab sharing must run synchronously from More's click for browser activation.
  useImperativeHandle(startWithTabRef, () => () => start('meeting'));

  // Only move the idle controls. Remounting the recorder when the side
  // peek changes width would tear down a standalone capture session.
  const controls = (
    <div className='contents text-sm' contentEditable={false} role='group'>
      {!active ? (
        <MeetingStartButton
          ref={trigger}
          target={target}
          inToolbar={!!startSlot}
          disabled={!transcriptBlockId}
          onStartInBrowser={() => start('microphone')}
        />
      ) : (
        <MeetingRecordingControls
          active={active}
          recorder={recorder}
          transcriptSlot={transcriptSlot}
          hasTranscript={hasTranscript}
          hasError={!!failure}
        />
      )}
      {!!failure && <MeetingRecordingAlert failure={failure} message={quotaMessage} />}
    </div>
  );

  return !active && startSlot ? createPortal(controls, startSlot) : controls;
}
