import { pauseOrOnline, Reminders, tryAgain } from '../try-again';

describe('tryAgain', () => {
  const start = new Date(2026, 11, 27, 12, 0).getTime();
  const seconds = () => Math.round((Date.now() - start) / 1_000);
  let stop: AbortController;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(start);
    stop = new AbortController();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  /** When something was tried that never works, or only from a time on. */
  const attempts = (worksAfter = Infinity, takesMs = 0) => {
    const at: number[] = [];

    void tryAgain(async () => {
      at.push(seconds());
      if (takesMs) await pauseOrOnline(takesMs);
      return seconds() >= worksAfter;
    }, stop.signal);
    return at;
  };

  it('waits twice as long every time, but not longer than ten minutes', async () => {
    const at = attempts();

    await jest.advanceTimersByTimeAsync(2_300_000);
    expect(at).toEqual([2, 6, 14, 30, 62, 126, 254, 510, 1_022, 1_622, 2_222]);
  });

  it('begins to wait when an attempt has ended', async () => {
    const at = attempts(Infinity, 5_000);

    await jest.advanceTimersByTimeAsync(40_000);
    expect(at).toEqual([2, 11, 24]);
  });

  it('ends as soon as it works', async () => {
    const at = attempts(10);

    await jest.advanceTimersByTimeAsync(3_600_000);
    expect(at).toEqual([2, 6, 14]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('goes on after an error', async () => {
    const attempt = jest.fn().mockRejectedValueOnce(new Error('Not yet')).mockResolvedValue(true);

    void tryAgain(attempt, stop.signal);
    await jest.advanceTimersByTimeAsync(3_600_000);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('does not wait any longer when the browser is online again', async () => {
    const at = attempts();

    await jest.advanceTimersByTimeAsync(100_000);
    window.dispatchEvent(new Event('online'));
    await jest.advanceTimersByTimeAsync(0);
    expect(at).toEqual([2, 6, 14, 30, 62, 100]);
  });

  it('leaves nothing behind when it is stopped', async () => {
    const at = attempts();

    await jest.advanceTimersByTimeAsync(3_000);
    stop.abort();
    await jest.advanceTimersByTimeAsync(0);
    expect(jest.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event('online'));
    await jest.advanceTimersByTimeAsync(3_600_000);
    expect(at).toEqual([2]);
  });
});

describe('Reminders', () => {
  const start = new Date(2026, 11, 27, 12, 0).getTime();
  /** What was due, and when. */
  let due: string[];
  let reminders: Reminders;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(start);
    due = [];
    reminders = new Reminders((keys) => due.push(`${keys.join(' ')} at ${(Date.now() - start) / 1_000}`));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

  it('names a key less and less often until it is deleted', async () => {
    reminders.add('a');
    await pass(40_000);
    expect(due).toEqual(['a at 2', 'a at 6', 'a at 14', 'a at 30']);
    reminders.delete('a');
    await pass(3_600_000);
    expect(due).toHaveLength(4);
  });

  it('does not wait longer than ten minutes', async () => {
    reminders.add('a');
    await pass(2_300_000);
    expect(due.slice(-3)).toEqual(['a at 1022', 'a at 1622', 'a at 2222']);
  });

  it('has one timer for all keys, and every key its own time', async () => {
    for (let key = 0; key < 100; key += 1) reminders.add('early');
    await pass(5_000);
    reminders.add('late');
    reminders.add('early');
    expect(jest.getTimerCount()).toBe(1);
    await pass(10_000);
    expect(due).toEqual(['early at 2', 'early at 6', 'late at 7', 'late at 11', 'early at 14']);
  });

  it('leaves no timer behind when nothing is left', async () => {
    ['a', 'b'].forEach((key) => reminders.add(key));
    reminders.delete('a');
    expect(jest.getTimerCount()).toBe(1);
    reminders.delete('b');
    expect(jest.getTimerCount()).toBe(0);
    ['a', 'b'].forEach((key) => reminders.add(key));
    reminders.clear();
    expect(jest.getTimerCount()).toBe(0);
    await pass(3_600_000);
    expect(due).toEqual([]);
  });

  it('can be changed while it names what is due', async () => {
    const named: string[][] = [];
    const list: Reminders = new Reminders((keys) => {
      named.push(keys);
      keys.forEach((key) => list.delete(key));
      if (named.length === 1) list.add('c');
    });

    ['a', 'b'].forEach((key) => list.add(key));
    await pass(3_600_000);
    expect(named).toEqual([['a', 'b'], ['c']]);
    expect(jest.getTimerCount()).toBe(0);
  });
});
