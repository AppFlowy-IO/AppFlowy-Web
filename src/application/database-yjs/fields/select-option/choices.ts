import { YjsDatabaseKey } from '@/application/types';

import type { SelectOption, SelectTypeOption } from './select_option.type';
import type * as Y from 'yjs';

const idsKey = 'select_choice_ids';
const choiceKey = 'select_choice:';

function order(options: SelectOption[]) {
  return JSON.stringify(options.map((option) => option.id));
}

// Older clients rewrite only content. Respect a changed list, including intentional deletions.
export function readChoices(map: Y.Map<unknown>, content: string): SelectTypeOption {
  const current = JSON.parse(content) as SelectTypeOption;

  const snapshot = map.get(idsKey);

  if (typeof snapshot !== 'string' || snapshot !== order(current.options)) return current;

  const visible = new Set(current.options.map(({ id }) => id));
  const extras = new Map<string, SelectOption>();

  for (const [key, raw] of map.entries()) {
    if (!key.startsWith(choiceKey) || typeof raw !== 'string') continue;
    const id = key.slice(choiceKey.length);

    if (visible.has(id)) continue;
    try {
      const choice = JSON.parse(raw) as SelectOption;

      if (choice?.id === id && typeof choice.name === 'string') extras.set(id, choice);
    } catch {
      // A damaged supplemental entry must not prevent rendering the existing list.
    }
  }

  for (const id of Array.from(extras.keys()).sort()) {
    const option = extras.get(id);

    if (option) current.options.push(option);
  }

  return current;
}

// Row cells refer to individual IDs. Concurrent writes to just the JSON string lose one list,
// so give newly added choices independent keys in the same Yjs transaction.
export function writeChoices(map: Y.Map<unknown>, next: SelectTypeOption) {
  const raw = map.get(YjsDatabaseKey.content);
  const previous = typeof raw === 'string' ? (JSON.parse(raw) as SelectTypeOption).options : [];
  const compatible = map.get(idsKey) === order(previous);
  const seen = new Set(previous.map((item) => item.id));
  const retained = new Set(next.options.map((item) => item.id));

  for (const key of Array.from(map.keys())) {
    if (key.startsWith(choiceKey) && (!compatible || !retained.has(key.slice(choiceKey.length)))) map.delete(key);
  }

  let tracked = false;

  for (const choice of next.options) {
    const key = choiceKey + choice.id;

    if (!seen.has(choice.id) || (compatible && map.has(key))) {
      const value = JSON.stringify(choice);

      if (map.get(key) !== value) map.set(key, value);
      tracked = true;
    }
  }

  const ids = order(next.options);

  if (tracked && map.get(idsKey) !== ids) map.set(idsKey, ids);
  if (!tracked && map.has(idsKey)) map.delete(idsKey);
  map.set(YjsDatabaseKey.content, JSON.stringify(next));
}
