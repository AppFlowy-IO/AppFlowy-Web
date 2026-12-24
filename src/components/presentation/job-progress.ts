import { getAxiosInstance } from '@/application/services/js-services/http';
import { captureTokenSession, isTokenSessionCurrent } from '@/application/session/token';

import { slideStages, type JobStatus, type PresentationScope, type SlideStage } from './server-contract';

const IDLE_MS = 25000;
const MAX_FRAME = 4096;

/**
 * Read only stage notifications. Every exit, including "done", returns to an
 * authenticated status read. The stream never authorizes opening an artifact.
 * Resolves to true when the server reported "done". It answers only the author of the job.
 */
export async function watchSlideProgress(
  scope: Pick<PresentationScope, 'workspaceId'>,
  job: Pick<JobStatus, 'id'>,
  signal: AbortSignal | undefined,
  emit: (stage: SlideStage) => void
): Promise<boolean> {
  const client = getAxiosInstance();

  if (!client || signal?.aborted || typeof TextDecoder === 'undefined') return false;
  const session = captureTokenSession();
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const close = () => {
    controller.abort();
    void reader?.cancel().catch(() => undefined);
  };

  const resetIdle = () => {
    clearTimeout(timer);
    timer = setTimeout(close, IDLE_MS);
  };

  signal?.addEventListener('abort', close, { once: true });
  resetIdle();
  try {
    // Use the shared bearer/refresh transport. Native EventSource cannot add its headers.
    const url = `/api/presentation/${encodeURIComponent(scope.workspaceId)}/jobs/${encodeURIComponent(job.id)}/events`;
    const response = await client.request<ReadableStream<Uint8Array>>({
      url, method: 'GET', adapter: 'fetch', responseType: 'stream', signal: controller.signal,
      skipResponseCache: true, skipTransportRetry: true, headers: { Accept: 'text/event-stream' },
    });

    if (response.status !== 200 || String(response.headers['content-type']).split(';')[0].trim() !== 'text/event-stream') return false;
    reader = response.data.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (!controller.signal.aborted && isTokenSessionCurrent(session)) {
      const chunk = await reader.read();

      if (chunk.done || controller.signal.aborted || !isTokenSessionCurrent(session)) return false;
      buffer = (buffer + decoder.decode(chunk.value, { stream: true })).replace(/\r\n/g, '\n');
      let end: number;

      while ((end = buffer.indexOf('\n\n')) >= 0) {
        if (end > MAX_FRAME) return false;
        const frame = buffer.slice(0, end);

        buffer = buffer.slice(end + 2);
        resetIdle();
        if (frame.startsWith(':')) continue;
        if (!frame.startsWith('data:')) return false;
        const event = JSON.parse(frame.slice(5)) as { id?: string; stage?: string };

        if (event.id !== job.id) return false;
        if (event.stage === 'done') return true;
        const stage = slideStages.find((value) => value === event.stage);

        if (!stage) return false;
        emit(stage);
        if (controller.signal.aborted || !isTokenSessionCurrent(session)) return false;
      }

      if (buffer.length > MAX_FRAME) return false;
    }
  } catch {
    // Proxies can buffer or terminate SSE. Poll the same job on any stream failure.
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', close);
    close();
  }

  return false;
}
