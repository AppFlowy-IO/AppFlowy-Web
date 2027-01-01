import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { readErrorIdentity } from '@/application/errors/error-message';
import { captureTokenSession, isTokenSessionCurrent, TokenSessionWitness } from '@/application/session/token';
import { usesAutomaticWorkspaceScope } from '@/components/ai-chat/rag-scope';
import { useChatContext } from '@/components/chat/chat/context';
import { useChatSettingsLoader } from '@/components/chat/hooks/use-chat-settings-loader';
import { useQuestionMentions } from '@/components/chat/hooks/use-question-mentions';
import { RagScopeLoadState, useRagScopeLoader } from '@/components/chat/hooks/use-rag-scope-loader';
import { type PendingSourceChoice, useSourceReferenceConfirmation } from '@/components/chat/hooks/use-source-reference-confirmation';
import {
  carriedRefusalNotice,
  type CarriedRefusalNotice,
  type MentionedQuestion,
  newestQuestionOf,
  pagesCarriedFrom,
  refusedCarriedPages,
  type ReleasedPages,
  releasePages,
} from '@/components/chat/lib/carried-pages';
import { ERROR_CODE_NO_LIMIT } from '@/components/chat/lib/const';
import {
  chatMentionCapability,
  chatNameFromQuestion,
  mentionedPageIds,
  submittedPageLabel,
  withCarriedPages,
} from '@/components/chat/lib/mentions';
import { ChatMentionRejectedError } from '@/components/chat/request/mention-rejection';
import { isRetryableAnswerFailure } from '@/components/chat/request/stream-json-parser';
import {
  AuthorType,
  ChatInputMode,
  ChatMessage,
  ChatMessageMetadata,
  ChatSettings,
  DEFAULT_CHAT_RESPONSE_FORMAT,
  GetChatMessagesPayload,
  MessageType,
  OutputContent,
  RepeatedChatMessage,
  ResponseFormat,
} from '@/components/chat/types';
import type { ChatMention } from '@/components/chat/types/mention';
import { getErrorMessage } from '@/utils/errors';

import { useMessageAnimation } from './message-animation-provider';
import { useChatMessagesContext } from './messages-provider';
import { usePromptModal } from './prompt-modal-provider';
import { useResponseFormatContext } from './response-format-provider';
import { useSuggestionsContext } from './suggestions-provider';

interface MessagesHandlerContextTypes {
  fetchMessages: (payload?: GetChatMessagesPayload) => Promise<RepeatedChatMessage>;
  /**
   * Resolves to whether the question was sent. `onShown` runs once it is in the chat, before the server has saved it.
   * `mentions` are the pages and people picked from the @ menu, with their ranges in `message`. When the server
   * refuses some, the promise rejects with a `ChatMentionRejectedError` and nothing is reported here: the caller
   * shows the refusal where the mentions were written.
   * A question that is no starter also takes `carriedPages` along, after its own mentions. One of those that the
   * server refuses is taken out and reported here, because no caller wrote it.
   */
  submitQuestion: (
    message: string,
    starter?: { pageContextId: string; session: TokenSessionWitness },
    onShown?: () => void,
    mentions?: readonly ChatMention[]
  ) => Promise<boolean>;
  submitInitialPrompt: (prompt: string, retry?: boolean) => Promise<void>;
  failedInitialPrompt: string | null;
  sourceChoice: PendingSourceChoice | null;
  resumeUnansweredQuestion: () => Promise<void>;
  resumableQuestionId?: number;
  regenerateAnswer: (questionId: number, format?: ResponseFormat) => Promise<void>;
  fetchAnswerStream: (
    questionId: number,
    format?: ResponseFormat,
    onMessage?: (text: string, done?: boolean) => void,
    onProgress?: (step: string) => void,
    signal?: AbortSignal,
    onStop?: () => void
  ) => Promise<void>;
  cancelAnswerStream: () => void;
  questionSending: boolean;
  answerApplying: boolean;
  selectedModelName?: string;
  setSelectedModelName?: (modelName: string, explicit?: boolean) => void;
  chatSettings: ChatSettings | null;
  updateChatSettings: (payload: Partial<ChatSettings>) => Promise<void>;
  registerChatSettingsFlush: (flush: () => Promise<void>) => () => void;
  ragScopeState: RagScopeLoadState;
  refreshRagScope: () => void;
  /**
   * The pages that the reader's last question in this chat mentioned. The next question carries them as context
   * without a place in its text, so that the server reads them again, until the reader takes one out. There are
   * none in a chat that takes no page mentions, nor in an app that cannot show them in Sources.
   */
  carriedPages: readonly string[];
  /** Only the sender sees this reply. The rejected question never entered shared history. */
  pageAccessReply?: string;
  /** Takes a page out of what the next question carries. It does nothing while a question is being sent. */
  stopCarryingPage: (viewId: string) => void;
}

