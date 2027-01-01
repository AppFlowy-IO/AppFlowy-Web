import isEqual from 'lodash-es/isEqual';
import { v4 as uuid } from 'uuid';

import {
  deleteMeetingBackup,
  listMeetingBackups,
  resolveMeetingBackup,
  type MeetingBackup,
  MeetingCheckpoint,
  type MeetingTarget,
} from '@/application/integrations/meeting-recovery';
import {
  type MeetingAudioSource,
  MeetingRecordingError,
  MeetingTranscription,
  type TranscriptionState,
} from '@/application/integrations/meeting-transcription';
import type { YjsEditor } from '@/application/slate-yjs';
import { getBlock, getChildrenArray } from '@/application/slate-yjs/utils/yjs';
import { type AIMeetingBlockData, type YDoc, YjsEditorKey } from '@/application/types';

import { hasEmptyTranscript, isLiveMeeting, isMeetingTranscript, readMeetingData, updateMeetingData } from './ai-meeting.import';
import { createLiveTranscriptWriter } from './ai-meeting.live-transcript';
import { getSummaryLanguageCode } from './ai-meeting.summary-language';

export interface ActiveRecording extends MeetingTarget {
  session: MeetingTranscription;
  state: Exclude<TranscriptionState, 'idle'>;
  inputIssue: () => 'noFrames' | 'noSound' | 'muted' | 'waiting' | undefined;
  backupUnavailable?: boolean;
  // A competing note can retry as soon as this session ends. Keep its warning
  // with the session so it cannot outlive it or replace a recovery error.
  blockedStart?: { target: MeetingTarget; failure: MeetingRecordingError };
}

interface MeetingDocument {
  editor: YjsEditor;
  transcriptId: string;
}

interface RecordingOptions extends MeetingDocument {
  target: MeetingTarget;
  transcriptTabIndex?: number;
  source: MeetingAudioSource;
  pendingDuration: number;
  language?: string;
  speakerLabels: boolean;
  onFinished?: () => void;
}

interface Snapshot {
  active?: ActiveRecording;
  error?: { target: MeetingTarget; failure: unknown; interruptedSessionId?: string };
  backups: MeetingBackup[];
  attached?: boolean;
  recoveryDocument?: MeetingDocument & { backupId: string; canRecover: boolean };
}

const key = (viewId: string, blockId: string) => JSON.stringify([viewId, blockId]);

const inputGraceMs = 4000;
const speechGraceMs = 8000;

// Use the same noise floor for the meter and the silent-input warning.
function audioLevel(frame: ArrayBuffer) {
  const samples = new Int16Array(frame);
  let sum = 0;

  for (const sample of samples) sum += sample * sample;
  const level = samples.length ? (Math.sqrt(sum / samples.length) / 32768) ** 0.4 : 0;
  const noiseFloor = 0.06;

  return Math.max(0, (level - noiseFloor) / (1 - noiseFloor));
}

export function matches(target: MeetingTarget | undefined, viewId: string, blockId: string) {
  return target?.viewId === viewId && target.blockId === blockId;
}

function canRecord(data?: AIMeetingBlockData): data is AIMeetingBlockData {
  // Captions have no provider job or audio file. An import can complete on
  // another client while the browser is waiting for microphone permission.
  return Boolean(
    data &&
      !data.transcript_id &&
      !data.audio_file_path &&
      !data.youtube_caption_source &&
      !(data.transcription_type === 'urlSource' && data.recording_state === 'recorded') &&
      !isLiveMeeting(data)
  );
}

function lastChild({ editor, transcriptId }: MeetingDocument) {
  const root = editor.sharedRoot;
  const block = getBlock(transcriptId, root);

  if (!block) return;
  const children = getChildrenArray(block.get(YjsEditorKey.block_children), root);

  return children.length ? children.get(children.length - 1) : undefined;
}

function hasRecoveryTarget({ editor, transcriptId }: MeetingDocument, backup: MeetingBackup, data: AIMeetingBlockData) {
  return data.transcription_type === 'realtime' &&
    (!backup.pending || backup.pending.transcriptId === transcriptId) &&
    isMeetingTranscript(editor, backup.blockId, transcriptId);
}

