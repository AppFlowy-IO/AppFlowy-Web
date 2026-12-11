import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { useChatContext } from '@/components/chat/chat/context';
import { AuthorType, ChatMessage, ChatMessageMetadata } from '@/components/chat/types';

export interface ChatMessagesContextTypes {
  messageIds: number[];
  getMessage: (id: number) => ChatMessage | undefined;
  getQuestionIdForAnswer: (id: number) => number | undefined;
  addMessages: (messages: ChatMessage[]) => void;
  removeMessages: (ids: number[]) => ChatMessage[];
  insertMessage: (message: ChatMessage, index: number) => void;
  saveMessageContent: (messageId: number, content: string, metadata: ChatMessageMetadata[], savedId?: number) => void;
}

export const ChatMessagesContext = createContext<ChatMessagesContextTypes | undefined>(undefined);

export function useChatMessagesContext() {
  const context = useContext(ChatMessagesContext);

  if(!context) {
    throw new Error('useMessagesManager: useMessagesManager must be used within a ChatMessagesProvider');
  }

  return context;
}

export const ChatMessagesProvider = ({ children }: { children: ReactNode }) => {
  const {
    chatId,
  } = useChatContext();
  const [messageIds, setMessageIds] = useState<number[]>([]);
  const messagesRef = useRef<ChatMessage[]>([]);

  const messagesById = useRef(new Map<number, ChatMessage>());
  const questionsByAnswer = useRef(new Map<number, number>());

  const publishOrder = useCallback(() => {
    messagesById.current.clear();
    questionsByAnswer.current.clear();
    for (const message of messagesRef.current) {
      const id = message.message_id;

      // A history refresh can overlap pagination or a just-saved local reply.
      // Retain the first occurrence in display order, including for legacy reply links.
      if (messagesById.current.has(id)) continue;
      messagesById.current.set(id, message);
      const reply = message.reply_message_id;

      if (message.author.author_type === AuthorType.Human && typeof reply === 'number' && !questionsByAnswer.current.has(reply)) {
        questionsByAnswer.current.set(reply, id);
      }
    }

    messagesRef.current = Array.from(messagesById.current.values());
    setMessageIds(Array.from(messagesById.current.keys()));
  }, []);

  useEffect(() => {
    return () => {
      messagesRef.current = [];
      publishOrder();
    };
  }, [chatId, publishOrder]);

  const getMessage = useCallback((id: number) => messagesById.current.get(id), []);

  const getQuestionIdForAnswer = useCallback((id: number) => (
    // Legacy history stores the forward link on a question that may arrive in a later page.
    getMessage(id)?.reply_message_id ?? questionsByAnswer.current.get(id)
  ), [getMessage]);

  const addMessages = useCallback((messages: ChatMessage[]) => {
    for (const message of messages) messagesRef.current.push(message);
    publishOrder();
  }, [publishOrder]);

  const removeMessages = useCallback((ids: number[]) => {
    const removed = new Set(ids);

    messagesRef.current = messagesRef.current.filter(message => !removed.has(message.message_id));
    publishOrder();
    return messagesRef.current;
  }, [publishOrder]);

  const insertMessage = useCallback((message: ChatMessage, index: number) => {
    const ordered = [...messagesRef.current];

    ordered.splice(index, 0, message);
    messagesRef.current = ordered;
    publishOrder();
  }, [publishOrder]);

  const saveMessageContent = useCallback(
    (messageId: number, content: string, metadata: ChatMessageMetadata[], savedId?: number) => {
      const message = getMessage(messageId);

      if (!message) return;
      message.content = content;
      message.meta_data = [...metadata];
      if (savedId !== undefined) {
        const question = typeof message.reply_message_id === 'number' ? getMessage(message.reply_message_id) : undefined;

        if (question) question.reply_message_id = savedId;
        message.message_id = savedId;
        publishOrder();
      }
    },
    [getMessage, publishOrder]
  );
  const contextValue = useMemo(
    () => ({
      messageIds,
      getMessage,
      getQuestionIdForAnswer,
      addMessages,
      removeMessages,
      insertMessage,
      saveMessageContent,
    }),
    [messageIds, getMessage, getQuestionIdForAnswer, addMessages, removeMessages, insertMessage, saveMessageContent]
  );

  return (
    <ChatMessagesContext.Provider value={contextValue}>
      {children}
    </ChatMessagesContext.Provider>
  );
};
