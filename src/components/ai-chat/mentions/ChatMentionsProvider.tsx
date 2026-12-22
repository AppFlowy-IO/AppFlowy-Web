import { type ReactNode, useContext, useEffect, useMemo } from 'react';

import { useLatest } from '@/components/_shared/hooks/useLatest';
import {
  useAppOperations,
  useEventEmitterOptional,
  useGetMentionUser,
  useUserWorkspaceInfo,
} from '@/components/app/app.hooks';
import { AppOutlineContext, AppOutlineReaderContext } from '@/components/app/contexts/AppOutlineContext';
import { QuestionPageResolverContext } from '@/components/chat/hooks/use-question-mentions';
import { useCurrentUser } from '@/components/main/app.hooks';

import { chatMentionReader } from './chat-mention-reader';
import { createChatMentionStore } from './chat-mention-store';
import { type ChatMentions, ChatMentionsContext } from './chat-mentions-context';

/**
 * Gives the pills of one AI chat their store: one for a chat and its reader, filled from the
 * outline, the page lookup and the roster of the app.
 *
 * A new store is made when the chat, the reader, or what the reader is to the workspace changes,
 * so that nothing one reader may see is shown to another. The chat inside is not drawn anew for
 * that: its pills turn to the new store.
 */
export function ChatMentionsProvider({
  workspaceId,
  chatId,
  children,
}: {
  workspaceId: string;
  chatId: string;
  children: ReactNode;
}) {
  const eventEmitter = useEventEmitterOptional();
  const readOutline = useContext(AppOutlineReaderContext);
  const initialTrash = useContext(AppOutlineContext)?.trashList;
  const getMentionUser = useGetMentionUser();
  const { loadViewMeta } = useAppOperations();
  const workspaceInfo = useUserWorkspaceInfo();
  const currentUser = useCurrentUser();
  const { reader, seesContactDetails, ownerUid } = chatMentionReader(workspaceInfo, workspaceId, currentUser?.uid);
  const readerId = currentUser?.uuid;
  // The app makes these anew when its trash or its roster changes. The store calls the current ones.
  const app = useLatest({ loadViewMeta, getMentionUser });

  const store = useMemo(
    () =>
      createChatMentionStore({
        workspaceId,
        reader,
        initialTrash,
        readOutline: () => readOutline?.(),
        loadViewMeta: (...lookup) => app.current.loadViewMeta(...lookup),
        getMentionUser: (personId) =>
          app.current.getMentionUser?.(personId) ?? Promise.reject(new Error('The app has no roster')),
      }),
    // The store belongs to this chat and reader. After creation it follows TRASH_UPDATED itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [app, readOutline, workspaceId, chatId, readerId, reader]
  );

  useEffect(() => (eventEmitter ? store.connect(eventEmitter) : undefined), [eventEmitter, store]);

  const mentions = useMemo<ChatMentions>(
    () => ({ store, readerSeesContactDetails: seesContactDetails, ownerUid }),
    [store, seesContactDetails, ownerUid]
  );

  return (
    <ChatMentionsContext.Provider value={mentions}>
      <QuestionPageResolverContext.Provider value={store}>{children}</QuestionPageResolverContext.Provider>
    </ChatMentionsContext.Provider>
  );
}
