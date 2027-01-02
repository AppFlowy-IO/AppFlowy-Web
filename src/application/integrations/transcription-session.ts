import type { Awareness } from 'y-protocols/awareness';

let active: { owner: object; signal?: AbortSignal } | undefined;
const waiting = new Set<() => void>();

/** File imports and live meetings share Flutter's single-transcription guard. */
export function hasActiveTranscription() {
  return Boolean(active && !active.signal?.aborted);
}

export function acquireTranscription(owner: object, signal?: AbortSignal) {
  if (hasActiveTranscription()) return false;
  active = { owner, signal };
  return true;
}

/** Defer saved imports while a recording or another import owns the session. */
export function whenTranscriptionAvailable(resume: () => void) {
  if (!hasActiveTranscription()) return resume();
  waiting.add(resume);
  return () => {
    waiting.delete(resume);
  };
}

export function releaseTranscription(owner: object) {
  if (active?.owner !== owner) return;
  active = undefined;
  for (const resume of waiting) {
    waiting.delete(resume);
    resume();
    if (hasActiveTranscription()) break;
  }
}

// An accepted job syncs before its paragraphs. Two clients writing the same
// result concurrently give Yjs two distinct lists of speaker blocks to merge.
// Presence and document updates travel separately, so allow presence to catch
// up on open and on brief disconnects before taking over an abandoned job.
const RECOVERY_GRACE_MS = 10_000;

export function whenImportRecoverable(awareness: Awareness | undefined, writer: number | undefined, resume: () => void) {
  if (writer === undefined || writer === awareness?.clientID) return whenTranscriptionAvailable(resume);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let dequeue: ReturnType<typeof whenTranscriptionAvailable>;

  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
    dequeue?.();
    dequeue = undefined;
  };

  const check = () => {
    // Leaving a document clears metadata but retains a device entry.
    if (awareness?.getStates().get(writer)?.metadata) {
      stop();
    } else if (timer === undefined) {
      timer = setTimeout(() => {
        dequeue = whenTranscriptionAvailable(resume);
      }, RECOVERY_GRACE_MS);
    }
  };

  awareness?.on('change', check);
  check();
  return () => {
    awareness?.off('change', check);
    stop();
  };
}
