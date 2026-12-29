import type { MentionablePerson } from '@/application/types';

const indexes = new WeakMap<readonly MentionablePerson[], ReadonlyMap<string, MentionablePerson>>();

/** Person cells and their rollups use person IDs, distinct from attribution UIDs. */
export function getPersonIndex(users: readonly MentionablePerson[]): ReadonlyMap<string, MentionablePerson> {
  const cached = indexes.get(users);

  if (cached) return cached;
  const index = new Map<string, MentionablePerson>();

  users.forEach((user) => index.set(user.person_id, user));
  indexes.set(users, index);
  return index;
}
