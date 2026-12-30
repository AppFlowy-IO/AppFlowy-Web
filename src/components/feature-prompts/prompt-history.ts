// Keep prompts usable for this tab when the browser blocks persistent storage.
type History = number | 'dismissed';
const unsaved = new Map<string, History>();

export function promptHistoryKey(userId: string, id: string, revision = '1') {
  return 'appflowy:feature-prompt:' + JSON.stringify([userId, id, revision]);
}

function readHistory(key: string): History {
  const fallback = unsaved.get(key) ?? 0;

  try {
    const saved = localStorage.getItem(key);

    if (saved === 'dismissed' || fallback === 'dismissed') return 'dismissed';
    const count = Number(saved);

    return Number.isSafeInteger(count) ? Math.max(fallback, count) : fallback;
  } catch {
    return fallback;
  }
}

export function saveHistory(key: string, value: History) {
  try {
    localStorage.setItem(key, String(value));
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
  }
}

export function remainingDisplay(key: string, limit: number | 'always', reserve = false) {
  const previous = readHistory(key);

  if (previous === 'dismissed' || (limit !== 'always' && previous >= limit)) return false;
  if (reserve && limit !== 'always') saveHistory(key, previous + 1);
  return true;
}
