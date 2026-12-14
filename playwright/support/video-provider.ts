import { Page } from '@playwright/test';

/** Mock only Vimeo's SDK/network boundary. The real ReactPlayer, editor,
 * cross-origin iframe, menus and pointer capture stay in use. */
export async function mockVideoProvider(page: Page, delayedTitle = false) {
  await page.route('https://player.vimeo.com/video/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<body style="margin:0;background:#234;color:white"><button onclick="this.textContent='Playing'">Play provider video</button><div style="height:1200px">Video provider fixture</div><p>Last frame</p></body>`,
    })
  );
  await page.addInitScript(
    ({ delayedTitle }) => {
      Object.defineProperty(window, 'Vimeo', {
        value: {
          Player: class {
            loaded: Promise<void>;
            constructor(container: HTMLElement) {
              const iframe = document.createElement('iframe');
              iframe.title = 'Provider video';
              iframe.src = 'https://player.vimeo.com/video/123456';
              this.loaded = new Promise((resolve) => iframe.addEventListener('load', () => resolve(), { once: true }));
              container.appendChild(iframe);
            }
            ready() {
              return this.loaded;
            }
            on(event: string, handler: () => void) {
              if (event === 'loaded') void this.loaded.then(handler);
            }
            getVideoTitle() {
              return delayedTitle
                ? new Promise<string>((resolve) => {
                    document.addEventListener('test-provider-title', () => resolve('Ocean waves'), { once: true });
                  })
                : Promise.resolve('Ocean waves');
            }
            getDuration() {
              return Promise.resolve(30);
            }
            setVolume() {}
            setMuted() {}
            setLoop() {}
            setPlaybackRate() {}
            pause() {}
            unload() {}
          },
        },
      });
    },
    { delayedTitle }
  );
}
