import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as Logo } from '@/assets/icons/logo.svg';
import { usesAutomaticWorkspaceScope } from '@/components/ai-chat/rag-scope';
import { useChatContext } from '@/components/chat/chat/context';
import { StarterQuestions } from '@/components/chat/components/chat-messages/starter-questions';
import { useChatSession } from '@/components/chat/hooks/use-chat-session';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { User } from '@/components/chat/types';
import { Button } from '@/components/ui/button';

export function EmptyMessages({ currentUser }: { currentUser?: User }) {
  const { t, i18n } = useTranslation();
  const { workspaceId, chatId } = useChatContext();
  const session = useChatSession();
  const { chatSettings, submitInitialPrompt, failedInitialPrompt, ragScopeState } = useMessagesHandlerContext();

  const metadata = chatSettings?.metadata;
  const initialPrompt = typeof metadata?.initial_prompt === 'string' && metadata.initial_prompt_consumed !== true
    ? metadata.initial_prompt.trim()
    : '';
  const parentId = ragScopeState.status === 'ready' ? ragScopeState.parentView?.view_id : undefined;
  const canSendInitialPrompt = ragScopeState.status === 'ready' || usesAutomaticWorkspaceScope(chatSettings);

  const sourceKey = JSON.stringify([chatSettings?.source_mode, chatSettings?.full_workspace, chatSettings?.rag_ids]);

  useEffect(() => {
    if (canSendInitialPrompt && initialPrompt) void submitInitialPrompt(initialPrompt);
  }, [initialPrompt, canSendInitialPrompt, submitInitialPrompt]);

  return (
    <div className={'flex min-h-full w-full flex-col items-center justify-center gap-8 py-4'}>
      <Logo className={'h-10 w-10 text-text-secondary'} />
      {initialPrompt && failedInitialPrompt === initialPrompt && (
        <Button variant='outline' onClick={() => void submitInitialPrompt(initialPrompt, true)}>
          {t('chat.button.tryAgain')}
        </Button>
      )}
      {parentId && !initialPrompt && session.userId && session.userId === currentUser?.uuid && (
        <StarterQuestions
          key={`${workspaceId}:${chatId}:${parentId}:${session.generation}:${i18n.language}:${sourceKey}`}
          pageContextId={parentId}
          session={session}
        />
      )}
    </div>
  );
}