// Match the exact interrupted session, even if a page was copied, edited or
// recorded again since the local checkpoint was saved.
function finishInterruptedMeeting(note: MeetingDocument, backup: MeetingBackup, recover: boolean) {
  const { editor, transcriptId } = note;
  const { blockId, pending } = backup;
  const data = readMeetingData(editor, blockId);

  if (!data || data.web_recording_id !== backup.id || !isLiveMeeting(data) || data.transcript_id || data.audio_file_path)
    return;
  if (recover && !hasRecoveryTarget(note, backup, data)) return;
  const doc = editor.sharedRoot.doc;

  if (!doc) return;
  let recorded: boolean | undefined;

  doc.transact(() => {
    const previous = lastChild(note);

    if (recover && pending && pending.after === previous) {
      const written = createLiveTranscriptWriter(
        editor,
        blockId,
        transcriptId,
        data.speaker_labels !== false
      )(pending.text, undefined, pending.turn);

      if (!written) return;
    }

    recorded = Boolean(lastChild(note));

    updateMeetingData(editor, blockId, {
      recording_state: recorded ? 'recorded' : 'idle',
      web_recording_id: undefined,
    });
  });
  return recorded;
}

/** Lives at workspace scope. Only the shared Yjs root survives an editor unmount. */
export class MeetingRecorder {
  private snapshot: Snapshot = { backups: [] };
  private listeners = new Set<() => void>();
  private partial = '';
  private partialListeners = new Set<() => void>();
  private levelListeners = new Set<(level: number) => void>();
  private summaries = new Set<string>();
  private attempt = 0;
  private refreshId = 0;
  private interruptSession?: () => void;
  private abandonSession?: () => void;
  private attachments = 0;
  private deferred = new Set<string>();

  constructor(
    readonly workspaceId: string,
    private readonly userId?: string,
    private readonly retain?: (doc: YDoc) => (() => void) | undefined
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  // Only the meter needs live levels. Never store them in the
  // recording snapshot or wake the editor on each audio frame.
  subscribeAudioLevel(listener: (level: number) => void) {
    this.levelListeners.add(listener);
    return () => {
      this.levelListeners.delete(listener);
    };
  }

  // Only the inline transcript needs provisional words. Keep these updates
  // out of the snapshot used by the floating controls and other note blocks.
  getPartial = () => this.partial;

  subscribePartial = (listener: () => void) => {
    this.partialListeners.add(listener);
    return () => {
      this.partialListeners.delete(listener);
    };
  };

  private setPartial(text: string) {
    if (text === this.partial) return;
    this.partial = text;
    this.partialListeners.forEach((listener) => listener());
  }

  private publish(change: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...change };
    this.listeners.forEach((listener) => listener());
  }

  consumeSummary(viewId: string, blockId: string) {
    return this.summaries.delete(key(viewId, blockId));
  }

  dismissInterruption(id: string) {
    if (this.snapshot.error?.interruptedSessionId === id) this.publish({ error: undefined });
  }

  attach() {
    if (++this.attachments === 1) this.publish({ attached: true });
    return () => {
      if (--this.attachments === 0) this.publish({ attached: false });
    };
  }

  bindBackup(backup: MeetingBackup, document: MeetingDocument) {
    if (backup.discarded) {
      // A cached note can mount before Yjs delivers the interrupted session.
      // A false result still means we finished it, with no transcript.
      if (finishInterruptedMeeting(document, backup, false) === undefined) return;
      void deleteMeetingBackup(backup)
        .then(this.refresh)
        .catch(() => undefined);
      return;
    }

    if (this.snapshot.backups.find((item) => !item.discarded)?.id !== backup.id) return;
    const data = readMeetingData(document.editor, backup.blockId);
    const recoveryDocument = {
      ...document,
      backupId: backup.id,
      canRecover:
        data?.web_recording_id === backup.id && isLiveMeeting(data) && !data.transcript_id && !data.audio_file_path &&
        hasRecoveryTarget(document, backup, data),
    };

    const doc = document.editor.sharedRoot.doc;
    const detach = () => {
      doc?.off('destroy', detach);
      if (this.snapshot.recoveryDocument === recoveryDocument) this.publish({ recoveryDocument: undefined });
    };

    this.publish({ recoveryDocument });
    doc?.on('destroy', detach);
    return detach;
  }

  deferBackup(backup: MeetingBackup) {
    this.deferred.add(backup.id);
    this.publish({ backups: this.snapshot.backups.filter((entry) => entry.id !== backup.id) });
  }

  refresh = async () => {
    if (!this.userId) return;
    const current = ++this.refreshId;

    try {
      const backups = await listMeetingBackups(this.userId, this.workspaceId);

      if (current !== this.refreshId) return;
      const visible = backups.filter((entry) => !this.deferred.has(entry.id));

      if (!isEqual(this.snapshot.backups, visible)) this.publish({ backups: visible });
    } catch {
      // Browsers can forbid IndexedDB. Starting a recording will show a warning.
    }
  };

