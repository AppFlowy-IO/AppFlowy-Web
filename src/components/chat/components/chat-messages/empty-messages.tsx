import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as Logo } from '@/assets/icons/logo.svg';
import { useChatContext } from '@/components/chat/chat/context';
import { StarterQuestions } from '@/components/chat/components/chat-messages/starter-questions';
import { useChatSession } from '@/components/chat/hooks/use-chat-session';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { User } from '@/components/chat/types';
import { Label } from '@/components/ui/label';

export function EmptyMessages({ currentUser }: { currentUser?: User }) {
  const { t, i18n } = useTranslation();
  const { workspaceId, chatId } = useChatContext();
  const session = useChatSession();
  const { chatSettings, submitQuestion, updateChatSettings, ragScopeState } = useMessagesHandlerContext();
  const initialPromptSubmittedRef = useRef(false);

  const metadata = chatSettings?.metadata;
  const initialPrompt = typeof metadata?.initial_prompt === 'string' && metadata.initial_prompt_consumed !== true
    ? metadata.initial_prompt.trim()
    : '';
  const parentId = ragScopeState.status === 'ready' ? ragScopeState.parentView?.view_id : undefined;

  useEffect(() => {
    if (ragScopeState.status !== 'ready' || !initialPrompt || initialPromptSubmittedRef.current) {
      return;
    }

    initialPromptSubmittedRef.current = true;
    void (async () => {
      try {
        await submitQuestion(initialPrompt);
        await updateChatSettings({
          metadata: {
            ...metadata,
            initial_prompt_consumed: true,
          },
        });
      } catch (e) {
        initialPromptSubmittedRef.current = false;
        console.error(e);
      }
    })();
  }, [initialPrompt, metadata, ragScopeState.status, submitQuestion, updateChatSettings]);

  return (
    <div className={'flex min-h-full w-full flex-col items-center justify-center gap-8 py-4'}>
      <div className={'flex w-full flex-col items-center justify-center gap-6'}>
        <Logo className={'h-10 w-10 text-text-secondary'} />
        <Label className={'text-foreground/70'}>
          {t('chat.placeholder', {
            name: currentUser?.name || t('chat.dear'),
          })}
        </Label>
      </div>
      {parentId && !initialPrompt && session.userId && session.userId === currentUser?.uuid && (
        <StarterQuestions
          key={`${workspaceId}:${chatId}:${parentId}:${session.generation}:${i18n.language}`}
          pageContextId={parentId}
          session={session}
        />
      )}
    </div>
  );
}
