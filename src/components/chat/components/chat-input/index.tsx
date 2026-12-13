import { motion } from 'framer-motion';
import { type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { ReactComponent as StopIcon } from '@/assets/icons/ai_stop_answering.svg';
import { ReactComponent as EarthIcon } from '@/assets/icons/earth.svg';
import { ReactComponent as SendIcon } from '@/assets/icons/filled_round_arrow_up.svg';
import { ReactComponent as AutoTextIcon } from '@/assets/icons/text.svg';
import { ReactComponent as ImageTextIcon } from '@/assets/icons/text_image.svg';
import { usesAutomaticWorkspaceScope } from '@/components/ai-chat/rag-scope';
import { useChatContext } from '@/components/chat/chat/context';
import { FormatGroup } from '@/components/chat/components/ui/format-group';
import LoadingDots from '@/components/chat/components/ui/loading-dots';
import { Textarea } from '@/components/chat/components/ui/textarea';
import { MESSAGE_VARIANTS } from '@/components/chat/lib/animations';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { usePromptModal } from '@/components/chat/provider/prompt-modal-provider';
import { useResponseFormatContext } from '@/components/chat/provider/response-format-provider';
import { ChatInputMode } from '@/components/chat/types';
import { AiPrompt } from '@/components/chat/types/prompt';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { ModelSelector } from './model-selector';
import { PromptModal } from './prompt-modal';
import { RelatedViews } from './related-views';

const MAX_HEIGHT = 200;

export interface ChatInputHandle {
  editQuestion: (question: string) => void;
}

export function ChatInput({ inputHandle }: { inputHandle: Ref<ChatInputHandle> }) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState(false);
  const [message, setMessage] = useState('');

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const {
    submitQuestion,
    cancelAnswerStream,
    answerApplying,
    questionSending,
    sourceChoice,
    chatSettings,
    updateChatSettings,
    ragScopeState,
  } = useMessagesHandlerContext();
  const { responseFormat, responseMode, setResponseFormat, setResponseMode } = useResponseFormatContext();
  const { openModal, currentPromptId, updateCurrentPromptId, reloadDatabasePrompts } = usePromptModal();
  const { chatId } = useChatContext();

  useImperativeHandle(inputHandle, () => ({
    editQuestion(question: string) {
      // Keep any newer draft the user typed while the sources were being checked.
      setMessage((draft) => draft || question);
      textareaRef.current?.focus();
    },
  }), []);

  const webSearchEnabled = chatSettings?.web_search_enabled ?? false;
  const [webSearchSaving, setWebSearchSaving] = useState(false);

  // The button shows the saved choice, so a click made before the save ends would send the same choice again.
  const handleToggleWebSearch = useCallback(async () => {
    setWebSearchSaving(true);
    await updateChatSettings({ web_search_enabled: !webSearchEnabled });
    setWebSearchSaving(false);
  }, [webSearchEnabled, updateChatSettings]);

  const disabled = questionSending || (ragScopeState.status !== 'ready' && !usesAutomaticWorkspaceScope(chatSettings));

  useEffect(() => {
    return () => {
      setMessage('');
    };
  }, [chatId]);

  const adjustHeight = useCallback(() => {
    const textarea = textareaRef.current;

    if (!textarea) return;

    // reset height
    textarea.style.height = 'auto';

    // calculate height
    const newHeight = Math.min(textarea.scrollHeight, MAX_HEIGHT);

    textarea.style.height = `${newHeight}px`;

    // toggle overflowY
    textarea.style.overflowY = textarea.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden';

    // adjust container height
    if (containerRef.current) {
      containerRef.current.style.height = `${
        newHeight + (responseMode === ChatInputMode.FormatResponse ? 54 + 20 : 30 + 16)
      }px`; // 32px padding
    }
  }, [responseMode]);

  const handleInput = () => {
    adjustHeight();
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setMessage(e.target.value);
    adjustHeight();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // This Enter accepts text from an input method.
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleSubmit = async () => {
    if (!message.trim()) {
      toast.error(`${t('chat.errors.emptyMessage')}`);
      return;
    }

    if (disabled || answerApplying) {
      toast.error(`${t('chat.errors.wait')}`);
      return;
    }

    let shown = false;
    let sent = false;

    try {
      sent = await submitQuestion(message, undefined, () => {
        shown = true;
        // The question is in the chat now. Leave only what was typed after it.
        setMessage((draft) => (draft.startsWith(message) ? draft.slice(message.length) : draft));
      });
    } catch (e) {
      console.error(e);
    }

    if (sent) {
      updateCurrentPromptId(null);
    } else if (shown) {
      // The chat dropped the question again, so give it back.
      setMessage((draft) => (draft ? `${message}\n${draft}` : message));
    }
  };

  useEffect(() => {
    const handleResize = () => {
      if (message) {
        adjustHeight();
      }
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [adjustHeight, message]);

  const formatTooltip =
    responseMode === ChatInputMode.FormatResponse ? t('chat.input.button.auto') : t('chat.input.button.format');
  const FormatIcon = responseMode === ChatInputMode.FormatResponse ? AutoTextIcon : ImageTextIcon;

  // While its pages are being chosen, a question shows in the chat instead of the box.
  const text = sourceChoice?.message === message ? '' : message;

  useEffect(() => {
    adjustHeight();
  }, [adjustHeight, currentPromptId, text]);

  const handleUsePrompt = useCallback(
    (prompt: AiPrompt) => {
      updateCurrentPromptId(prompt.id);
      setResponseMode(ChatInputMode.Auto);
      setMessage(prompt.content);
    },
    [setResponseMode, updateCurrentPromptId]
  );

  return (
    <motion.div
      variants={MESSAGE_VARIANTS.getInputVariants()}
      initial='hidden'
      animate='visible'
      exit='hidden'
      className={'w-full'}
    >
      <div
        ref={containerRef}
        className={`relative flex flex-col justify-between gap-1 border ${
          focused ? 'border-primary ring-1 ring-ring' : 'ring-0'
        } w-full rounded-[12px] border-border px-2 py-1 focus:border-primary`}
      >
        {responseMode === ChatInputMode.FormatResponse && (
          <FormatGroup
            setOutputLayout={(newOutLayout) => {
              setResponseFormat({
                ...responseFormat,
                output_layout: newOutLayout,
              });
            }}
            setOutputContent={(newOutContent) => {
              setResponseFormat({
                ...responseFormat,
                output_content: newOutContent,
              });
            }}
            outputContent={responseFormat.output_content}
            outputLayout={responseFormat.output_layout}
          />
        )}
        <Textarea
          autoFocus
          value={text}
          readOnly={Boolean(sourceChoice)}
          onChange={handleChange}
          onInput={handleInput}
          onKeyDown={handleKeyDown}
          ref={textareaRef}
          onFocus={() => {
            setFocused(true);
          }}
          placeholder={t('chat.input.placeholder')}
          onBlur={() => {
            setFocused(false);
          }}
          rows={1}
          className={
            'h-full min-h-[32px] w-full resize-none !border-none !px-1.5 !py-1 !text-sm caret-primary !shadow-none !outline-none !ring-0'
          }
        />

        <div className={'flex items-center justify-between gap-4'}>
          <div className={'flex items-center gap-1'}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  variant={'ghost'}
                  size={'icon'}
                  data-testid='chat-input-format-toggle'
                  onClick={() => {
                    setResponseMode(
                      responseMode === ChatInputMode.FormatResponse ? ChatInputMode.Auto : ChatInputMode.FormatResponse
                    );
                  }}
                >
                  <FormatIcon className='h-5 w-5 text-icon-secondary' />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{formatTooltip}</TooltipContent>
            </Tooltip>

            <ModelSelector className={'h-7'} disabled={disabled || answerApplying} />

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  variant={'ghost'}
                  size={'icon'}
                  disabled={disabled || answerApplying}
                  loading={webSearchSaving}
                  aria-pressed={webSearchEnabled}
                  data-testid='chat-input-web-search-toggle'
                  onClick={handleToggleWebSearch}
                >
                  <EarthIcon className={`h-5 w-5 ${webSearchEnabled ? 'text-primary' : 'text-icon-secondary'}`} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {webSearchEnabled ? t('chat.webSearch.active') : t('chat.webSearch.label')}
              </TooltipContent>
            </Tooltip>

            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  onMouseDown={(e) => {
                    e.preventDefault();
                  }}
                  variant={'ghost'}
                  className={'h-7 text-xs text-text-secondary'}
                  data-testid='chat-input-browse-prompts'
                  onClick={() => {
                    reloadDatabasePrompts();
                    openModal();
                  }}
                >
                  {t('chat.customPrompt.browsePrompts')}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('chat.customPrompt.browsePrompts')}</TooltipContent>
            </Tooltip>

            <PromptModal
              onUsePrompt={handleUsePrompt}
              returnFocus={() => {
                setFocused(true);
                setTimeout(() => {
                  textareaRef.current?.focus();
                }, 200);
              }}
            />
          </div>

          <div className={'flex items-center gap-2'}>
            <RelatedViews />
            {answerApplying ? (
              <Button
                onClick={cancelAnswerStream}
                aria-label={t('document.plugins.codeBlock.stop')}
                size={'icon'}
                variant={'link'}
                className={'p-0 text-fill-theme-thick'}
              >
                <StopIcon className='h-7 w-7' />
              </Button>
            ) : (
              <Button
                onClick={handleSubmit}
                size={'icon'}
                variant={'link'}
                className={'p-0 text-fill-theme-thick'}
                disabled={!message.trim() || disabled}
                data-testid='chat-input-send'
              >
                {questionSending && !sourceChoice ? <LoadingDots /> : <SendIcon className='h-7 w-7' />}
              </Button>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  );
}