  async resolveBackup(backup: MeetingBackup, recover: boolean) {
    if (!this.userId || backup.workspaceId !== this.workspaceId) return;
    try {
      await resolveMeetingBackup(this.userId, backup, recover, (saved) => {
        const note = this.snapshot.recoveryDocument;

        if (!note || note.backupId !== saved.id) return false;
        const recorded = finishInterruptedMeeting(note, saved, recover);

        if (recorded && recover) this.summaries.add(key(saved.viewId, saved.blockId));
        return recorded !== undefined;
      });
    } finally {
      await this.refresh();
    }
  }

  interrupt = () => this.interruptSession?.();

  revoke = (payload?: { viewId?: string | null }) => {
    const { active } = this.snapshot;
    const id = payload?.viewId;

    if (id && active && [active.viewId, active.databaseViewId, active.databaseId, active.rowId].includes(id))
      this.abandonSession?.();
  };

  async start(options: RecordingOptions) {
    const { target, source, transcriptId, pendingDuration, language, speakerLabels, onFinished } = options;
    const { workspaceId, viewId, blockId } = target;

    if (workspaceId !== this.workspaceId) return;
    if (this.snapshot.active) {
      const blockedStart = { target, failure: new MeetingRecordingError('alreadyRecording') };

      this.publish({ active: { ...this.snapshot.active, blockedStart } });
      return;
    }

    const editor = { sharedRoot: options.editor.sharedRoot } as YjsEditor;
    const doc = editor.sharedRoot.doc;
    const read = () => readMeetingData(editor, blockId);
    const canStart = (data?: AIMeetingBlockData): data is AIMeetingBlockData =>
      canRecord(data) && (!doc || hasEmptyTranscript(editor, blockId, transcriptId));
    const initial = read();

    if (!canStart(initial)) return;
    const initialTail = doc && lastChild({ editor, transcriptId });
    const identify = speakerLabels && initial.speaker_labels !== false;
    const attempt = ++this.attempt;
    const id = uuid();
    let started = false;
    let hasTranscript = false;
    let lastFrameMs = 0;
    let lastSoundMs: number | undefined;
    let interrupted = false;
    let lost = false;
    let checkpoint: MeetingCheckpoint | undefined;
    const writeTurn = createLiveTranscriptWriter(editor, blockId, transcriptId, identify);
    const release = doc && this.retain?.(doc as YDoc);
    const current = () => this.snapshot.active?.session === session;
    // Read on the existing recording clock. Paused time doesn't count, and
    // the editor doesn't need a re-render for each 100 ms audio frame.
    const inputIssue: ActiveRecording['inputIssue'] = () => {
      const elapsed = session.elapsedMs;

      if (elapsed - lastFrameMs >= inputGraceMs) return 'noFrames';
      if (session.microphoneMuted && elapsed >= inputGraceMs) return 'muted';
      if (hasTranscript || this.partial) return;
      if (elapsed - (lastSoundMs ?? 0) >= inputGraceMs) return 'noSound';
      if (elapsed >= speechGraceMs) return 'waiting';
    };

    const update = (change: Partial<ActiveRecording>) => {
      const { active } = this.snapshot;

      if (active?.session === session) this.publish({ active: { ...active, ...change } });
    };

    const warn = () => update({ backupUnavailable: true });
    const fail = (failure: unknown, interruptedSessionId?: string) => {
      // A late billing or checkpoint failure must not hide why capture stopped.
      if (this.attempt !== attempt || this.snapshot.error?.interruptedSessionId) return;
      if (failure instanceof DOMException && failure.name === 'AbortError') return;
      this.publish({ error: { target, failure, interruptedSessionId } });
    };

    const interrupt = () => {
      if (!current()) return;
      interrupted = true;
      void session.stop();
    };

    const abandon = () => {
      lost = true;
      interrupt();
    };

    const checkOwnership = () => {
      if (!current() || lost) return;
      const data = read();

      // Desktop can start the same note while the browser is waiting for
      // permissions or its streaming token. Release any tracks immediately.
      if (!started) {
        // Reading the entire Slate tree starts nested Yjs transactions.
        // Watch the tail here and check the text again before capture.
        if (!canRecord(data) || !isMeetingTranscript(editor, blockId, transcriptId) ||
            lastChild({ editor, transcriptId }) !== initialTail) abandon();
        return;
      }

      if (
        data?.web_recording_id !== id ||
        !isLiveMeeting(data) ||
        data.transcript_id ||
        data.audio_file_path ||
        !isMeetingTranscript(editor, blockId, transcriptId)
      )
        abandon();
    };

    const finish = () => {
      if (!current()) return;
      doc?.off('afterTransaction', checkOwnership);
      doc?.off('destroy', abandon);
      if (started && !lost && read()?.web_recording_id === id) {
        updateMeetingData(editor, blockId, {
          web_recording_id: undefined,
          recording_state: hasTranscript ? 'recorded' : 'idle',
        });
        if (hasTranscript && !interrupted) {
          if (onFinished) onFinished();
          else this.summaries.add(key(viewId, blockId));
        } else if (!hasTranscript && !interrupted && (lastSoundMs !== undefined || session.elapsedMs >= inputGraceMs)) {
          const heardSound = lastSoundMs !== undefined;
          const reason = inputIssue() === 'noFrames' ? 'captureFailed' : heardSound ? 'noSpeech' : 'noSound';

          interrupted = heardSound;
          fail(new MeetingRecordingError(reason), interrupted ? id : undefined);
        }
      }

      release?.();
      this.interruptSession = undefined;
      this.abandonSession = undefined;
      this.setPartial('');
      this.publish({ active: undefined });
      void checkpoint
        ?.close(started && interrupted)
        .then(this.refresh)
        .catch(fail);
    };

    const session = new MeetingTranscription(workspaceId, {
      onReady: async () => {
        if (!current() || lost) return;
        if (!this.userId) throw new MeetingRecordingError('backupFailed');
        const backup = new MeetingCheckpoint(this.userId, target, id, warn);

        try {
          await backup.begin();
        } catch {
          // A crash without a session record would leave a live marker in
          // the shared document that no client could safely finalize.
          throw new MeetingRecordingError('backupFailed');
        }

        if (current() && !lost && this.snapshot.active?.state === 'starting') checkpoint = backup;
        else await backup.close(false);
      },
      onState: (state) => {
        if (!current()) return;
        if (state === 'idle') return finish();
        if (lost) return;
        if (state === 'recording' && started) lastFrameMs = session.elapsedMs;
        if (state === 'recording' && this.snapshot.error) this.publish({ error: undefined });
        if (state === 'recording' && !started) {
          const data = read();

          if (!canStart(data)) return abandon();
          started = true;
          updateMeetingData(editor, blockId, {
            web_recording_id: id,
            recording_state: 'recording',
            // Select once on successful capture. Pausing or resuming must preserve a switch to Notes.
            ...(options.transcriptTabIndex !== undefined && { selected_tab_index: options.transcriptTabIndex }),
            transcription_type: 'realtime',
            speaker_labels: identify,
            transcript_language: language || 'auto',
            ...(language && language !== 'auto' && !data.summary_language
              ? { summary_language: getSummaryLanguageCode(language), summary_language_explicit: false }
              : {}),
            date: data.date ?? new Date().toISOString(),
            auto_start_recording: false,
            show_notes_directly: true,
          });
        } else if (started && !lost && (state === 'paused' || state === 'recording')) {
          updateMeetingData(editor, blockId, { recording_state: state });
          if (state === 'paused') void checkpoint?.flush();
        }

        update({ state });
      },
      onAudio: (data, sampleRate) => {
        checkpoint?.audio(data, sampleRate);
        if (!current() || lost || this.snapshot.active?.state !== 'recording') return;
        const level = audioLevel(data);

        lastFrameMs = session.elapsedMs;
        if (level > 0) lastSoundMs = lastFrameMs;
        this.levelListeners.forEach((listener) => listener(level));
      },
      onPartial: (partial, turn) => {
        if (!current() || lost) return;
        checkpoint?.partial(
          partial ? { text: partial, turn, transcriptId, after: lastChild({ editor, transcriptId }) } : undefined
        );
        this.setPartial(partial);
      },
      onTranscript: (text, order, turn) => {
        if (current() && started && !lost && writeTurn(text, order, turn)) hasTranscript = true;
      },
      onError: (failure, recoverable) => {
        if (!current() || lost) return;
        if (!recoverable) interrupted = true;
        fail(failure, started && !recoverable ? id : undefined);
      },
      onPendingDuration: (seconds) => {
        if (!current() || lost) return;
        const data = read();

        if (started || (pendingDuration && canStart(data) && data.pending_billing_duration === pendingDuration)) {
          updateMeetingData(editor, blockId, { pending_billing_duration: seconds });
        }
      },
    });

    this.interruptSession = interrupt;
    this.abandonSession = abandon;
    doc?.on('destroy', abandon);
    doc?.on('afterTransaction', checkOwnership);
    this.publish({
      active: { ...target, session, inputIssue, state: 'starting' },
      error: undefined,
    });
    try {
      await session.start(source, pendingDuration, language, identify);
    } catch (error) {
      finish();
      fail(error);
    }
  }
}
