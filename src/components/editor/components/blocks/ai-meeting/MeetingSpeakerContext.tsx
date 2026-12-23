import { createContext, type ReactNode, useMemo } from 'react';
import { Element, type Node } from 'slate';

import { BlockType, type MentionablePerson } from '@/application/types';
import { getUserIconUrl } from '@/application/user-metadata';
import { useMentionableUsersWithAutoFetch } from '@/components/database/components/cell/person/useMentionableUsers';
import { useCurrentUserOptional } from '@/components/main/app.hooks';

import type { parseSpeakerInfoMap } from './ai-meeting.utils';

interface MeetingSpeakers {
  blockId: string;
  readOnly: boolean;
  speakerInfoMap: ReturnType<typeof parseSpeakerInfoMap>;
}

export const MeetingSpeakerContext = createContext<(MeetingSpeakers & {
  members: MentionablePerson[];
  avatars: Map<string, string>;
}) | undefined>(undefined);

// Share one roster subscription and one parsed speaker map across all turns.
// A selection or unrelated Slate edit should not cause an ancestor lookup per turn.
export function MeetingSpeakerProvider({
  blockId,
  readOnly,
  speakerInfoMap,
  transcript,
  children,
}: MeetingSpeakers & { transcript?: Node; children: ReactNode }) {
  const hasSpeakers = useMemo(
    () => Element.isElement(transcript) && transcript.children.some(
      (turn) => Element.isElement(turn) && turn.type === BlockType.AIMeetingSpeakerBlock
    ),
    [transcript]
  );
  const { users: members } = useMentionableUsersWithAutoFetch(hasSpeakers);
  const currentUser = useCurrentUserOptional();
  const avatars = useMemo(() => {
    const icons = new Map<string, string>();

    // Profile metadata can contain an emoji missing from the workspace roster.
    if (currentUser?.email) icons.set(currentUser.email, getUserIconUrl(currentUser));
    for (const member of members) {
      const icon = member.avatar_url || member.custom_image_url;

      if (member.email && icon) icons.set(member.email, icon);
    }

    return icons;
  }, [currentUser, members]);
  const value = useMemo(
    () => ({ blockId, readOnly, speakerInfoMap, members, avatars }),
    [blockId, readOnly, speakerInfoMap, members, avatars]
  );

  return <MeetingSpeakerContext.Provider value={value}>{children}</MeetingSpeakerContext.Provider>;
}
