import { motion } from 'framer-motion';
import { type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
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
import { chatMentionRefusals } from '@/components/chat/lib/mention-refusals';
import {
  type ChatMentionProblem,
  chatMentionCapability,
  findChatMentionProblem,
  type SerializedQuestion,
  withCarriedPages,
} from '@/components/chat/lib/mentions';
import {
  boxQuestion,
  EMPTY_QUESTION,
  questionAfterSent,
  questionGivenBack,
  questionWithoutMention,
  refusedQuestionMentions,
  textQuestion,
} from '@/components/chat/lib/question-draft';
import { useMessagesHandlerContext } from '@/components/chat/provider/messages-handler-provider';
import { usePromptModal } from '@/components/chat/provider/prompt-modal-provider';
import { useResponseFormatContext } from '@/components/chat/provider/response-format-provider';
import { ChatMentionRejectedError } from '@/components/chat/request/mention-rejection';
import { ChatInputMode } from '@/components/chat/types';
import { CHAT_INPUT_TEST_ID, type ChatMentionComposerHandle } from '@/components/chat/types/composer';
import {
  type ChatMention,
  type ChatMentionRefusal,
  type ChatMentionTarget,
  MAX_CHAT_MENTION_PAGES,
  MAX_CHAT_MENTION_PEOPLE,
  MAX_CHAT_MENTIONS,
} from '@/components/chat/types/mention';
import { AiPrompt } from '@/components/chat/types/prompt';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Log } from '@/utils/log';

import { CarriedPages } from './carried-pages';
import { MentionRefusals } from './mention-refusals';
import { ModelSelector } from './model-selector';
import { PromptModal } from './prompt-modal';
import { RelatedViews } from './related-views';

import type { TFunction } from 'i18next';

const MAX_HEIGHT = 200;
const NO_REFUSALS: readonly ChatMentionRefusal[] = [];

export interface ChatInputHandle {
  /** Gives a question back to the box, with the mentions that sit in its text, unless the box holds something newer. */
  editQuestion: (question: string, mentions?: readonly ChatMention[]) => void;
}

/**
 * Why the server would not take the mentions of a question, in words for the sender. `carried`
 * says that the question would pass without the pages it carries from the last one.
 */
function mentionProblemMessage(problem: ChatMentionProblem, carried: boolean, t: TFunction): string {
  switch (problem.kind) {
    case 'too_many_mentions':
      return t(carried ? 'chat.mentions.tooManyWithCarried' : 'chat.mentions.tooMany', { max: MAX_CHAT_MENTIONS });
    case 'too_many_pages':
      return t(carried ? 'chat.mentions.tooManyPagesWithCarried' : 'chat.mentions.tooManyPages', {
        max: MAX_CHAT_MENTION_PAGES,
      });
    case 'too_many_people':
      return t('chat.mentions.tooManyPeople', { max: MAX_CHAT_MENTION_PEOPLE });
    case 'label_empty':
    case 'label_too_long':
    case 'label_line_break':
    case 'invalid_range':
      return t('chat.mentions.cannotSend');
  }
}

