import { Role, type UserWorkspaceInfo } from '@/application/types';
import { isSameUserUid, type UserUid } from '@/application/user-uid';

import type { ChatMentionReader } from './chat-mention-store';

/** What the pills and cards of a chat need to know of the person who reads it. */
export interface ChatMentionReaderInfo {
  reader: ChatMentionReader;
  /** A member or the owner: a person's card shows them the person's description and e-mail address. */
  seesContactDetails: boolean;
  /** Who owns the workspace, as far as the app knows. */
  ownerUid: UserUid;
}

/**
 * What the reader is to the workspace of a chat, from the app's list of the reader's workspaces.
 *
 * The role is read from the entry of this very workspace. The workspace the app has selected can
 * be another one for a while, as when a shared link opens a workspace the reader is a guest of:
 * being the owner of one's own workspace says nothing about this one. Until the app lists this
 * workspace, the reader is `unknown` and is shown no contact details.
 */
export function chatMentionReader(
  info: UserWorkspaceInfo | undefined,
  workspaceId: string,
  readerUid: UserUid
): ChatMentionReaderInfo {
  const workspace =
    info?.selectedWorkspace.id === workspaceId
      ? info.selectedWorkspace
      : info?.workspaces.find((candidate) => candidate.id === workspaceId);

  if (!workspace) return { reader: 'unknown', seesContactDetails: false, ownerUid: undefined };
  const ownerUid = workspace.owner?.uid;
  // The role decides. The owner's uid stands in only for a role that the entry leaves out: it comes
  // as a number, which cannot tell every two uids apart, and must never make a guest the owner.
  const owns = workspace.role === Role.Owner || (workspace.role === undefined && isSameUserUid(ownerUid, readerUid));

  return {
    // A workspace entry without a role is a member's, as it is everywhere else in the app.
    reader: workspace.role === Role.Guest ? 'guest' : 'member',
    seesContactDetails: owns || workspace.role === Role.Member,
    ownerUid,
  };
}
