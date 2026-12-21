import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import { ERROR_CODE } from '@/application/constants';
import { consumeMeetingStart } from '@/application/integrations/meeting-start';
import { MeetingAudioSource, MeetingRecordingError } from '@/application/integrations/meeting-transcription';
import { YjsEditor } from '@/application/slate-yjs';
import { SubscriptionPlan } from '@/application/types';
import { ReactComponent as StartIcon } from '@/assets/icons/ai_transcribe_start.svg';
import { useSubscriptionPlan } from '@/components/app/hooks/useSubscriptionPlan';
import { useEditorContext } from '@/components/editor/EditorContext';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { isAPIErrorCode } from '@/utils/errors';

import { matches, MeetingRecorder } from './meeting-recorder';
import { MeetingRecorderContext } from './MeetingRecorderContext';
import { MeetingRecordingAlert, MeetingRecordingControls } from './MeetingRecordingControls';

function PartialTranscript({ recorder }: { recorder: MeetingRecorder }) {
  const partial = useSyncExternalStore(recorder.subscribePartial, recorder.getPartial);

  return partial ? (
    <p aria-live='polite' className='w-full break-words text-text-secondary'>
      {partial}
    </p>
  ) : null;
}

export function AIMeetingRecording({
  workspaceId,
  viewId,
  blockId,
  transcriptBlockId,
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
  const recorder = useMemo(() => shared ?? new MeetingRecorder(workspaceId), [shared, workspaceId]);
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
  const [choosing, setChoosing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const closePicker = () => {
    setChoosing(false);
    trigger.current?.focus();
  };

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
  useEffect(() => {
    if (userId && consumeMeetingStart({ workspaceId, userId, documentId: viewId })) setChoosing(true);
  }, [workspaceId, userId, viewId]);

  const session = active?.session;

  useEffect(() => {
    if (!session) return;
    if (shared) return shared.attach();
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

  const start = (source: MeetingAudioSource) => {
    if (session || !transcriptBlockId) return;
    setChoosing(false);
    void recorder.start({
      target: {
        workspaceId,
        viewId,
        blockId,
        databaseViewId: mentionContext?.database_view_id,
        rowId: mentionContext?.row_id,
      },
      editor,
      transcriptId: transcriptBlockId,
      source,
      pendingDuration,
      language,
      speakerLabels,
      onFinished: shared ? undefined : () => finished.current(),
    });
  };

  return (
    <div
      className='contents text-sm'
      contentEditable={false}
      role='group'
      onKeyDown={(event) => {
        if (choosing && event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closePicker();
        }
      }}
    >
      {!active ? (
        <Button
          ref={trigger}
          type='button'
          size='lg'
          variant={choosing ? 'outline' : 'default'}
          className='max-w-full whitespace-normal rounded-full focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
          aria-expanded={choosing}
          disabled={!transcriptBlockId}
          onClick={() => setChoosing((current) => !current)}
        >
          <StartIcon className='h-5 w-5' aria-hidden='true' />
          {t('document.aiMeeting.startTranscribing')}
        </Button>
      ) : (
        <MeetingRecordingControls active={active} />
      )}
      {choosing && (
        <div className='w-full rounded-lg border border-border-primary bg-surface-primary p-3'>
          <p className='mb-3 text-text-secondary'>{t('document.aiMeeting.audioSourceHint')}</p>
          <div className='flex flex-wrap gap-2'>
            <Button
              className='max-w-full whitespace-normal break-words focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill'
              onClick={() => void start('meeting')}
            >
              {t('document.aiMeeting.meetingAudio')}
            </Button>
            <Button
              variant='outline'
              className='max-w-full whitespace-normal break-words focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
              onClick={() => void start('microphone')}
            >
              {t('document.aiMeeting.microphoneOnly')}
            </Button>
            <Button
              variant='ghost'
              className='max-w-full whitespace-normal break-words focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick'
              onClick={closePicker}
            >
              {t('button.cancel')}
            </Button>
          </div>
        </div>
      )}
      {active && <PartialTranscript recorder={recorder} />}
      {!!failure && <MeetingRecordingAlert failure={failure} message={quotaMessage} />}
    </div>
  );
}
