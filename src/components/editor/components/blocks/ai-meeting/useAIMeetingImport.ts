import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSlateStatic } from 'slate-react';

import {
  AudioFileTranscription,
  AudioTranscriptionSource,
  AudioTranscriptionStage,
} from '@/application/integrations/audio-file-transcription';
import { AudioTranscriptionError, titleFromAudioFile } from '@/application/integrations/transcription-media';
import {
  defaultTranscriptLanguage,
  saveDefaultTranscriptLanguage,
} from '@/application/integrations/transcription-result';
import { whenImportRecoverable } from '@/application/integrations/transcription-session';
import {
  canUpgradeTranscriptionToPro,
  isTranscriptionLimitError,
  transcriptionUsage,
} from '@/application/integrations/transcription-usage';
import { YoutubeCaptionTranscript } from '@/application/integrations/youtube-url';
import { getMeetingUsage } from '@/application/services/js-services/http/meeting-api';
import { YjsEditor } from '@/application/slate-yjs';
import { assertDocExists } from '@/application/slate-yjs/utils/yjs';
import { AIMeetingBlockData, SubscriptionPlan, WorkspaceUsageAndLimit } from '@/application/types';
import { createSharedRequest, type SharedRequest } from '@/application/utils/shared-request';
import { onMeetingFocus } from '@/components/app/hooks/meeting-focus';
import { useMeetingSettings } from '@/components/app/hooks/useMeetingSettings';
import { useIsOfficialHosted } from '@/components/app/hooks/useServerInfo';
import { useSubscriptionPlan } from '@/components/app/hooks/useSubscriptionPlan';
import { useEditorContext } from '@/components/editor/EditorContext';
import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { getErrorMessage } from '@/utils/errors';

import { applyAudioTranscript, hasEmptyTranscript, isLiveMeeting, readMeetingData, updateMeetingData } from './ai-meeting.import';
import { getSummaryLanguageCode } from './ai-meeting.summary-language';

function clearUsageError(error: unknown) {
  return error instanceof AudioTranscriptionError && error.code === 'usageFailed' ? undefined : error;
}

// Only coalesce concurrent reads. A later import or retry needs the latest quota.
const pendingUsage = new Map<string, SharedRequest<WorkspaceUsageAndLimit>>();

function readImportTarget(editor: YjsEditor, blockId: string, transcriptId?: string) {
  const data = readMeetingData(editor, blockId);

  if (transcriptId && data && !isLiveMeeting(data) && hasEmptyTranscript(editor, blockId, transcriptId)) return data;
}

function readMeetingUsage(userId: string | undefined, workspaceId: string, signal: AbortSignal) {
  const key = JSON.stringify([userId, workspaceId]);
  let request = pendingUsage.get(key);

  if (!request || request.signal.aborted) {
    request = createSharedRequest((shared) => getMeetingUsage(workspaceId, shared));
    pendingUsage.set(key, request);
    const clear = () => {
      if (pendingUsage.get(key) === request) pendingUsage.delete(key);
    };

    void request.promise.then(clear, clear);
  }

  return request.join(signal);
}

