import { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

import { MeetingRecordingError } from '@/application/integrations/meeting-transcription';
import ProgressIcon from '@/assets/ai-transcript/progress.svg?url';
import { ReactComponent as ReturnIcon } from '@/assets/icons/return_to_note.svg';
import LoadingDots from '@/components/_shared/LoadingDots';
import { useMeetingAvailability } from '@/components/app/hooks/useMeetingEnabled';
import { RowPeekHostContext } from '@/components/database/row-peek/RowPeekGuards';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { getErrorMessage } from '@/utils/errors';

import { MeetingRecorderContext } from './MeetingRecorderContext';

import type { ActiveRecording, MeetingRecorder } from './meeting-recorder';

export const recordingButtonClass =
  'max-w-full whitespace-normal break-words focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick';

export function MeetingRecordingAlert({ failure, message }: { failure: unknown; message?: string }) {
  const { t } = useTranslation();

  return (
    <p role='alert' className='w-full break-words text-text-error'>
      {message ?? (failure instanceof MeetingRecordingError
        ? t(`document.aiMeeting.recordingErrors.${failure.code}`)
        : getErrorMessage(failure, t('document.aiMeeting.recordingFailed')))}
    </p>
  );
}

interface RecordingProps {
  active: ActiveRecording;
  recorder: MeetingRecorder;
}

interface InlineRecordingProps extends RecordingProps {
  transcriptSlot?: HTMLElement | null;
  hasTranscript: boolean;
  hasError: boolean;
}

// Only enumerate devices after capture has started and the input needs attention.
// Device choices belong to this recording and never enter the shared document.
function MicrophoneRecovery({ session }: { session: ActiveRecording['session'] }) {
  const { t } = useTranslation();
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const media = navigator.mediaDevices;

    if (!media?.enumerateDevices) return;
    let disposed = false;
    const refresh = async () => {
      const all = await media.enumerateDevices().catch(() => []);

      if (!disposed) setDevices(all.filter((d) => d.kind === 'audioinput' && d.deviceId && d.label));
    };

    void refresh();
    media.addEventListener?.('devicechange', refresh);
    return () => {
      disposed = true;
      media.removeEventListener?.('devicechange', refresh);
    };
  }, []);

  const retry = async (id?: string) => {
    setBusy(true);
    setFailed(false);
    try {
      await session.retryMicrophone(id);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const current = session.microphoneId;
  const label = t('document.aiMeeting.recordingInput.microphone');

  return (
    <div className='mt-2 flex w-full flex-wrap items-center gap-2 text-sm'>
      {devices.length > 0 && (
        <select
          aria-label={label}
          disabled={busy}
          className='h-8 max-w-full truncate rounded-300 border border-border-primary bg-surface-primary px-2 text-text-primary'
          value={current ?? ''}
          onChange={(event) => void retry(event.target.value)}
        >
          {!devices.some((d) => d.deviceId === current) && <option value='' disabled>{label}</option>}
          {devices.map((device) => (
            <option key={device.deviceId} value={device.deviceId}>{device.label}</option>
          ))}
        </select>
      )}
      <Button type='button' variant='outline' size='sm' disabled={busy} onClick={() => void retry()}>
        {t('document.aiMeeting.recordingInput.retry')}
      </Button>
      {failed && <p role='alert' className='w-full text-text-error'>{t('document.aiMeeting.recordingInput.failed')}</p>}
    </div>
  );
}

function LiveTranscript({ active, recorder, transcriptSlot, hasTranscript, hasError }: InlineRecordingProps) {
  const { t } = useTranslation();
  const partial = useSyncExternalStore(recorder.subscribePartial, recorder.getPartial);
  const recording = active.state === 'recording';
  const issue = recording && active.inputIssue();
  const showActivity = transcriptSlot && recording && !issue && !hasError;
  // The first draft is delivered before the editor gets its first saved turn.
  const hasWords = hasTranscript || !!partial;
  const content = (
    <>
      {partial && (
        <p aria-live='polite' className='w-full break-words text-text-secondary'>
          {partial}
        </p>
      )}
      {issue && (
        <p role='status' className='w-full break-words text-sm text-text-secondary'>
          {t(`document.aiMeeting.recordingInput.${issue}`)}
        </p>
      )}
      {showActivity && !hasWords && !active.session.microphoneMuted && (
        <p role='status' className='w-full break-words px-4 text-sm font-medium text-text-secondary'>
          {t('document.aiMeeting.recordingInput.listening')}
        </p>
      )}
      {showActivity && hasWords && <LoadingDots className='mt-1' />}
      {issue && transcriptSlot && <MicrophoneRecovery session={active.session} />}
    </>
  );

  return transcriptSlot ? createPortal(content, transcriptSlot) : content;
}

export function MeetingRecordingControls(props: InlineRecordingProps) {
  const { t } = useTranslation();
  const { active, recorder, transcriptSlot } = props;
  const { session, state } = active;
  const [seconds, setSeconds] = useState(() => Math.floor(session.elapsedMs / 1000));

  useEffect(() => {
    const tick = () => setSeconds(Math.floor(session.elapsedMs / 1000));

    tick();
    if (state !== 'recording') return;
    const timer = setInterval(tick, 1000);

    return () => clearInterval(timer);
  }, [session, state]);

  const status = (
    <span role='status' className='inline-flex items-center gap-2'>
      {state === 'starting' && <img src={ProgressIcon} alt='' className='h-4 w-4 animate-spin motion-reduce:animate-none' />}
      {t(`document.aiMeeting.recordingState.${state}`)}
    </span>
  );

  return (
    <div className='ai-meeting-recording-controls max-w-full flex-wrap items-center gap-1.5' data-state={state}>
      <div className='ai-meeting-recording-state mr-auto flex flex-wrap items-center gap-1.5'>
        {state === 'starting' && transcriptSlot ? createPortal(status, transcriptSlot) : status}
        {state !== 'starting' && (
          <span className='tabular-nums text-text-secondary'>
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </span>
        )}
      </div>
      {(state === 'paused' || state === 'resuming') && (
        <Button
          type='button'
          variant='outline'
          className={`${recordingButtonClass} rounded-full`}
          disabled={state === 'resuming'}
          onClick={() => void session.resume()}
        >
          {t('document.aiMeeting.resumeTranscribing')}
        </Button>
      )}
      <StopRecording active={active} recorder={recorder} />
      <LiveTranscript {...props} />
      <RecordingNotices active={active} />
    </div>
  );
}

export function FloatingRecordingControls({
  active,
  recorder,
  onOpen,
}: RecordingProps & { onOpen: () => void }) {
  const { t } = useTranslation();
  const openLabel = t('document.aiMeeting.openMeeting');

  return (
    <>
      <div className='flex flex-wrap items-center justify-center'>
        <span role='status' className='sr-only'>
          {t(`document.aiMeeting.recordingState.${active.state}`)}
        </span>
        <StopRecording floating active={active} recorder={recorder} />
        <span className='ai-meeting-return-slot flex min-w-0 overflow-clip'>
          <Tooltip delayDuration={500}>
            <TooltipTrigger asChild>
              <Button
                type='button'
                variant='ghost'
                size='icon-xl'
                className='ai-meeting-return text-[color:var(--semantic-icon-secondary)] focus-visible:bg-fill-content-hover focus-visible:ring-border-theme-thick'
                aria-label={openLabel}
                onClick={onOpen}
              >
                <ReturnIcon aria-hidden className='h-5 w-5' />
              </Button>
            </TooltipTrigger>
            <TooltipContent sideOffset={4}>{openLabel}</TooltipContent>
          </Tooltip>
        </span>
      </div>
      <RecordingNotices active={active} />
    </>
  );
}

// A note can stay mounted while scrolling or a row permission check hides Stop.
// Only suppress the workspace controls while the inline button is usable.
function useInlineStop(floating = false) {
  const ref = useRef<HTMLButtonElement>(null);
  const recorder = useContext(MeetingRecorderContext);
  const suspended = useContext(RowPeekHostContext)?.suspended;

  useEffect(() => {
    const button = ref.current;

    if (floating || !button || !recorder || suspended) return;
    if (typeof IntersectionObserver === 'undefined') return recorder.attach();

    const threshold = 0.5;
    let detach: (() => void) | undefined = recorder.attach();
    let disposed = false;
    const observer = new IntersectionObserver((entries) => {
      if (disposed) return;
      const entry = entries[entries.length - 1];

      if (entry?.isIntersecting && entry.intersectionRatio >= threshold) {
        detach ??= recorder.attach();
      } else {
        detach?.();
        detach = undefined;
      }
    }, { threshold });

    observer.observe(button);
    return () => {
      disposed = true;
      observer.disconnect();
      detach?.();
    };
  }, [floating, recorder, suspended]);

  return ref;
}

function StopRecording({ active, recorder, floating }: RecordingProps & { floating?: boolean }) {
  const { t } = useTranslation();
  const ref = useInlineStop(floating);
  const stopping = active.state === 'stopping';
  const content = (
    <>
      <RecordingWave recorder={recorder} recording={active.state === 'recording'} />
      {t('document.aiMeeting.import.stop')}
    </>
  );

  return (
    <Button
      ref={ref}
      type='button'
      variant={floating ? 'ghost' : 'destructive-outline'}
      size='lg'
      className={`${recordingButtonClass} gap-1.5 ${
        floating ? 'relative text-text-error focus-visible:bg-fill-content-hover' : 'rounded-full bg-fill-error-light'
      }`}
      aria-label={t('document.aiMeeting.stopTranscribing')}
      disabled={stopping}
      loading={floating && stopping}
      onClick={() => void active.session.stop()}
    >
      {floating ? (
        <>
          {/* The translated label still sizes the button while the spinner replaces it. */}
          <span className={`ai-meeting-stop-content flex items-center gap-1.5 ${stopping ? 'invisible' : ''}`}>
            {content}
          </span>
          {stopping && <img src={ProgressIcon} alt='' className='absolute h-4 w-4 animate-spin motion-reduce:animate-none' />}
        </>
      ) : content}
    </Button>
  );
}

// Desktop staggers the four bars so syllables move across the indicator.
const waveBars = [
  { height: 9, responseMs: 85 },
  { height: 16, responseMs: 55 },
  { height: 13, responseMs: 115 },
  { height: 8, responseMs: 150 },
];

function RecordingWave({ recorder, recording }: { recorder: MeetingRecorder; recording: boolean }) {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let unsubscribe: (() => void) | undefined;
    const update = () => {
      unsubscribe?.();
      setLevel(recording && reduced?.matches ? 1 : 0);
      if (recording && !reduced?.matches) unsubscribe = recorder.subscribeAudioLevel(setLevel);
    };

    update();
    reduced?.addEventListener?.('change', update);
    return () => {
      reduced?.removeEventListener?.('change', update);
      unsubscribe?.();
    };
  }, [recording, recorder]);

  const amplitude = 1 - (1 - level) ** 3;

  return (
    <span aria-hidden className='inline-flex h-4 w-4 shrink-0 items-center justify-around'>
      {waveBars.map(({ height, responseMs }) => (
        <span
          key={height}
          className='w-0.5 rounded-full bg-current transition-all ease-out motion-reduce:transition-none'
          style={{ height: 3 + (height - 3) * amplitude, transitionDuration: `${responseMs}ms` }}
        />
      ))}
    </span>
  );
}

function RecordingNotices({ active }: { active: ActiveRecording }) {
  const { t } = useTranslation();
  const availability = useMeetingAvailability();

  return (
    <>
      {availability === undefined && (
        <p role='status' className='w-full text-text-secondary'>
          {t('document.aiMeeting.checkingAvailability')}
        </p>
      )}
      {active.backupUnavailable && (
        <p role='alert' className='w-full text-text-secondary'>
          {t('document.aiMeeting.backupWarning')}
        </p>
      )}
    </>
  );
}
