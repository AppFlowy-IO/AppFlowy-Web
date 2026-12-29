import { MentionPersonRole } from '@/application/types';

import { personAvatar, personRole } from '../person-card-details';

describe('what a person is in the workspace', () => {
  const OWNER_UID = '626259007224418304';

  it.each<[string, MentionPersonRole, string | number, string | number | undefined, string | undefined]>([
    ['a member', MentionPersonRole.Member, '7', OWNER_UID, 'member'],
    ['the owner, whom the roster lists as a member', MentionPersonRole.Member, OWNER_UID, OWNER_UID, 'owner'],
    // The workspace gives its owner as a number, which cannot hold every digit of a user id.
    ['the owner, by a rounded id', MentionPersonRole.Member, OWNER_UID, Number(OWNER_UID), 'owner'],
    ['a member of a workspace whose owner is not known', MentionPersonRole.Member, '7', undefined, 'member'],
    ['a guest', MentionPersonRole.Guest, '7', OWNER_UID, 'guest'],
    ['a contact, who is neither', MentionPersonRole.Contact, '7', OWNER_UID, undefined],
    ['someone with a role a newer server gave', 9 as MentionPersonRole, '7', OWNER_UID, undefined],
  ])('is %s', (_case, role, uid, ownerUid, expected) => {
    expect(personRole({ uid, role }, ownerUid)).toBe(expected);
  });
});

describe('what stands for a person', () => {
  it.each<[string | null | undefined, ReturnType<typeof personAvatar>]>([
    ['https://example.com/annie.png', { kind: 'image', src: 'https://example.com/annie.png' }],
    ['HTTP://example.com/annie.png', { kind: 'image', src: 'HTTP://example.com/annie.png' }],
    ['/api/file_storage/workspace/v1/blob/avatar', { kind: 'image', src: '/api/file_storage/workspace/v1/blob/avatar' }],
    ['data:image/png;base64,AAAA', { kind: 'image', src: 'data:image/png;base64,AAAA' }],
    ['blob:https://example.com/1', { kind: 'image', src: 'blob:https://example.com/1' }],
    ['🦊', { kind: 'emoji', emoji: '🦊' }],
    [' 👩‍🚀 ', { kind: 'emoji', emoji: '👩‍🚀' }],
    ['', { kind: 'initial' }],
    ['   ', { kind: 'initial' }],
    [null, { kind: 'initial' }],
    [undefined, { kind: 'initial' }],
  ])('reads the avatar %j', (avatar, expected) => {
    expect(personAvatar(avatar)).toEqual(expected);
  });
});