export function useAIMeetingImport({
  blockId,
  data,
  transcriptBlockId,
  transcriptTabIndex = 1,
  hasTranscript,
  isEmptyMeeting,
  readOnly,
  enabled,
  onFinished,
}: {
  blockId: string;
  data: AIMeetingBlockData;
  transcriptBlockId?: string;
  transcriptTabIndex?: number;
  hasTranscript: boolean;
  isEmptyMeeting: boolean;
  readOnly: boolean;
  enabled: boolean;
  onFinished: () => void;
}) {
  const { t } = useTranslation();
  const editor = useSlateStatic() as YjsEditor;
  const { workspaceId, getSubscriptions, awareness } = useEditorContext();
  const userId = useAuthenticatedUserIdOptional();
  const hosted = useIsOfficialHosted();
  const [stage, setStage] = useState<AudioTranscriptionStage>('idle');
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState<unknown>();
  const [errorDismissed, setErrorDismissed] = useState(false);
  const [usage, setUsage] = useState<WorkspaceUsageAndLimit>();
  const [quotaExceeded, setQuotaExceeded] = useState(false);
  const [promotionDismissed, setPromotionDismissed] = useState(false);
  const defaults = useMeetingSettings(workspaceId, enabled && !readOnly && !hasTranscript && !data.transcript_id);
  const preferences = defaults.settings?.preferences;
  const speakerLabels = data.speaker_labels !== false && (preferences?.speakerLabels ?? !defaults.failed);
  const initialLanguage = useMemo(
    () => data.transcript_language || (preferences?.transcriptLanguage ?? defaultTranscriptLanguage(workspaceId)),
    [data.transcript_language, preferences?.transcriptLanguage, workspaceId]
  );
  const [language, setLanguageState] = useState(initialLanguage);
  const session = useRef<AudioFileTranscription>();
  const mounted = useRef(false);
  const attempt = useRef(0);
  const running = useRef(false);
  const usageRequest = useRef<AbortController>();
  const resumedId = useRef<string>();
  const latest = useRef({ data, onFinished, readOnly, transcriptBlockId });

  useEffect(() => {
    latest.current = { data, onFinished, readOnly, transcriptBlockId };
  }, [data, onFinished, readOnly, transcriptBlockId]);
  const busy = stage !== 'idle';
  const eligible = Boolean(workspaceId && transcriptBlockId && enabled && !readOnly && !isLiveMeeting(data));
  // Start the usage check immediately, but honor saved speaker preferences before capturing audio.
  const available = eligible && !defaults.loading;
  const shouldCheckUsage = eligible && hosted && isEmptyMeeting;
  const recordingTooLong = error instanceof AudioTranscriptionError && error.code === 'recordingTooLong';
  const needsMoreMinutes = quotaExceeded || recordingTooLong;
  const getMeetingSubscriptions = useCallback(async () => {
    const subscriptions = await getSubscriptions?.();

    if (!subscriptions) throw new Error('Workspace subscription details are unavailable');
    return subscriptions.map((subscription) =>
      subscription.plan === SubscriptionPlan.AIMax ? { ...subscription, plan: SubscriptionPlan.Pro } : subscription
    );
  }, [getSubscriptions]);
  const { activeSubscriptionPlan } = useSubscriptionPlan(getSubscriptions ? getMeetingSubscriptions : undefined, {
    cacheKey: `meeting-quota:${workspaceId}`,
    enabled: needsMoreMinutes && hosted,
  });
  const canUpgrade = Boolean(getSubscriptions) && canUpgradeTranscriptionToPro(hosted, activeSubscriptionPlan);

  const reloadUsage = useCallback(async () => {
    if (!shouldCheckUsage || !mounted.current) return;
    usageRequest.current?.abort();
    const controller = new AbortController();

    usageRequest.current = controller;
    try {
      const next = await readMeetingUsage(userId, workspaceId, controller.signal);

      if (!mounted.current || controller.signal.aborted) return;
      setUsage(next);
      setQuotaExceeded(transcriptionUsage(next).exhausted);
      setError(clearUsageError);
    } catch (failure) {
      if (!mounted.current || controller.signal.aborted) return;
      setError(new AudioTranscriptionError('usageFailed', failure));
      setErrorDismissed(false);
    }
  }, [shouldCheckUsage, userId, workspaceId]);

  useEffect(() => {
    attempt.current++;
    mounted.current = true;
    running.current = false;
    resumedId.current = undefined;
    session.current = undefined;
    setStage('idle');
    setProgress(undefined);
    setError(undefined);
    setErrorDismissed(false);
    setUsage(undefined);
    setQuotaExceeded(false);
    setPromotionDismissed(false);
    return () => {
      mounted.current = false;
      running.current = false;
      session.current?.suspend();
      session.current = undefined;
      usageRequest.current?.abort();
    };
  }, [blockId, editor, userId, workspaceId]);

  useEffect(() => {
    if (!shouldCheckUsage) {
      setUsage(undefined);
      setQuotaExceeded(false);
      setError(clearUsageError);
      return;
    }

    void reloadUsage();
    return () => usageRequest.current?.abort();
  }, [blockId, editor, reloadUsage, shouldCheckUsage]);
  useEffect(() => {
    if (!shouldCheckUsage || !quotaExceeded || busy) return;
    return onMeetingFocus(reloadUsage);
  }, [busy, quotaExceeded, reloadUsage, shouldCheckUsage]);
  useEffect(() => {
    setLanguageState(initialLanguage);
  }, [initialLanguage, workspaceId]);
  useEffect(() => {
    if (!busy) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [busy]);

  const createSession = useCallback(
    (target: string, initial: AIMeetingBlockData, fileName?: string) => {
      let job = initial.transcript_id;
      const currentSession = new AudioFileTranscription(workspaceId, {
        speakerLabels,
        ownsTarget: () => {
          if (!mounted.current || latest.current.readOnly || latest.current.transcriptBlockId !== target) return false;
          const current = readImportTarget(editor, blockId, target);

          // Desktop saves the audio path before its provider job ID arrives.
          return (
            !!current &&
            current.transcript_id === job &&
            current.transcription_type === initial.transcription_type &&
            (current.audio_file_path || '') === (initial.audio_file_path || '')
          );
        },
        onStage: (next, fraction) => {
          if (!mounted.current || session.current !== currentSession) return;
          // Keep the indicator through applying the result and starting the
          // summary; the import hook owns the final transition to idle.
          if (next === 'idle' && running.current) return;
          setStage(next);
          setProgress(fraction);
        },
        onUsage: (next) => {
          if (!mounted.current || session.current !== currentSession) return;
          setUsage(next);
          setQuotaExceeded(transcriptionUsage(next).exhausted);
        },
        onJob: (id) => {
          if (session.current !== currentSession || !currentSession.ownsTarget()) {
            currentSession.suspend();
            return;
          }

          job = id;
          resumedId.current = id;
          // A rejected file must not name a shared note. Check the live title
          // again because a collaborator can rename it while the upload runs.
          const currentTitle = readMeetingData(editor, blockId)?.title?.trim();

          updateMeetingData(editor, blockId, {
            ...(id && fileName && (!currentTitle || currentTitle === t('document.aiMeeting.titleDefault'))
              ? { title: titleFromAudioFile(fileName) }
              : {}),
            transcript_id: id,
            transcript_writer_id: id ? (awareness?.clientID ?? assertDocExists(editor.sharedRoot).clientID) : undefined,
            recording_state: id ? 'recorded' : 'idle',
            show_notes_directly: false,
          });
        },
      });

      return currentSession;
    },
    [awareness, blockId, editor, speakerLabels, t, workspaceId]
  );

  const run = useCallback(
    async (source?: AudioTranscriptionSource, resumeId?: string) => {
      if (!available || running.current || latest.current.readOnly) return;
      const target = latest.current.transcriptBlockId;
      const current = readImportTarget(editor, blockId, target);

      if (!target || !current) return;
      if (source && current.audio_file_path) return;
      if (resumeId ? current.transcript_id !== resumeId : source && current.transcript_id) return;
      if (!source && !resumeId && !session.current?.ownsTarget()) return;
      running.current = true;
      const id = ++attempt.current;

      usageRequest.current?.abort();
      setError(undefined);
      setErrorDismissed(false);
      setPromotionDismissed(false);
      setStage('checking');
      const type = source ? (source instanceof File ? 'audioFile' : 'urlSource') : current.transcription_type;

      if (!session.current || source || resumeId) {
        session.current = createSession(
          target,
          { ...current, transcription_type: type },
          source instanceof File ? source.name : undefined
        );
      }

      const currentSession = session.current;

      if (source) {
        resumedId.current = undefined;

        updateMeetingData(editor, blockId, {
          speaker_labels: speakerLabels,
          transcription_type: type,
          transcript_language: language,
          audio_file_path: '',
          youtube_caption_source: undefined,
          selected_tab_index: transcriptTabIndex,
        });
      }

      try {
        const result = source
          ? await currentSession.start(source, language)
          : resumeId
          ? await currentSession.resume(resumeId)
          : await currentSession.retry();

        if (!mounted.current || attempt.current !== id || latest.current.readOnly) return;
        if (!currentSession.ownsTarget() || resumedId.current !== result.id) return;
        if (!applyAudioTranscript(editor, blockId, target, result)) return;
        latest.current.onFinished();
      } catch (failure) {
        if (!mounted.current || attempt.current !== id) return;
        if (failure instanceof DOMException && failure.name === 'AbortError') return;
        setError(failure);
        setQuotaExceeded(isTranscriptionLimitError(failure));
      } finally {
        if (mounted.current && attempt.current === id) {
          running.current = false;
          setStage('idle');
        }
      }
    },
    [available, blockId, createSession, editor, language, speakerLabels, transcriptTabIndex]
  );

  useEffect(() => {
    const id = data.transcript_id;

    if (!available || hasTranscript || !id || resumedId.current === id || busy) return;
    if (data.transcription_type !== 'audioFile' && data.transcription_type !== 'urlSource') return;
    return whenImportRecoverable(awareness, data.transcript_writer_id, () => {
      resumedId.current = id;
      void run(undefined, id);
    });
  }, [available, awareness, busy, data.transcript_id, data.transcript_writer_id, data.transcription_type, hasTranscript, run]);

  useEffect(() => {
    // A recovered job on another device can replace this one during a
    // long poll. Free the shared session now so the new job can resume.
    if (!busy || (available && !hasTranscript && session.current?.ownsTarget())) return;
    attempt.current++;
    running.current = false;
    if (!available) resumedId.current = undefined;
    session.current?.suspend();
    setStage('idle');
  }, [available, busy, data.audio_file_path, data.transcript_id, data.transcription_type, hasTranscript, transcriptBlockId]);

  const cancel = useCallback(async () => {
    const cancelledAttempt = ++attempt.current;

    running.current = false;
    setStage('idle');
    setError(undefined);
    if (!session.current?.ownsTarget()) {
      // cancel() deletes the provider job. Stop only this client's polling.
      session.current?.suspend();
      session.current = undefined;
      return;
    }

    updateMeetingData(editor, blockId, { transcript_id: '', transcript_writer_id: undefined, recording_state: 'idle', transcription_type: 'none' });

    try {
      await session.current.cancel();
    } catch (failure) {
      if (mounted.current && attempt.current === cancelledAttempt) setError(failure);
    }
  }, [blockId, editor]);

  const importCaptions = useCallback((captions: YoutubeCaptionTranscript) => {
    if (!available || !mounted.current || running.current || latest.current.readOnly) return;
    const targetId = latest.current.transcriptBlockId;
    const currentData = readImportTarget(editor, blockId, targetId);

    // Another client can finish an import or start a job while the dialog is
    // fetching captions. Never replace its content or take over its saved job.
    if (!targetId || !currentData || currentData.transcript_id || currentData.audio_file_path) return;
    if (!captions.segments.length) return;
    const title = currentData.title?.trim();
    let applied = false;

    assertDocExists(editor.sharedRoot).transact(() => {
      applied = applyAudioTranscript(editor, blockId, targetId, {
        // Captions have no transcription-provider job to resume or delete.
        id: '',
        text: captions.segments.map((segment) => segment.text).join('\n\n'),
        language: captions.language,
        segments: captions.segments.map((segment) => ({ ...segment, speaker: '' })),
      });
      if (!applied) return;
      updateMeetingData(editor, blockId, {
        transcription_type: 'urlSource',
        transcript_language: captions.language,
        ...(!currentData.summary_language ? { summary_language: getSummaryLanguageCode(captions.language), summary_language_explicit: false } : {}),
        audio_file_path: '',
        selected_tab_index: transcriptTabIndex,
        youtube_caption_source: {
          video_id: captions.videoId,
          language: captions.language,
          is_auto_generated: captions.isAutoGenerated,
        },
        ...(!title || title === t('document.aiMeeting.titleDefault') ? { title: captions.title } : {}),
      });
    });
    if (!applied) return;
    session.current?.suspend();
    session.current = undefined;
    resumedId.current = undefined;
    setError(undefined);
    setErrorDismissed(false);
    latest.current.onFinished();
  }, [available, blockId, editor, t, transcriptTabIndex]);

  const setLanguage = (next: string) => {
    if (!available || busy) return;
    setLanguageState(next);
    if (!preferences) saveDefaultTranscriptLanguage(workspaceId, next);
    updateMeetingData(editor, blockId, { transcript_language: next });
  };

  const errorCode = error instanceof AudioTranscriptionError ? error.code : undefined;
  const errorDetail = error instanceof AudioTranscriptionError ? error.detail : error;
  const message = quotaExceeded
    ? canUpgrade
      ? t('document.aiMeeting.import.limitFree')
      : getErrorMessage(
          errorDetail,
          t(hosted ? 'document.aiMeeting.import.limitPaid' : 'document.aiMeeting.import.limitSelfHosted')
        )
    : errorCode === 'serviceError' && typeof errorDetail === 'string' && errorDetail.trim()
    ? errorDetail
    : errorCode
    ? t(`document.aiMeeting.import.errors.${errorCode}`)
    : error
    ? getErrorMessage(error, t('document.aiMeeting.import.errors.resultFailed'))
    : '';
  // A duration/allowance failure needs a different recording or more minutes.
  // Keep it non-retriable even if a focus refresh finds unused workspace time.
  const canRetry = !quotaExceeded && !recordingTooLong && !isTranscriptionLimitError(error) &&
    (Boolean(session.current?.canRetry) || Boolean(error && !session.current));

  return {
    workspaceId,
    reportError: (failure: AudioTranscriptionError) => {
      setError(failure);
      setErrorDismissed(false);
      setQuotaExceeded(isTranscriptionLimitError(failure));
      setPromotionDismissed(false);
    },
    available,
    speakerLabels,
    busy,
    stage,
    progress,
    error,
    errorDismissed,
    errorCode,
    message,
    usage,
    quotaExceeded,
    showPromotion: needsMoreMinutes && canUpgrade && !promotionDismissed,
    dismissPromotion: () => setPromotionDismissed(true),
    dismissError: () => {
      setError(undefined);
      setErrorDismissed(true);
      // Discard an unsubmitted recording so the next import starts fresh.
      // Persisted transcript jobs retain their existing recovery path.
      if (!busy && !latest.current.data.transcript_id) session.current = undefined;
      if (quotaExceeded) void reloadUsage();
    },
    canRetry,
    retry: () => canRetry ? (session.current?.canRetry ? run() : reloadUsage()) : Promise.resolve(),
    importSource: run,
    importCaptions,
    cancel,
    language,
    setLanguage,
  };
}

export type AIMeetingImportState = ReturnType<typeof useAIMeetingImport>;