export const MessagesHandlerContext = createContext<MessagesHandlerContextTypes | undefined>(undefined);

const NO_MENTIONS: readonly ChatMention[] = [];

/** What the next question takes along: the pages, and the question of the reader that they come from. */
interface CarriedPages {
  pages: readonly string[];
  from?: MentionedQuestion & { content: string };
}

const NOTHING_CARRIED: CarriedPages = { pages: [] };

/** The words that tell the sender of carried pages that the server refused. */
const CARRIED_REFUSAL_TEXT = {
  send_again: 'chat.mentions.carriedRefused',
  edit_first: 'chat.mentions.carriedRemoved',
} as const satisfies Record<CarriedRefusalNotice['kind'], string>;

interface AnswerStreamRequest {
  scope: { disposed: boolean };
  controller: AbortController;
  obsolete: boolean;
  stopRequested: boolean;
  completed: boolean;
  cancel?: () => void;
  onStop?: () => void;
}

function invalidateAnswerStream(stream: AnswerStreamRequest) {
  stream.obsolete = true;
  stream.controller.abort();
  const cancel = stream.cancel;

  stream.cancel = undefined;
  cancel?.();
}

function latestOwnUnansweredId(head: ChatMessage | undefined, userId?: string) {
  if (userId && head?.author.author_type === AuthorType.Human && head.author.author_uuid === userId &&
    head.message_id > 0 && (head.reply_message_id === undefined || head.reply_message_id === null)) return head.message_id;
}

