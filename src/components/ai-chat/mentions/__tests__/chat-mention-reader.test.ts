import { Role, type UserWorkspaceInfo, type Workspace } from '@/application/types';

import { chatMentionReader } from '../chat-mention-reader';

const READER_UID = '626259007224418304';
const OTHER_UID = 99;

function workspace(id: string, role: Role | undefined, ownerUid: number | string = OTHER_UID): Workspace {
  return {
    id,
    name: id,
    icon: '',
    memberCount: 3,
    databaseStorageId: 'storage',
    createdAt: '2026-01-01T00:00:00Z',
    owner: { uid: ownerUid as number, name: 'Owner' },
    role,
  };
}

function info(selected: Workspace, others: Workspace[] = []): UserWorkspaceInfo {
  return { userId: 'reader', selectedWorkspace: selected, workspaces: [selected, ...others] };
}

describe('what the reader of a chat is to its workspace', () => {
  it.each<[string, Role | undefined, string, boolean]>([
    ['a member', Role.Member, 'member', true],
    ['the owner', Role.Owner, 'member', true],
    ['a guest', Role.Guest, 'guest', false],
    // As everywhere else in the app. The contact details stay hidden, because a guest would look the same.
    ['a member, when the workspace comes without a role', undefined, 'member', false],
  ])('is %s', (_case, role, reader, seesContactDetails) => {
    expect(chatMentionReader(info(workspace('team', role)), 'team', READER_UID)).toEqual({
      reader,
      seesContactDetails,
      ownerUid: OTHER_UID,
    });
  });

  it('is the owner of a workspace that names the reader as its owner, with or without a role', () => {
    // The workspace gives its owner as a number, which cannot hold every digit of a user id.
    const owned = workspace('team', undefined, Number(READER_UID));

    expect(chatMentionReader(info(owned), 'team', READER_UID)).toEqual({
      reader: 'member',
      seesContactDetails: true,
      ownerUid: Number(READER_UID),
    });
  });

  it("is the guest that the workspace says, whose uid a number cannot tell from the owner's", () => {
    // Two uids made in the same millisecond. As a number, which is how the owner's arrives, they are one.
    const owner = Number(READER_UID);
    const guest = '626259007224418305';

    expect(Number(guest)).toBe(owner);
    expect(chatMentionReader(info(workspace('team', Role.Guest, owner)), 'team', guest)).toEqual({
      reader: 'guest',
      seesContactDetails: false,
      ownerUid: owner,
    });
  });

  it('is not known while the app has no list of workspaces', () => {
    expect(chatMentionReader(undefined, 'team', READER_UID)).toEqual({
      reader: 'unknown',
      seesContactDetails: false,
      ownerUid: undefined,
    });
  });

  it('is read from the workspace of the chat, not from the one the app has selected', () => {
    // A shared link opened a workspace that the reader is a guest of. Their own is still selected.
    const own = workspace('own', Role.Owner, READER_UID);
    const shared = workspace('team', Role.Guest);

    expect(chatMentionReader(info(own, [shared]), 'team', READER_UID)).toEqual({
      reader: 'guest',
      seesContactDetails: false,
      ownerUid: OTHER_UID,
    });
  });

  it('is not known in a workspace the app does not list, whatever the reader is in their own', () => {
    const own = workspace('own', Role.Owner, READER_UID);

    expect(chatMentionReader(info(own), 'team', READER_UID)).toEqual({
      reader: 'unknown',
      seesContactDetails: false,
      ownerUid: undefined,
    });
  });
});
