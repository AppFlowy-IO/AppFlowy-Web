/** How long to wait before something is tried again: longer every time. */
export const FIRST_PAUSE_MS = 2_000;
export const LONGEST_PAUSE_MS = 10 * 60_000;

/** Waits, but not longer than until the browser is online again. */
export function pauseOrOnline(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('online', done);
      signal?.removeEventListener('abort', done);
      resolve();
    };

    const timer = setTimeout(done, ms);

    window.addEventListener('online', done);
    signal?.addEventListener('abort', done);
    if (signal?.aborted) done();
  });
}

/**
 * Tries something until it works, for what just failed and nothing tells when it is possible: after two
 * seconds, after twice as long every time, and when the browser is online again. `attempt` tells whether
 * there is nothing left to do. An error means that it does not work yet.
 */
export async function tryAgain(attempt: () => Promise<boolean>, signal: AbortSignal): Promise<void> {
  for (let pauseMs = FIRST_PAUSE_MS; ; pauseMs = Math.min(pauseMs * 2, LONGEST_PAUSE_MS)) {
    await pauseOrOnline(pauseMs, signal);
    if (signal.aborted || (await attempt().catch(() => false))) return;
  }
}

/**
 * Names the keys that need another look: two seconds after they were added, and then after twice as long
 * every time, until they are deleted. One timer serves all of them.
 */
export class Reminders {
  private readonly keys = new Map<string, { dueAt: number; pauseMs: number }>();
  private timer?: ReturnType<typeof setTimeout>;
  private nextAt = Infinity;

  constructor(private readonly remind: (keys: string[]) => void) {}

  /** A key that is there already keeps its time. */
  add(key: string) {
    if (this.keys.has(key)) return;
    this.keys.set(key, { dueAt: Date.now() + FIRST_PAUSE_MS, pauseMs: FIRST_PAUSE_MS });
    // The others may have a longer pause.
    this.waitUntil(Math.min(Date.now() + FIRST_PAUSE_MS, this.nextAt));
  }

  delete(key: string) {
    if (this.keys.delete(key) && this.keys.size === 0) this.waitUntil(Infinity);
  }

  clear() {
    this.keys.clear();
    this.waitUntil(Infinity);
  }

  private waitUntil(time: number) {
    if (time === this.nextAt) return;
    clearTimeout(this.timer);
    this.nextAt = time;
    if (time !== Infinity) this.timer = setTimeout(() => this.look(), Math.max(0, time - Date.now()));
  }

  private look() {
    const now = Date.now();
    const due: string[] = [];
    let next = Infinity;

    this.keys.forEach((entry, key) => {
      if (entry.dueAt <= now) {
        due.push(key);
        entry.pauseMs = Math.min(entry.pauseMs * 2, LONGEST_PAUSE_MS);
        entry.dueAt = now + entry.pauseMs;
      }

      next = Math.min(next, entry.dueAt);
    });
    this.nextAt = Infinity;
    this.waitUntil(next);
    if (due.length > 0) this.remind(due);
  }
}
