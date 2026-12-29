import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';

import type { UserUid } from '@/application/user-uid';

import type { ChatMentionStore, PageMentionState, PersonMentionState } from './chat-mention-store';

/** What the pills and cards of one chat share. */
export interface ChatMentions {
  store: ChatMentionStore;
  /**
   * The reader is a member or the owner of the workspace. A person's card shows them the person's
   * description and e-mail address. A guest, and a reader whose role is not known, sees neither.
   */
  readerSeesContactDetails: boolean;
  /** Who owns the workspace. The roster lists the owner as a member like any other. */
  ownerUid: UserUid;
}

export const ChatMentionsContext = createContext<ChatMentions | null>(null);

export function useChatMentions(): ChatMentions {
  const mentions = useContext(ChatMentionsContext);

  if (!mentions) throw new Error('useChatMentions must be used within a ChatMentionsProvider');
  return mentions;
}

/** What this reader may know of a mentioned page, kept current while the pill is shown. */
export function usePageMention(viewId: string): PageMentionState {
  const { store } = useChatMentions();
  const subscribe = useCallback((listener: () => void) => store.watchPage(viewId, listener), [store, viewId]);
  const read = useCallback(() => store.pageState(viewId), [store, viewId]);

  return useSyncExternalStore(subscribe, read);
}

/** What the roster says of a mentioned person, kept current while the pill is shown. */
export function usePersonMention(personId: string): PersonMentionState {
  const { store } = useChatMentions();
  const subscribe = useCallback((listener: () => void) => store.watchPerson(personId, listener), [store, personId]);
  const read = useCallback(() => store.personState(personId), [store, personId]);

  return useSyncExternalStore(subscribe, read);
}
