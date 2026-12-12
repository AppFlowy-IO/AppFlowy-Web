import type { ChatMentionCapability } from '@/components/chat/types/mention';
import { MentionPanel } from '@/components/editor/components/panels/mention-panel/MentionPanel';

import { composerMentionKinds } from './composer-model';

/**
 * The document's @ menu, as the AI chat's message box shows it: People and Pages, as far as the
 * chat allows each. Nobody is notified here. A mention in a chat question tells the AI whom or
 * what the question is about, so the menu has no notification switch, sends nothing when a person
 * is picked, and hands the pick to no one who would.
 */
export function ChatComposerMentionMenu(capability: ChatMentionCapability) {
  return (
    <MentionPanel
      include={composerMentionKinds(capability)}
      hideNotificationToggle
      notifyOnInsert={false}
      canCreatePages={false}
    />
  );
}
