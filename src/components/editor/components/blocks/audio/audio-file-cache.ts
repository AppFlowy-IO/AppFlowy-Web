import { fetchFile } from '@/utils/download';

/** A protected download that receives no bytes for this long is abandoned. */
export const AUDIO_DOWNLOAD_STALL_MS = 30_000;
// Received bytes move into browser-managed Blob storage in batches, so a long
// recording is not held twice in JavaScript memory while it downloads.
const BATCH_BYTES = 4 * 1024 * 1024;

type Download = { promise: Promise<Blob>; controller: AbortController };
type Entry = { holders: number; blob?: Blob; download?: Download };

const entries = new Map<string, Entry>();

export interface AudioFileLease {
  /**
   * Resolves the file's bytes, downloading them if no holder has yet. Aborting
   * `signal` stops waiting without cancelling a download other holders share.
   * `fresh` discards bytes an earlier download completed.
   */
  load(signal?: AbortSignal, options?: { fresh?: boolean }): Promise<Blob>;
  release(): void;
}

const cancelled = () => new DOMException('Cancelled', 'AbortError');

function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(cancelled());
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(cancelled());

    signal.addEventListener('abort', abort, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

async function readBody(response: Response, signal: AbortSignal, progress: () => void): Promise<Blob> {
  const reader = response.body?.getReader();

  // Browsers always expose the body stream; only some test doubles lack it.
  if (!reader) return response.blob();
  const stop = () => void reader.cancel().catch(() => undefined);
  const parts: Blob[] = [];
  let batch: BlobPart[] = [];
  let size = 0;

  signal.addEventListener('abort', stop, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();

      // Cancelling a reader ends it as if it had finished. Never return a
      // truncated file for an aborted download.
      if (signal.aborted) throw cancelled();
      if (done) break;
      if (!value?.byteLength) continue;
      progress();
      batch.push(value);
      size += value.byteLength;
      if (size >= BATCH_BYTES) {
        parts.push(new Blob(batch));
        batch = [];
        size = 0;
      }
    }
  } finally {
    signal.removeEventListener('abort', stop);
  }

  parts.push(new Blob(batch));
  return new Blob(parts, { type: response.headers?.get('Content-Type') || '' });
}

async function download(source: string, controller: AbortController): Promise<Blob> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A long recording on a slow connection may need minutes. Only a download
  // that stops making progress fails.
  const progress = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), AUDIO_DOWNLOAD_STALL_MS);
  };

  progress();
  try {
    const response = await untilAborted(fetchFile(source, controller.signal), controller.signal);

    if (!response.ok) throw new Error('Audio unavailable');
    progress();
    return await readBody(response, controller.signal, progress);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Shares one authenticated download of a protected audio file between its
 * player, AI actions and Download, scoped to the signed-in account. Holding a
 * lease starts nothing; `load` does. The bytes stay available while any holder
 * remains, and the last release cancels an unfinished download.
 */
export function retainAudioFile(source: string, owner = ''): AudioFileLease {
  const key = JSON.stringify([owner, source]);
  let entry = entries.get(key);

  if (!entry) entries.set(key, (entry = { holders: 0 }));
  const held = entry;
  let released = false;

  held.holders++;
  return {
    load(signal, { fresh = false } = {}) {
      if (released) return Promise.reject(cancelled());
      // A download in progress is already fresh: share it.
      if (fresh) held.blob = undefined;
      if (held.blob) return untilAborted(Promise.resolve(held.blob), signal);
      if (!held.download) {
        const controller = new AbortController();
        const current: Download = { controller, promise: download(source, controller) };

        held.download = current;
        current.promise.then(
          (blob) => {
            if (held.download !== current) return;
            held.blob = blob;
            held.download = undefined;
          },
          () => {
            // A failed download is not cached: the next load tries again.
            if (held.download === current) held.download = undefined;
          }
        );
      }

      return untilAborted(held.download.promise, signal);
    },
    release() {
      if (released) return;
      released = true;
      held.holders--;
      // An effect can release and retain the same file within one commit.
      // Keep the bytes until that commit has settled.
      void Promise.resolve().then(() => {
        if (held.holders > 0) return;
        held.download?.controller.abort();
        held.download = undefined;
        held.blob = undefined;
        if (entries.get(key) === held) entries.delete(key);
      });
    },
  };
}
