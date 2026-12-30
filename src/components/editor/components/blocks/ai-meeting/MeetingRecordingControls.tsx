import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { MeetingRecordingError } from '@/application/integrations/meeting-transcription';
import { ReactComponent as StopIcon } from '@/assets/icons/ai_transcribe_stop.svg';
import { useMeetingAvailability } from '@/components/app/hooks/useMeetingEnabled';
import { Button } from '@/components/ui/button';
import { getErrorMessage } from '@/utils/errors';

import type { ActiveRecording } from './meeting-recorder';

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

export function MeetingRecordingControls({ active }: { active: ActiveRecording }) {
  const { t } = useTranslation();
  const availability = useMeetingAvailability();
  const { session, state } = active;
  const [seconds, setSeconds] = useState(() => Math.floor(session.elapsedMs / 1000));
  const paused = state === 'paused';

  useEffect(() => {
    const tick = () => setSeconds(Math.floor(session.elapsedMs / 1000));

    tick();
    if (state !== 'recording') return;
    const timer = setInterval(tick, 1000);

    return () => clearInterval(timer);
  }, [session, state]);

  return (
    <div className='ai-meeting-recording-controls max-w-full flex-wrap items-center gap-1.5'>
      <div className='ai-meeting-recording-state mr-auto flex flex-wrap items-center gap-1.5'>
        <span role='status'>{t(`document.aiMeeting.recordingState.${state}`)}</span>
        {state !== 'starting' && (
          <span className='tabular-nums text-text-secondary'>
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </span>
        )}
      </div>
      <div className='ml-auto flex flex-wrap items-center gap-1.5'>
        {(state === 'recording' || paused || state === 'resuming') && (
          <Button
            type='button'
            variant='outline'
            className={`${recordingButtonClass} rounded-full`}
            disabled={state === 'resuming'}
            onClick={() => (paused ? void session.resume() : session.pause())}
          >
            {t(state === 'recording' ? 'document.aiMeeting.pauseTranscribing' : 'document.aiMeeting.resumeTranscribing')}
          </Button>
        )}
        <Button
          type='button'
          variant='destructive-outline'
          size='lg'
          className={`${recordingButtonClass} rounded-full bg-fill-error-light`}
          aria-label={t('document.aiMeeting.stopTranscribing')}
          disabled={state === 'stopping'}
          onClick={() => void session.stop()}
        >
          <StopIcon className='h-5 w-5' aria-hidden='true' />
          {t('document.aiMeeting.import.stop')}
        </Button>
      </div>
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
    </div>
  );
}
