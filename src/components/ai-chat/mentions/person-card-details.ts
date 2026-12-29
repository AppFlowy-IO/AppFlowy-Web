/**
 * What the card of a mentioned person works out from the roster's entry for them.
 * Nothing here asks for anything, and nothing here depends on React.
 */
import { type MentionablePerson, MentionPersonRole } from '@/application/types';
import { isSameUserUid, type UserUid } from '@/application/user-uid';

export type PersonRole = 'owner' | 'member' | 'guest';

/**
 * What a person is in the workspace. The roster lists the owner as a member, so the owner is told
 * by the workspace's own record of who owns it. `undefined` for someone the roster lists as
 * neither a member nor a guest.
 */
export function personRole(person: Pick<MentionablePerson, 'uid' | 'role'>, ownerUid: UserUid): PersonRole | undefined {
  switch (person.role) {
    case MentionPersonRole.Member:
      return isSameUserUid(person.uid, ownerUid) ? 'owner' : 'member';
    case MentionPersonRole.Guest:
      return 'guest';
    case MentionPersonRole.Contact:
      return undefined;
  }
}

/** What stands for a person: a picture to load, an emoji to write, or nothing but their initial. */
export type PersonAvatar = { kind: 'image'; src: string } | { kind: 'emoji'; emoji: string } | { kind: 'initial' };

const IMAGE_SOURCE = /^(https?:\/\/|\/|data:|blob:)/i;

/**
 * Reads a roster avatar. It holds the address of a picture, or the bare emoji that the profile's
 * emoji tab saves in its place.
 */
export function personAvatar(avatar: string | null | undefined): PersonAvatar {
  const value = avatar?.trim();

  if (!value) return { kind: 'initial' };
  return IMAGE_SOURCE.test(value) ? { kind: 'image', src: value } : { kind: 'emoji', emoji: value };
}
