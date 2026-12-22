import { motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';

import { useChatContext } from '@/components/chat/chat/context';
import { MESSAGE_VARIANTS } from '@/components/chat/lib/animations';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { Suggestions } from '@/components/chat/types';

import { InteractiveMessage } from './interactive-message';

export function MessageSuggestions({ suggestions }: { suggestions: Suggestions }) {
  const { t } = useTranslation();
  const { selectionMode } = useChatContext();
  const { submitQuestion, questionSending } = useMessagesHandlerContext();
  const questions = [...new Set(suggestions.items.map(({ content }) => content).filter((content) => content.trim()))];

  if (selectionMode) return null;
  if (suggestions.fallbackText !== undefined) {
    return suggestions.fallbackText ? <p className='mt-4 whitespace-pre-wrap break-words text-text-primary'>{suggestions.fallbackText}</p> : null;
  }

  if (!questions.length) return null;

  return (
    <motion.div
      initial='hidden'
      animate='visible'
      variants={MESSAGE_VARIANTS.getSuggestionsVariants()}
      className='mr-auto mt-9 w-full'
    >
      <InteractiveMessage
        quickReplies
        title={t('chat.suggestion.title')}
        disabled={questionSending}
        actions={questions.map((question) => ({ id: question, label: question, variant: 'ghost' }))}
        onAction={(question) => {
          // The shared send handler reports failures and keeps the previous answer available.
          void submitQuestion(question).catch(() => undefined);
        }}
      />
    </motion.div>
  );
}