export function ChatInput({ inputHandle }: { inputHandle: Ref<ChatInputHandle> }) {
  const { t } = useTranslation();
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<SerializedQuestion>(EMPTY_QUESTION);
  // The pages and people the server refused when the question was last sent.
  const [refusals, setRefusals] = useState(NO_REFUSALS);
  const [composing, setComposing] = useState(false);
  const [composerFailed, setComposerFailed] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composerRef = useRef<ChatMentionComposerHandle>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  // Whether the box has the keyboard focus, or takes it as it first appears. A box that replaces
  // another takes over its focus.
  const boxFocusRef = useRef(true);

  const {
    submitQuestion,
    cancelAnswerStream,
    answerApplying,
    questionSending,
    sourceChoice,
    chatSettings,
    updateChatSettings,
    ragScopeState,
    carriedPages,
    stopCarryingPage,
  } = useMessagesHandlerContext();
  const { responseFormat, responseMode, setResponseFormat, setResponseMode } = useResponseFormatContext();
  const { openModal, currentPromptId, updateCurrentPromptId, reloadDatabasePrompts } = usePromptModal();
  const { chatId, workspaceId, mentionComposer } = useChatContext();
  const capability = chatMentionCapability(chatSettings);
  const offeredComposer = capability.pages || capability.people ? mentionComposer : undefined;
  // An input method that is composing in the plain box ends there: replacing the box would drop
  // its text. A box with an @ menu that failed to draw gives way to the plain one.
  const Composer = composing || composerFailed ? undefined : offeredComposer;

  const focusBox = useCallback(() => {
    textareaRef.current?.focus();
    composerRef.current?.focus();
  }, []);

  useImperativeHandle(inputHandle, () => ({
    editQuestion(question: string, mentions: readonly ChatMention[] = []) {
      // Keep any newer draft the user typed while the sources were being checked.
      setDraft((current) => (current.content ? current : boxQuestion(question, mentions)));
      focusBox();
    },
  }), [focusBox]);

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
      setDraft(EMPTY_QUESTION);
      setRefusals(NO_REFUSALS);
    };
  }, [chatId]);

  const adjustHeight = useCallback(() => {
    const textarea = textareaRef.current;

    if (!textarea) {
      // The box with an @ menu grows by itself, so the height set for the plain box goes.
      containerRef.current?.style.removeProperty('min-height');
      return;
    }

    // reset height
    textarea.style.height = 'auto';

    // calculate height
    const newHeight = Math.min(textarea.scrollHeight, MAX_HEIGHT);

    textarea.style.height = `${newHeight}px`;

    // toggle overflowY
    textarea.style.overflowY = textarea.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden';

    // Leave room for a refusal that followed the question into the plain box.
    if (containerRef.current) {
      containerRef.current.style.minHeight = `${
        newHeight + (responseMode === ChatInputMode.FormatResponse ? 54 + 20 : 30 + 16)
      }px`; // 32px padding
    }
  }, [responseMode]);

  const handleInput = () => {
    adjustHeight();
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setDraft(textQuestion(e.target.value));
    adjustHeight();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // This Enter accepts text from an input method.
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit(draft);
    }
  };

  // Settings can disable one kind while the other still has a picker. Keep disabled labels as text.
  const ownQuestion = (question: SerializedQuestion) => {
    if (!Composer) return textQuestion(question.content);
    if (capability.pages && capability.people) return question;
    const mentions = question.mentions.filter((mention) =>
      mention.type === 'page' ? capability.pages : capability.people
    );

    return mentions.length === question.mentions.length ? question : { content: question.content, mentions };
  };

  const handleSubmit = async (question: SerializedQuestion) => {
    if (!question.content.trim()) {
      toast.error(`${t('chat.errors.emptyMessage')}`);
      return;
    }

    if (disabled || answerApplying) {
      toast.error(`${t('chat.errors.wait')}`);
      return;
    }

    const sent = ownQuestion(question);
    const ownProblem = findChatMentionProblem(sent.content, sent.mentions);
    // The pages of the last question go with this one, and count towards what one question may mention.
    const problem = ownProblem ?? findChatMentionProblem(sent.content, withCarriedPages(sent.mentions, carriedPages));

    if (problem) {
      toast.error(mentionProblemMessage(problem, !ownProblem, t));
      return;
    }

    let shown = false;
    let saved = false;

    // Keep the draft and sent prefix in sync if more text arrives before the chat shows it.
    if (sent.mentions.length !== question.mentions.length) setDraft(sent);
    setRefusals(NO_REFUSALS);
    try {
      saved = await submitQuestion(
        sent.content,
        undefined,
        () => {
          shown = true;
          // The question is in the chat now. Leave only what was typed after it.
          setDraft((current) => questionAfterSent(current, sent));
        },
        sent.mentions
      );
    } catch (e) {
      // The server names the mentions it refuses. They are marked in the box once the question is back in it.
      if (e instanceof ChatMentionRejectedError) setRefusals(chatMentionRefusals(sent.mentions, e.rejections));
      else console.error(e);
    }

    if (saved) {
      updateCurrentPromptId(null);
    } else if (shown) {
      // The chat dropped the question again, so give it back.
      setDraft((current) => questionGivenBack(sent, current));
    }
  };

  const handleRemoveRefused = (target: ChatMentionTarget) => {
    setDraft((current) => questionWithoutMention(current, target));
    focusBox();
  };

  const handleStopCarrying = useCallback(
    (viewId: string) => {
      stopCarryingPage(viewId);
      focusBox();
    },
    [stopCarryingPage, focusBox]
  );

  // From the sources popover: the page or person leaves the message altogether.
  const handleRemoveMention = (target: ChatMentionTarget) => {
    setDraft((current) => questionWithoutMention(current, target));
    if (target.type === 'page') stopCarryingPage(target.view_id);
  };

  const handleFocus = () => {
    boxFocusRef.current = true;
    setFocused(true);
  };

  const handleBlur = () => {
    boxFocusRef.current = false;
    setFocused(false);
    // An input method ends its text when the box loses the focus.
    setComposing(false);
  };

  const message = draft.content;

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
  const boxValue = sourceChoice?.message === message ? EMPTY_QUESTION : draft;
  const text = boxValue.content;
  const written = ownQuestion(boxValue);

  useEffect(() => {
    adjustHeight();
  }, [adjustHeight, currentPromptId, text, Composer]);

  const handleUsePrompt = useCallback(
    (prompt: AiPrompt) => {
      updateCurrentPromptId(prompt.id);
      setResponseMode(ChatInputMode.Auto);
      setDraft(textQuestion(prompt.content));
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
      <CarriedPages viewIds={carriedPages} disabled={questionSending} onRemove={handleStopCarrying} />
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
        {Composer ? (
          <ErrorBoundary
            fallback={null}
            onError={(error) => {
              Log.error('[ChatInput] the message box with the @ menu failed, so the plain one takes over', error);
              setComposerFailed(true);
            }}
          >
            <Composer
              workspaceId={workspaceId}
              chatId={chatId}
              capability={capability}
              value={boxValue}
              onChange={setDraft}
              onSubmit={(question) => void handleSubmit(question)}
              refusals={refusals}
              placeholder={t('chat.input.placeholder')}
              readOnly={Boolean(sourceChoice)}
              autoFocus={boxFocusRef.current}
              onFocus={handleFocus}
              onBlur={handleBlur}
              handle={composerRef}
            />
          </ErrorBoundary>
        ) : (
          <Textarea
            autoFocus
            data-testid={CHAT_INPUT_TEST_ID}
            value={text}
            readOnly={Boolean(sourceChoice)}
            onChange={handleChange}
            onInput={handleInput}
            onKeyDown={handleKeyDown}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            ref={textareaRef}
            onFocus={handleFocus}
            placeholder={t('chat.input.placeholder')}
            onBlur={handleBlur}
            rows={1}
            className={
              'h-full min-h-[32px] w-full resize-none !border-none !px-1.5 !py-1 !text-sm caret-primary !shadow-none !outline-none !ring-0'
            }
          />
        )}

        <MentionRefusals refused={refusedQuestionMentions(boxValue, refusals)} onRemove={handleRemoveRefused} />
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
                setTimeout(focusBox, 200);
              }}
            />
          </div>

          <div className={'flex items-center gap-2'}>
            <RelatedViews
              // The message as it would be sent now: with the pages it takes along from the last question.
              message={{ content: written.content, mentions: withCarriedPages(written.mentions, carriedPages) }}
              onRemoveMention={handleRemoveMention}
            />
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
                onClick={() => void handleSubmit(draft)}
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
