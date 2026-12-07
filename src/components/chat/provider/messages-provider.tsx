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

  useEffect(() => {
    return () => {
      setMessageIds([]);
      messagesRef.current = [];
    };
  }, [chatId]);

  const getMessage = useCallback((id: number) => {
    return messagesRef.current.find((message) => message.message_id === id);
  }, []);

  const getQuestionIdForAnswer = useCallback((id: number) => {
    // Legacy history stores the forward link on a question that may arrive in a later page.
    return getMessage(id)?.reply_message_id ?? messagesRef.current.find(
      message => message.author.author_type === AuthorType.Human && message.reply_message_id === id
    )?.message_id;
  }, [getMessage]);

  const addMessages = useCallback((messages: ChatMessage[]) => {
    for(const message of messages) {
      messagesRef.current.push(message);
    }

    setMessageIds(messagesRef.current.map((message) => message.message_id));
  }, []);

  const removeMessages = useCallback((ids: number[]) => {
    messagesRef.current = messagesRef.current.filter((message) => !ids.includes(message.message_id));

    setMessageIds(messagesRef.current.map((message) => message.message_id));

    return messagesRef.current;
  }, []);

  const insertMessage = useCallback((message: ChatMessage, index: number) => {
    const newMessage = [...messagesRef.current];

    newMessage.splice(index, 0, message);
    messagesRef.current = newMessage;
    setMessageIds(messagesRef.current.map((message) => message.message_id));
  }, []);

  const saveMessageContent = useCallback(
    (messageId: number, content: string, metadata: ChatMessageMetadata[], savedId?: number) => {
      const message = messagesRef.current.find(
        (message) => message.message_id === messageId
      );

      if(message) {
        message.content = content;
        message.meta_data = [...metadata];
        if (savedId !== undefined) {
          const question = messagesRef.current.find(item => item.message_id === message.reply_message_id);

          if (question) question.reply_message_id = savedId;
          message.message_id = savedId;
          setMessageIds(messagesRef.current.map(item => item.message_id));
        }
      }
    },
    []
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
