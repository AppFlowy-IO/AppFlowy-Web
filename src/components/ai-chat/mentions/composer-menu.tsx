import { ComponentType, lazy, Suspense } from 'react';

import type { ChatMentionCapability } from '@/components/chat/types/mention';
import { Log } from '@/utils/log';

let menuModule: Promise<{ ChatComposerMentionMenu: ComponentType<ChatMentionCapability> }> | undefined;

// A failed import leaves the message box usable, without its menu. A browser keeps a failed module
// fetch for the whole page, so the load is tried, and its failure logged, once.
function loadMenu() {
  menuModule ??= import('./ChatComposerMentionMenu').catch((error: unknown) => {
    Log.warn('[ChatMentionComposer] the @ menu could not be loaded; the message box works without it', error);
    return { ChatComposerMentionMenu: () => null };
  });
  return menuModule;
}

const Menu = lazy(() => loadMenu().then((module) => ({ default: module.ChatComposerMentionMenu })));

/** Load the menu the first time the reader opens it. Typing can continue while it loads. */
export function ComposerMentionMenu(capability: ChatMentionCapability) {
  return (
    <Suspense fallback={null}>
      <Menu {...capability} />
    </Suspense>
  );
}