function useMessagesHandler() {
  const { t } = useTranslation();
  const { workspaceId, chatId, requestInstance, currentUser, renderQuestionMention } = useChatContext();

  const { chatSettings, readCurrentSettings, fetchChatSettings, persistChatSettings, waitForPendingChatSettings, updateChatSettings } =
    useChatSettingsLoader();
  const {
    state: ragScopeState,
    waitUntilReady: waitUntilRagScopeReady,
    refresh: refreshRagScope,
  } = useRagScopeLoader({
    chatId,
    requestInstance,
    fetchChatSettings,
    persistChatSettings,
  });

  // Get the current model from chat settings
  const [selectedModelName, setSelectedModelName] = useState<string>();
  // Track whether the user has explicitly selected a model in this session.
  // Prevents async initialization (fetchChatSettings) from overwriting the user's choice.
  const userExplicitlySelectedModel = useRef(false);

  // Reset the explicit selection flag when chatId changes (new chat opened)
  useEffect(() => {
    userExplicitlySelectedModel.current = false;
  }, [chatId]);

  // Extract model from shared settings (only if user hasn't explicitly selected one)
  useEffect(() => {
    if (chatSettings && !userExplicitlySelectedModel.current) {
      const model = chatSettings.metadata?.ai_model as string | undefined;

      if (model) {
        setSelectedModelName(model);
      }
    }
  }, [chatSettings]);

  const { messageIds, addMessages, insertMessage, removeMessages, saveMessageContent, getMessage } =
    useChatMessagesContext();

  // Use refs for values that change frequently but are only read inside callbacks,
  // to avoid recreating the entire callback chain on each change.
  const selectedModelNameRef = useRef(selectedModelName);

  selectedModelNameRef.current = selectedModelName;
  const messageIdsRef = useRef(messageIds);

  messageIdsRef.current = messageIds;

  // The reader's newest question in the chat, sent or still on its way.
  const lastOwnQuestion = useMemo(
    () => newestQuestionOf(currentUser?.uuid, messageIds, getMessage),
    [currentUser?.uuid, messageIds, getMessage]
  );
  const [releasedPages, setReleasedPages] = useState<ReleasedPages>();
  // Pages are carried where the chat takes page mentions and the app draws them.
  const carriesPages = chatMentionCapability(chatSettings).pages && Boolean(renderQuestionMention);
  const lastMentions = useQuestionMentions(carriesPages ? lastOwnQuestion : undefined);
  const carried = useMemo<CarriedPages>(() => {
    if (!carriesPages || !lastOwnQuestion) return NOTHING_CARRIED;
    const from = {
      questionId: lastOwnQuestion.message_id,
      mentions: lastMentions,
      content: lastOwnQuestion.content,
    };

    return { pages: pagesCarriedFrom(from, releasedPages), from };
  }, [carriesPages, lastOwnQuestion, releasedPages, lastMentions]);
  const carriedRef = useRef(carried);

  carriedRef.current = carried;

  const { responseFormat, responseMode, getMessageResponseFormat, setResponseFormatWithId } = useResponseFormatContext();

  const { currentPromptId } = usePromptModal();

  const { registerAnimation } = useMessageAnimation();
  const { registerFetchSuggestions, startFetchSuggestions } = useSuggestionsContext();
  const [questionSending, setQuestionSending] = useState(false);
  const questionSendingRef = useRef(false);
  const [answerApplying, setAnswerApplying] = useState(false);
  const { pending: sourceChoice, confirmSources } = useSourceReferenceConfirmation(fetchChatSettings);
  const activeStreamRef = useRef<AnswerStreamRequest>();
  const streamScope = useMemo(
    () => ({ workspaceId, chatId, userId: currentUser?.uuid, disposed: false }),
    [workspaceId, chatId, currentUser?.uuid]
  );
  const [accessFailure, setAccessFailure] = useState<{ scope: typeof streamScope; message: string }>();
  const pageAccessReply = accessFailure?.scope === streamScope ? accessFailure.message : undefined;
  const chatSettingsFlushersRef = useRef(new Set<() => Promise<void>>());

  const registerChatSettingsFlush = useCallback((flush: () => Promise<void>) => {
    chatSettingsFlushersRef.current.add(flush);

    return () => {
      chatSettingsFlushersRef.current.delete(flush);
    };
  }, []);

  const flushChatSettings = useCallback(async () => {
    for (const flush of Array.from(chatSettingsFlushersRef.current)) {
      await flush();
    }
  }, []);

  useLayoutEffect(() => {
    streamScope.disposed = false;
    return () => {
      streamScope.disposed = true;
      const stream = activeStreamRef.current;

      if (stream?.scope === streamScope) {
        invalidateAnswerStream(stream);
        activeStreamRef.current = undefined;
      }

      setQuestionSending(false);
      questionSendingRef.current = false;
      setAnswerApplying(false);
    };
  }, [streamScope]);

  const [historyHead, setHistoryHead] = useState<ChatMessage>();
  const historyQuestionId = latestOwnUnansweredId(historyHead, currentUser?.uuid);
  const resuming = useRef(false);
  const resumableQuestionId = !questionSending && !answerApplying && !sourceChoice && historyQuestionId === messageIds[0]
    ? historyQuestionId : undefined;

  const fetchMessages = useCallback(
    async (payload?: GetChatMessagesPayload) => {
      try {
        const data = await requestInstance.getChatMessages(payload);
        const messages = data.messages;

        addMessages(messages);
        // Only a newest-first history page establishes which persisted turn is last.
        if (payload?.before === undefined && payload?.after === undefined && payload?.offset === undefined) {
          setHistoryHead(messages[0]);
        }

        return data;
        // eslint-disable-next-line
      } catch (e: any) {
        toast.error(e.message);
        return Promise.reject(e);
      }
    },
    [requestInstance, addMessages]
  );

  const createAssistantMessage = useCallback(
    (questionId: number, answerId: number, index: number) => {
      registerAnimation(answerId);

      insertMessage(
        {
          message_id: answerId,
          reply_message_id: questionId,
          content: '',
          author: {
            author_uuid: 'assistant',
            author_type: AuthorType.Assistant,
          },
        },
        index
      );
    },
    [insertMessage, registerAnimation]
  );

  const resumeUnansweredQuestion = useCallback(async () => {
    if (resumableQuestionId === undefined || resuming.current || streamScope.disposed) return;
    resuming.current = true;
    try {
      // A second browser may have saved the reply since this one opened the conversation.
      const { messages: [head, preceding] } = await requestInstance.getChatMessages({ limit: 2 });

      if (streamScope.disposed || questionSendingRef.current || messageIdsRef.current[0] !== resumableQuestionId) return;
      if (latestOwnUnansweredId(head, streamScope.userId) === resumableQuestionId) {
        createAssistantMessage(resumableQuestionId, -resumableQuestionId, 0);
      } else if (head?.author.author_type === AuthorType.AI && preceding?.message_id === resumableQuestionId &&
        preceding.reply_message_id === head.message_id) {
        // Bring a reply from another browser and its forward link into the existing history together.
        removeMessages([preceding.message_id, head.message_id]);
        insertMessage(preceding, 0);
        insertMessage(head, 0);
      }

      setHistoryHead(undefined);
    } catch (error) {
      if (!streamScope.disposed) toast.error(getErrorMessage(error));
    } finally {
      resuming.current = false;
    }
  }, [resumableQuestionId, streamScope, requestInstance, createAssistantMessage, removeMessages, insertMessage]);

  const regenerateAnswer = useCallback(
    async (questionId: number, format?: ResponseFormat) => {
      const question = getMessage(questionId);
      const answerId = question?.reply_message_id ?? -questionId;

      if (format) setResponseFormatWithId(questionId, format);
      const newMessages = removeMessages([answerId]);

      setTimeout(() => {
        const index = newMessages.map((message) => message.message_id).indexOf(questionId);

        createAssistantMessage(questionId, answerId, index);
      }, 200);
    },
    [createAssistantMessage, getMessage, removeMessages, setResponseFormatWithId]
  );

  const waitForSourceEdits = useCallback(async (requireParent: boolean) => {
    if (requireParent && !(await waitUntilRagScopeReady())) throw new Error('Unable to validate the AI chat context');
    await flushChatSettings();
    if (!(await waitForPendingChatSettings())) throw new Error('Unable to save the AI chat context');
  }, [waitUntilRagScopeReady, flushChatSettings, waitForPendingChatSettings]);

  const submitQuestion = useCallback<MessagesHandlerContextTypes['submitQuestion']>(
    async (message, starter, onShown, mentions = NO_MENTIONS) => {
      if (questionSendingRef.current) {
        const error = new Error('A question is already being sent');

        toast.error(error.message);
        return Promise.reject(error);
      }

      let optimisticId: number | undefined;
      const senderSession = starter?.session ?? captureTokenSession();
      const isCurrent = () => !streamScope.disposed && isTokenSessionCurrent(senderSession);
      // A starter takes no mentions. Any other question takes along the pages of the reader's last one.
      const carriedAlong = starter ? NOTHING_CARRIED : carriedRef.current;
      const sent = withCarriedPages(mentions, carriedAlong.pages);

      questionSendingRef.current = true;
      setAccessFailure(undefined);
      try {
        setQuestionSending(true);

        await waitForSourceEdits(Boolean(starter) || !usesAutomaticWorkspaceScope(readCurrentSettings()));

        if (!isCurrent()) return false;

        const saved = readCurrentSettings();
        // A page the question mentions is read for it alone, and discovery would offer it as a saved
        // source. A page it only carries does not count: it goes with every later question as well,
        // and would turn discovery off for the rest of the chat.
        const discoverWikiSources = !starter && saved?.source_mode === 'selected' && saved.rag_ids.length > 0 &&
          mentionedPageIds(mentions).length === 0;

        if (!(await confirmSources(message, senderSession, discoverWikiSources, sent)) || !isCurrent()) return false;

        // Capture whether this is the first message BEFORE we insert anything,
        // so the rename-from-first-prompt logic works correctly.
        const isFirstMessage = !messageIdsRef.current || messageIdsRef.current.length === 0;

        // insert fake message to show user message
        const fakeMessageId = Date.now();

        optimisticId = fakeMessageId;
        const author = {
          author_uuid: currentUser?.uuid || '',
          author_type: AuthorType.Human,
        };

        insertMessage(
          {
            message_id: fakeMessageId,
            content: message,
            // The mentions show at once. They go on an author of this message's own: `author` is also
            // laid over the saved question below, where it must leave the server's `meta` as it is.
            author: sent.length > 0 ? { ...author, meta: { mentions: sent } } : author,
          },
          0
        );
        registerAnimation(fakeMessageId);
        onShown?.();

        const promptId = currentPromptId || undefined;

        const question = await requestInstance.submitQuestion({
          content: message,
          message_type: MessageType.User,
          ...(starter && { starter_page_context_id: starter.pageContextId }),
          prompt_id: promptId,
          model_name: selectedModelNameRef.current,
          ...(sent.length > 0 && { mentions: sent }),
        });

        // The question now belongs to shared history. A token refresh in another tab may
        // retire the original witness while the same reader is still viewing the chat.
        const ownsSavedTurn = () => !streamScope.disposed && (isTokenSessionCurrent(senderSession) ||
          (senderSession.userId !== null && captureTokenSession().userId === senderSession.userId));

        if (!ownsSavedTurn()) return true;
        setResponseFormatWithId(question.message_id,
          responseMode === ChatInputMode.FormatResponse ? responseFormat : DEFAULT_CHAT_RESPONSE_FORMAT);
        const answerId = question.reply_message_id ?? -question.message_id;

        // remove fake message
        removeMessages([fakeMessageId]);
        optimisticId = undefined;

        insertMessage(
          {
            ...question,
            author: { ...question.author, ...author },
          },
          0
        );

        // clear suggestions and set placeholder for this question
        registerFetchSuggestions(question.message_id);

        // create assistant message after user message
        setTimeout(() => {
          if (ownsSavedTurn()) createAssistantMessage(question.message_id, answerId, 0);
        }, 200);

        void (async () => {
          try {
            const view = await requestInstance.getCurrentView();

            if (ownsSavedTurn() && isFirstMessage && view) {
              // A page is named in plain words: "Q3 Plan summary", not "@Q3 Plan summary".
              await requestInstance.updateViewName(view, chatNameFromQuestion(message, sent));
            }
            // eslint-disable-next-line
          } catch (e: any) {
            toast.error(e.message);
          }
        })();

        return true;
        // eslint-disable-next-line
      } catch (e: any) {
        if (!isCurrent()) return false;
        if (e instanceof ChatMentionRejectedError) {
          // The settings this chat was opened with offered pages. Read whether they still are.
          if (e.rejections.some(({ reason }) => reason === 'unsupported')) void fetchChatSettings();
          // The next question no longer carries a page that the server refused.
          const refused = refusedCarriedPages(carriedAlong.pages, sent, e.rejections);

          const { from } = carriedAlong;

          if (from && refused.length > 0) {
            setReleasedPages((released) => releasePages(released, from, refused));
          }

          // The message box names refused mentions beside what the sender wrote, so no toast repeats
          // them. Only a carried page that the box does not mention is told of here.
          const notice = carriedRefusalNotice(refused, mentions, e.rejections);

          // The server returns positions only. Use the sender's own words, including the
          // previous question for carried pages. Never request a revoked page's title.
          const blocked = e.rejections.find(({ index, reason }) =>
            reason === 'unavailable' && sent[index]?.type === 'page'
          );
          const page = blocked && sent[blocked.index];

          if (page?.type === 'page') {
            const name = submittedPageLabel(message, sent, page.view_id) ??
              (from && submittedPageLabel(from.content, from.mentions, page.view_id));
            const reply = name
              ? t('chat.mentions.cannotReadPage', { name })
              : t('chat.mentions.cannotReadUnnamedPage');
            const guidance = notice && t(CARRIED_REFUSAL_TEXT[notice.kind], { count: notice.count });

            setAccessFailure({ scope: streamScope, message: guidance ? `${reply} ${guidance}` : reply });
          } else if (notice) {
            toast.error(t(CARRIED_REFUSAL_TEXT[notice.kind], { count: notice.count }));
          }

          return Promise.reject(e);
        }

        if (optimisticId === undefined) {
          toast.error(e.message);
        } else {
          const identity = readErrorIdentity(e);
          const bareUnavailable = identity.sourceDomain === 'http' && identity.httpStatus === 503 && !identity.user_error;

          toast.error(bareUnavailable ? t('chat.sendUnavailable') : getErrorMessage(e));
        }

        return Promise.reject(e);
      } finally {
        if (!streamScope.disposed) {
          if (optimisticId !== undefined) removeMessages([optimisticId]);
          questionSendingRef.current = false;
          setQuestionSending(false);
        }
      }
    },
    [
      t,
      currentUser?.uuid,
      insertMessage,
      registerAnimation,
      currentPromptId,
      requestInstance,
      removeMessages,
      registerFetchSuggestions,
      createAssistantMessage,
      confirmSources,
      fetchChatSettings,
      readCurrentSettings,
      waitForSourceEdits,
      responseFormat,
      responseMode,
      setResponseFormatWithId,
      streamScope,
    ]
  );

  const stopCarryingPage = useCallback((viewId: string) => {
    const question = carriedRef.current.from;

    // What a question takes along is settled once it is on its way.
    if (!question || questionSendingRef.current) return;
    setReleasedPages((released) => releasePages(released, question, [viewId]));
  }, []);

  // The empty view unmounts when the optimistic question appears, then remounts on rollback.
  const initialPromptAttempt = useRef<{ prompt: string; failed: boolean }>();
  const [failedInitialPrompt, setFailedInitialPrompt] = useState<string | null>(null);
  const submitInitialPrompt = useCallback(async (prompt: string, retry = false) => {
    const previous = initialPromptAttempt.current;

    if (previous?.prompt === prompt && !(retry && previous.failed)) return;
    const attempt = { prompt, failed: false };

    initialPromptAttempt.current = attempt;
    setFailedInitialPrompt(null);
    try {
      if (await submitQuestion(prompt) && !streamScope.disposed) {
        await updateChatSettings({ metadata: { initial_prompt_consumed: true } });
      }
    } catch {
      if (!streamScope.disposed && initialPromptAttempt.current === attempt) {
        attempt.failed = true;
        setFailedInitialPrompt(prompt);
      }
    }
  }, [submitQuestion, updateChatSettings, streamScope]);

  const saveAnswer = useCallback(
    async (questionId: number, placeholderId: number, content: string, metadata: ChatMessageMetadata[], isCurrent: () => boolean) => {
      if (!isCurrent()) return;
      try {
        const answer = await requestInstance.saveAnswer({
          question_message_id: questionId,
          content,
          ...(metadata.length !== 0 && { metadata }),
        });

        if (isCurrent()) {
          saveMessageContent(placeholderId, content, metadata, answer.message_id);
          return answer.message_id;
        }
        // eslint-disable-next-line
      } catch (e: any) {
        if (isCurrent()) toast.error(e.message);
      }
    },
    [requestInstance, saveMessageContent]
  );

  const removeAssistantMessage = useCallback(
    (messageId: number) => {
      removeMessages([messageId]);
    },
    [removeMessages]
  );

  const fetchAnswerStream = useCallback(
    async (
      questionId: number,
      requestedFormat?: ResponseFormat,
      onMessage?: (text: string, done?: boolean) => void,
      onProgress?: (step: string) => void,
      signal?: AbortSignal,
      onStop?: () => void
    ) => {
      if (streamScope.disposed || signal?.aborted) return;
      if (activeStreamRef.current) invalidateAnswerStream(activeStreamRef.current);
      const stream: AnswerStreamRequest = {
        scope: streamScope,
        controller: new AbortController(),
        obsolete: false,
        stopRequested: false,
        completed: false,
        onStop,
      };

      activeStreamRef.current = stream;
      const isCurrent = () => !stream.obsolete && !stream.scope.disposed && !signal?.aborted;
      const abortStream = () => {
        invalidateAnswerStream(stream);
        if (activeStreamRef.current === stream) {
          activeStreamRef.current = undefined;
          if (!stream.scope.disposed) setAnswerApplying(false);
        }
      };

      let answerCompletion: Promise<void> | undefined;

      const question = getMessage(questionId);
      // Database message IDs are allocated across all chats. The server assigns the reply ID on save.
      const answerId = question?.reply_message_id ?? -questionId;

      const selectedFormat = getMessageResponseFormat(questionId) ?? requestedFormat ?? DEFAULT_CHAT_RESPONSE_FORMAT;
      const format = selectedFormat.output_content !== OutputContent.TEXT && question?.author.meta?.starter_page_context_id
        ? { output_layout: selectedFormat.output_layout, output_content: OutputContent.TEXT }
        : selectedFormat;

      setResponseFormatWithId(questionId, format);

      const handleMessageProgress = (message: string, metadata: ChatMessageMetadata[], done?: boolean) => {
        if (!isCurrent() || stream.completed || (stream.stopRequested && !done)) return;
        onMessage?.(message, done);
        if (!isCurrent()) return;

        if (done) {
          stream.completed = true;
          if (message) {
            answerCompletion = (async () => {
              const savedId = await saveAnswer(questionId, answerId, message, metadata, isCurrent);

              if (!isCurrent()) return;
              setAnswerApplying(false);
              const latest = messageIdsRef.current[0];

              if (latest === answerId || (savedId !== undefined && latest === savedId)) {
                await startFetchSuggestions(questionId, isCurrent);
              }
            })();
          } else {
            if (answerId) {
              removeAssistantMessage(answerId);
            }

            setAnswerApplying(false);
          }

          return;
        }
      };

      try {
        signal?.addEventListener('abort', abortStream, { once: true });
        setAnswerApplying(true);
        const { cancel, streamPromise } = await requestInstance.fetchAnswerStream(
          {
            question_id: questionId,
            format,
            model_name: selectedModelNameRef.current,
          },
          handleMessageProgress,
          (step) => {
            if (isCurrent() && !stream.stopRequested && !stream.completed) onProgress?.(step);
          },
          stream.controller.signal
        );

        // Fetch may still be waiting for response headers when its owner unmounts.
        // Cancel that late handle too, and observe rejection without retaining the caller.
        if (!isCurrent()) {
          cancel();
          void streamPromise.catch(() => undefined);
          return;
        }

        if (stream.stopRequested) cancel();
        else stream.cancel = cancel;
        await streamPromise;
        stream.cancel = undefined;
        await answerCompletion;
        // eslint-disable-next-line
      } catch (e: any) {
        if (!isCurrent()) return;
        setAnswerApplying(false);
        if (isRetryableAnswerFailure(e)) throw e;
        toast.error(e.message);
        const code = e.code;

        if (code !== ERROR_CODE_NO_LIMIT) {
          // remove assistant message if error is not no limit
          if (answerId) {
            removeAssistantMessage(answerId);
          }

          return;
        }

        // if error is no limit, show assistant message with error
        return Promise.reject(e);
      } finally {
        signal?.removeEventListener('abort', abortStream);
        stream.cancel = undefined;
        stream.onStop = undefined;
      }
    },
    [
      getMessage,
      getMessageResponseFormat,
      setResponseFormatWithId,
      saveAnswer,
      startFetchSuggestions,
      removeAssistantMessage,
      requestInstance,
      streamScope,
    ]
  );

  const cancelAnswerStream = useCallback(() => {
    const stream = activeStreamRef.current;

    if (!stream || stream.obsolete || stream.scope.disposed || stream.stopRequested || stream.completed) return;
    // A manual stop may still produce the transport's final partial answer for persistence.
    stream.stopRequested = true;
    stream.onStop?.();
    const cancel = stream.cancel;

    stream.cancel = undefined;
    cancel?.();
  }, []);

  // Keep the shared model state in sync. Explicit persistence is handled by
  // ModelSelector's request adapter so one selection produces exactly one
  // settings write; initialization only updates local state.
  const updateSelectedModel = useCallback((modelName: string, explicit = true) => {
    if (explicit) {
      userExplicitlySelectedModel.current = true;
    }

    setSelectedModelName(modelName);
  }, []);

  return useMemo(
    () => ({
      fetchMessages,
      submitQuestion,
      submitInitialPrompt,
      failedInitialPrompt,
      sourceChoice,
      resumableQuestionId,
      resumeUnansweredQuestion,
      regenerateAnswer,
      fetchAnswerStream,
      cancelAnswerStream,
      questionSending,
      answerApplying,
      selectedModelName,
      setSelectedModelName: updateSelectedModel,
      chatSettings,
      updateChatSettings,
      registerChatSettingsFlush,
      ragScopeState,
      refreshRagScope,
      carriedPages: carried.pages,
      pageAccessReply,
      stopCarryingPage,
    }),
    [
      fetchMessages,
      submitQuestion,
      submitInitialPrompt,
      failedInitialPrompt,
      sourceChoice,
      resumableQuestionId,
      resumeUnansweredQuestion,
      regenerateAnswer,
      fetchAnswerStream,
      cancelAnswerStream,
      questionSending,
      answerApplying,
      selectedModelName,
      updateSelectedModel,
      chatSettings,
      updateChatSettings,
      registerChatSettingsFlush,
      ragScopeState,
      refreshRagScope,
      carried,
      pageAccessReply,
      stopCarryingPage,
    ]
  );
}

export function MessagesHandlerProvider({ children }: { children: ReactNode }) {
  const value = useMessagesHandler();

  return (
    <MessagesHandlerContext.Provider value={value}>
      {children}
    </MessagesHandlerContext.Provider>
  );
}

export function useMessagesHandlerContext() {
  const context = useContext(MessagesHandlerContext);

  if (!context) {
    throw new Error('useMessagesHandlerContext must be used within a MessagesHandlerProvider');
  }

  return context;
}
