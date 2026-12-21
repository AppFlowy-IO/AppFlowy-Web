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
