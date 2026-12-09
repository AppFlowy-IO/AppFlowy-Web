import { expect, type Page } from '@playwright/test';

interface ChatProgressStream {
  requests: number[];
  emit: (frame: Record<string, unknown>, close: boolean) => void;
}

declare global {
  interface Window {
    testChatProgress?: ChatProgressStream;
  }
}

/** Playwright route.fulfill buffers the whole body. Drive separate NDJSON chunks through Web's
 * real stream reader while the Cloud API owns the questions, settings, answers, and history. */
export async function installChatProgressStream(page: Page, path: string) {
  await page.evaluate((answerPath) => {
    const nativeFetch = window.fetch.bind(window);
    const fixture: ChatProgressStream = {
      requests: [],
      emit: () => { throw new Error('No chat answer stream is open'); },
    };

    window.testChatProgress = fixture;
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);

      if (new URL(url, location.href).pathname !== answerPath) return nativeFetch(input, init);
      const headers = new Headers(init?.headers);

      if (!headers.get('Accept')?.includes('application/x-ndjson; chat-progress=1')) {
        throw new Error('Incremental chat progress was not negotiated');
      }
      fixture.requests.push(JSON.parse(String(init?.body)).question_id as number);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          fixture.emit = (frame, close) => {
            controller.enqueue(new TextEncoder().encode(JSON.stringify(frame) + '\n'));
            if (close) controller.close();
          };
        },
      });

      return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'application/x-ndjson' } }));
    };
  }, path + '/answer/stream');
}

export async function emitChatFrame(page: Page, frame: Record<string, unknown>, close = false) {
  await page.evaluate(({ frame, close }) => window.testChatProgress!.emit(frame, close), { frame, close });
}

export async function expectStreamRequests(page: Page, ids: number[]) {
  await expect.poll(() => page.evaluate(() => window.testChatProgress?.requests)).toEqual(ids);
}
