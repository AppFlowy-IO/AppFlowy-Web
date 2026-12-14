// Code: Chat main component
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useMemo, useRef } from 'react';

import { ChatInput, type ChatInputHandle } from '@/components/chat/components/chat-input';
import { ChatMessages } from '@/components/chat/components/chat-messages';
import { ModelSelectorContext } from '@/components/chat/contexts/model-selector-context';
import { useChatSession } from '@/components/chat/hooks/use-chat-session';
import { EditorProvider } from '@/components/chat/provider/editor-provider';
import { MessageAnimationProvider } from '@/components/chat/provider/message-animation-provider';
import {
  MessagesHandlerProvider,
  useMessagesHandlerContext,
} from '@/components/chat/provider/messages-handler-provider';
import { ChatMessagesProvider } from '@/components/chat/provider/messages-provider';
import { PromptModalProvider } from '@/components/chat/provider/prompt-modal-provider';
import { ResponseFormatProvider } from '@/components/chat/provider/response-format-provider';
import { SelectionModeProvider } from '@/components/chat/provider/selection-mode-provider';
import { SuggestionsProvider } from '@/components/chat/provider/suggestions-provider';
import { ViewLoaderProvider } from '@/components/chat/provider/view-loader-provider';
import { ChatProps, User } from '@/components/chat/types';
import { cn } from '@/lib/utils';

import { ChatContext, useChatContext } from './context';

// Component to bridge ModelSelector with MessagesHandler
function ChatContentWithModelSync({ currentUser, selectionMode }: { currentUser?: User; selectionMode?: boolean }) {
  const { chatSettings, selectedModelName, setSelectedModelName, updateChatSettings } = useMessagesHandlerContext();
  const { requestInstance, chatId } = useChatContext();
  const savedModelRef = useRef<string>();
  const input = useRef<ChatInputHandle>(null);

  savedModelRef.current = chatSettings?.metadata?.ai_model as string | undefined;
  const modelRequestInstance = useMemo(
    () => ({
      getModelList: () => requestInstance.getModelList(),
      getCurrentModel: async () => savedModelRef.current || '',
      setCurrentModel: async (modelName: string) => {
        await updateChatSettings({
          metadata: {
            ai_model: modelName,
          },
        });
      },
    }),
    [requestInstance, updateChatSettings]
  );
  const modelSelectorValue = useMemo(
    () => ({
      selectedModelName,
      setSelectedModelName,
      requestInstance: modelRequestInstance,
      chatId,
    }),
    [selectedModelName, setSelectedModelName, modelRequestInstance, chatId]
  );

  return (
    <ModelSelectorContext.Provider value={modelSelectorValue}>
      <div className={'relative flex h-full w-full flex-col'}>
        <ChatMessages
          currentUser={currentUser}
          onEditQuestion={(question, mentions) => input.current?.editQuestion(question, mentions)}
        />
        <motion.div layout className={cn('relative flex w-full justify-center pb-6 max-sm:hidden')}>
          <AnimatePresence mode='wait'>{!selectionMode && <ChatInput inputHandle={input} />}</AnimatePresence>
        </motion.div>
      </div>
    </ModelSelectorContext.Provider>
  );
}

function Main(props: ChatProps) {
  const session = useChatSession();
  const {
    workspaceId,
    chatId,
    requestInstance,
    currentUser,
    openingViewId,
    onOpenView,
    onCloseView,
    selectionMode,
    onOpenSelectionMode,
    onCloseSelectionMode,
    loadDatabasePrompts,
    testDatabasePromptConfig,
    mentionComposer,
    renderQuestionMention,
  } = props;
  const chatContextValue = useMemo<ChatProps>(
    () => ({
      workspaceId,
      chatId,
      requestInstance,
      currentUser,
      openingViewId,
      onOpenView,
      onCloseView,
      selectionMode,
      onOpenSelectionMode,
      onCloseSelectionMode,
      loadDatabasePrompts,
      testDatabasePromptConfig,
      mentionComposer,
      renderQuestionMention,
    }),
    [
      workspaceId,
      chatId,
      requestInstance,
      currentUser,
      openingViewId,
      onOpenView,
      onCloseView,
      selectionMode,
      onOpenSelectionMode,
      onCloseSelectionMode,
      loadDatabasePrompts,
      testDatabasePromptConfig,
      mentionComposer,
      renderQuestionMention,
    ]
  );
  const getView = useCallback(
    (viewId: string, forceRefresh?: boolean) => requestInstance.getView(viewId, forceRefresh),
    [requestInstance]
  );
  const fetchViews = useCallback(
    (forceRefresh?: boolean) => requestInstance.fetchViews(forceRefresh),
    [requestInstance]
  );

  return (
    <ChatContext.Provider value={chatContextValue}>
      <ChatMessagesProvider key={`${workspaceId}:${chatId}:${session.userId ?? ''}`}>
        <MessageAnimationProvider>
          <SuggestionsProvider>
            <EditorProvider>
              <ViewLoaderProvider getView={getView} fetchViews={fetchViews}>
                <SelectionModeProvider>
                  <ResponseFormatProvider>
                    <PromptModalProvider
                      workspaceId={workspaceId}
                      loadDatabasePrompts={loadDatabasePrompts}
                      testDatabasePromptConfig={testDatabasePromptConfig}
                    >
                      <MessagesHandlerProvider>
                        <ChatContentWithModelSync currentUser={currentUser} selectionMode={selectionMode} />
                      </MessagesHandlerProvider>
                    </PromptModalProvider>
                  </ResponseFormatProvider>
                </SelectionModeProvider>
              </ViewLoaderProvider>
            </EditorProvider>
          </SuggestionsProvider>
        </MessageAnimationProvider>
      </ChatMessagesProvider>
    </ChatContext.Provider>
  );
}

export default Main;
