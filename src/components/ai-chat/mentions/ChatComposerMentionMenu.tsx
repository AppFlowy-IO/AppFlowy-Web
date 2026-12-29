import { useContext } from 'react';

import type { ChatMentionCapability } from '@/components/chat/types/mention';
import { MentionPanel } from '@/components/editor/components/panels/mention-panel/MentionPanel';

import { ChatMentionsContext } from './chat-mentions-context';
import { composerMentionKinds } from './composer-model';

/**
 * The document's @ menu, as the AI chat's message box shows it: People and Pages, as far as the
 * chat allows each. Nobody is notified here. A mention in a chat question tells the AI whom or
 * what the question is about, so the menu has no notification switch, sends nothing when a person
 * is picked, and hands the pick to no one who would.
 *
 * Every guest of a chat has this menu. As a person's card does, it shows the people's e-mail
 * addresses to members and the owner only, and to no reader whose role is not known yet.
 */
export function ChatComposerMentionMenu(capability: ChatMentionCapability) {
  const seesAddresses = useContext(ChatMentionsContext)?.readerSeesContactDetails ?? false;

  return (
    <MentionPanel
      compact
      include={composerMentionKinds(capability)}
      hideNotificationToggle
      notifyOnInsert={false}
      canCreatePages={false}
      hidePersonAddresses={!seesAddresses}
    />
  );
}
