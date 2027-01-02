import * as DialogPrimitive from '@radix-ui/react-dialog';
import {
  forwardRef, lazy, type ReactElement, type ReactNode, type RefObject, Suspense, useCallback, useEffect, useId,
  useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { createPortal } from 'react-dom';
import { ErrorBoundary } from 'react-error-boundary';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import {
  type MeetingChatAnswer,
  type MeetingChatClient,
  type MeetingChatSource,
  type MeetingSkill,
  meetingChatClient,
  meetingOutcome,
} from '@/application/services/js-services/http/meeting-chat-api';
import { ViewLayout } from '@/application/types';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as CopyIcon } from '@/assets/icons/copy.svg';
import { ReactComponent as LockIcon } from '@/assets/icons/lock.svg';
import { useLatest } from '@/components/_shared/hooks/useLatest';
import { ViewIcon } from '@/components/_shared/view-icon';
import { useMeetingChatPeek } from '@/components/app/contexts/MeetingChatPeek';
import { ChatInputFrame, chatInputTextClassName } from '@/components/chat/components/chat-input/input-frame';
import { ChatSubmitControl } from '@/components/chat/components/chat-input/submit-control';
import { AnswerActivity } from '@/components/chat/components/chat-messages/answer-activity';
import { HumanQuestionBubble } from '@/components/chat/components/chat-messages/human-question';
import LoadingDots from '@/components/chat/components/ui/loading-dots';
import { focus, TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogPortal, DialogTrigger } from '@/components/ui/dialog';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

import { COPY_META, formatTimestamp, type TabKey } from './ai-meeting.utils';
import { MeetingChatPendingContext, MeetingTaskDestinationContext, useMeetingChat } from './useMeetingChat';
import { useMeetingPortalHost } from './useMeetingPortalHost';

export type { MeetingSkill };

export interface AIMeetingChatHandle {
  open(): void;
  runSkill(question: string, skill: MeetingSkill): void;
}

interface Props {
  workspaceId: string;
  sourceId: string;
  meetingBlockId?: string;
  database?: boolean;
  openMeetingSource?: (source: MeetingChatSource, signal: AbortSignal) => Promise<boolean>;
  selectedBlockIds?: string[];
  onRestoreFocus?: () => void;
  title: string;
  contentRef: RefObject<HTMLElement | null>;
  showTab?: (section: TabKey) => void;
  client?: MeetingChatClient;
  onOpenChange?: (open: boolean) => void;
  renderStarters?: (choose: (question: string) => void, drafting: boolean) => ReactNode;
  renderSkillActions?: (
    skill: MeetingSkill, reply: MeetingChatAnswer, requestId: string, authorize: () => Promise<boolean>,
    freshQuestion?: string
  ) => ReactNode;
}

const AnswerMd = lazy(async () => {
  const module = await import('@/components/chat/components/chat-messages/answer-md');

  return { default: module.AnswerMd };
});

function Answer({ text }: { text: string }) {
  // The shared Markdown editor can load images and turn links into navigation.
  // Only use it for formatted text without embeds, markup or link syntax.
  const literal = <p className='whitespace-pre-wrap break-words'>{text}</p>;

  if (/[<>[\]]|:\/\/|www\./i.test(text) || !/(^|\n)(#{1,6}|[-*]|\d+\.) |\*\*/.test(text)) return literal;

  return (
    <ErrorBoundary fallback={literal}>
      <Suspense fallback={literal}><AnswerMd mdContent={text} /></Suspense>
    </ErrorBoundary>
  );
}

function ClearHistory({ disabled, onConfirm, description }: { disabled: boolean; onConfirm: () => void; description: string }) {
  const { t } = useTranslation();

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type='button' size='sm' variant='ghost' className='text-text-secondary' disabled={disabled}>
          {t('button.clear')}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent showCloseButton closeLabel={t('button.close')}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('document.aiMeeting.chat.clearTitle')}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('button.cancel')}</AlertDialogCancel>
          <AlertDialogAction className={buttonVariants({ variant: 'destructive' })} onClick={onConfirm}>
            {t('button.clear')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ChatActionTooltip({ label, children, longPress, dismissRef }: {
  label: string;
  children: ReactElement;
  longPress?: boolean;
  dismissRef?: RefObject<(() => void) | null>;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number>();
  const schedule = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), 500);
  };

  const dismiss = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
  };

  useImperativeHandle(dismissRef, () => open ? dismiss : null, [open]);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <Tooltip delayDuration={500} open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        asChild
        onFocus={(event) => {
          // Radix applies its delay to hover only. Give keyboard focus the same delay.
          event.preventDefault();
          if (event.target.matches(':focus-visible')) schedule();
        }}
        onTouchStart={longPress ? schedule : undefined}
        onTouchEnd={longPress ? dismiss : undefined}
        onTouchCancel={longPress ? dismiss : undefined}
        onTouchMove={longPress ? dismiss : undefined}
        onBlur={() => window.clearTimeout(timer.current)}
        onClick={() => window.clearTimeout(timer.current)}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent sideOffset={4} className='max-w-xs break-words'>{label}</TooltipContent>
    </Tooltip>
  );
}

function SendQuestion({ disabledReason, onSend }: { disabledReason?: string; onSend: () => void }) {
  const { t } = useTranslation();
  const send = t('document.aiMeeting.chat.send');

  return (
    <ChatActionTooltip label={disabledReason || `${send} (Enter)`}>
      <span className='inline-flex shrink-0'>
        <ChatSubmitControl
          state='send'
          aria-label={send}
          aria-keyshortcuts='Enter'
          disabled={!!disabledReason}
          onClick={onSend}
        />
      </span>
    </ChatActionTooltip>
  );
}

const chatLabels = {
  meetings: {
    prompt: 'document.aiMeeting.chat.meetingsPrompt',
    asking: 'document.aiMeeting.chat.meetingsAsking',
    // The server supplies a subject prompt or a no-match message when there are no sources.
    insufficient: null,
    partial: 'document.aiMeeting.chat.meetingsPartial',
    clear: 'document.aiMeeting.chat.meetingsClearDescription',
  },
  page: {
    prompt: 'document.aiMeeting.chat.pagePrompt',
    asking: 'document.aiMeeting.chat.pageAsking',
    insufficient: 'document.aiMeeting.chat.pageInsufficient',
    partial: 'document.aiMeeting.chat.pagePartial',
    clear: 'document.aiMeeting.chat.pageClearDescription',
  },
  meeting: {
    prompt: 'document.aiMeeting.chat.prompt',
    asking: 'document.aiMeeting.chat.asking',
    insufficient: 'document.aiMeeting.chat.insufficient',
    partial: 'document.aiMeeting.chat.partial',
    clear: 'document.aiMeeting.chat.clearDescription',
  },
} as const;

const scopeLabels = {
  page: ['onlyThisPage', 'pageScopeHint'],
  selection: ['onlySelection', 'selectionScopeHint'],
  meetings: ['onlyMeetings', 'meetingsScopeHint'],
  meeting: ['onlyThisMeeting', 'meetingScopeHint'],
  database: ['onlyThisView', 'databaseScopeHint'],
} as const;

export const AIMeetingChat = forwardRef<AIMeetingChatHandle, Props>(function AIMeetingChat({
  workspaceId, sourceId, meetingBlockId, title, contentRef, showTab, client = meetingChatClient,
  onOpenChange, renderStarters, renderSkillActions, selectedBlockIds, onRestoreFocus, database = false, openMeetingSource,
}, ref) {
  const { t } = useTranslation();
  const { open, ownsChat, suspended, width, setOpen } = useMeetingChatPeek();
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [focused, setFocused] = useState(false);
  const log = useRef<HTMLDivElement | null>(null);
  const { host: historyHost, attach: attachHistory } = useMeetingPortalHost();
  const readingPosition = useRef<{ top: number; focused: HTMLElement | null }>();
  const user = useCurrentUserOptional();
  const name = user?.name?.trim() || user?.email?.trim() || 'Anonymous';
  const page = meetingBlockId === undefined;
  const selected = !!selectedBlockIds?.length;
  const context = openMeetingSource ? 'meetings' : database ? 'database' : 'page';
  const chat = useMeetingChat(client, workspaceId, sourceId, meetingBlockId, ownsChat, suspended, selectedBlockIds, context);
  const scope = openMeetingSource ? 'meetings' : page ? 'page' : 'meeting';
  const copy = chatLabels[scope];
  const dismissScopeHint = useRef<(() => void) | null>(null);
  const [scopeLabel, scopeHint] = scopeLabels[database || chat.embeddedTitle ? 'database' : selected ? 'selection' : scope];
  const prompt = t(selected ? 'document.aiMeeting.chat.selectionPrompt' : copy.prompt);
  const asking = chat.pending === 'asking';
  const lengthErrorId = useId();
  const lengthError = chat.tooLong ? t('document.aiMeeting.chat.tooLong') : undefined;

  useEffect(() => {
    if (!open) readingPosition.current = undefined;
    else if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [asking, chat.turns, historyHost, open]);

  useLayoutEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  function changeOpen(next: boolean) {
    if (suspended) return;
    if (next) chat.resume();
    setOpen(next);
  }

  useImperativeHandle(ref, () => ({
    open: () => changeOpen(true),
    runSkill(question, skill) {
      if (suspended || chat.pending) return;
      setOpen(true);
      chat.resume(question, skill);
    },
  }));

  async function copyAnswer(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t('document.aiMeeting.chat.copied'));
    } catch {
      toast.error(t('document.aiMeeting.chat.copyError'));
    }
  }

  function reveal(source: MeetingChatSource, signal: AbortSignal) {
    if (openMeetingSource) return openMeetingSource(source, signal);
    // Peeks and linked views may render copies of this document. A page
    // citation must stay in this Slate editor, even when block IDs repeat.
    if (source.meeting_section === 'database') return false;
    const root = contentRef.current;

    if (!root) return false;
    const type = source.meeting_section === 'page' ? undefined : COPY_META[source.meeting_section].dataBlockType;
    const block = Array.from(root.querySelectorAll<HTMLElement>('[data-block-id]')).find((element) =>
      element.dataset.blockId === source.block_id &&
      (!type || !!element.closest('[data-block-type="' + type + '"]')) &&
      (!page || element.closest('[data-slate-editor]') === root)
    );

    if (!block) return false;
    const content = block.closest('.ai-meeting-content');

    if (source.meeting_section === 'page') {
      if (!page || content) return false;
    } else {
      if (!content) return false;
      if (page) {
        const meeting = content.closest('.ai-meeting-block');

        if (!meeting || !source.meeting_block_id ||
          meeting.closest<HTMLElement>('[data-block-id]')?.dataset.blockId !== source.meeting_block_id) return false;
        meeting.dispatchEvent(new CustomEvent('ai-meeting-switch-tab', {
          bubbles: true, detail: { tabKey: source.meeting_section },
        }));
      } else {
        if (content !== root) return false;
        showTab?.(source.meeting_section);
      }
    }

    // In the narrow full-screen view, dismiss chat to expose the source.
    // A docked conversation stays alongside the passage for the next question.
    if (!width) changeOpen(false);
    requestAnimationFrame(() => {
      if (!block.isConnected || !contentRef.current?.contains(block)) return;
      block.scrollIntoView({ block: 'center', behavior: 'smooth' });
      block.classList.add('highlight-block');
      setTimeout(() => block.classList.remove('highlight-block'), 5000);
    });
    return true;
  }

  // Radix swaps its content component when the dock becomes modal. Move the
  // same history host into the new shell so in-progress reviews stay mounted.
  const attachLog = useCallback((node: HTMLDivElement | null) => {
    if (log.current) {
      const active = document.activeElement;

      readingPosition.current = {
        top: log.current.scrollTop,
        focused: active instanceof HTMLElement && log.current.contains(active) ? active : null,
      };
    }

    log.current = node;
  }, []);

  // Typing only updates the composer. Citation clicks still use the current
  // layout and the latest authorized history version.
  const actions = useLatest({ authorize: chat.authorize, reveal, copyAnswer });
  const pending = suspended || !!chat.pending;
  const history = useMemo(() => chat.turns.map((turn) => {
    const { question, reply, request_id: id } = turn;
    const outcome = meetingOutcome(reply);
    const fresh = id === chat.freshRequest && !outcome?.replayed;
    // Old task exchanges can still be reviewed, but a reload or a replay never runs discovery.
    const legacySkill = turn.skill ?? (!fresh && reply.tasks?.length ? 'tasks' : undefined);
    const skill = reply.outcome === undefined ? legacySkill : outcome?.kind === 'proposal' ? outcome.skill : undefined;

    return (
      <div key={id} className='chat-message flex min-w-0 flex-col gap-2'>
        <HumanQuestionBubble name={name}>{question}</HumanQuestionBubble>
        <Answer text={!copy.insufficient || reply.sources.length || outcome?.kind === 'clarify' || reply.localized_fallback === true
          ? reply.answer : t(copy.insufficient)} />
        {!reply.complete && <p className='text-xs text-text-secondary'>{t(copy.partial)}</p>}
        <div className='flex flex-wrap items-center gap-1.5'>
          {reply.sources.map((source, number) => {
            const label = [
              openMeetingSource && source.title,
              t(`document.aiMeeting.tab.${source.meeting_section}` as const),
              source.speaker?.name,
              formatTimestamp(source.speaker?.start_seconds ?? undefined),
            ].filter(Boolean).join(' · ');

            if (!openMeetingSource && source.meeting_section === 'database') {
              return <span key={source.block_id} className='text-xs text-text-secondary'>{number + 1} {label}</span>;
            }

            return (
              <Button
                key={JSON.stringify([source.source_id, source.block_id])}
                type='button'
                size='sm'
                variant='outline'
                className='max-w-full gap-1 px-2 text-xs'
                disabled={pending}
                onClick={() => void actions.current.authorize(turn, source, (signal) => actions.current.reveal(source, signal))}
              >
                <span className='text-text-secondary'>{number + 1}</span>
                <TemplateLabel>{label}</TemplateLabel>
              </Button>
            );
          })}
          {reply.sources.length > 0 && (
            <ChatActionTooltip label={t('button.copy')}>
              <Button
                type='button' size='icon' variant='ghost' aria-label={t('button.copy')}
                onClick={() => void actions.current.copyAnswer(reply.answer)}
              >
                <CopyIcon className='h-5 w-5 text-[color:var(--semantic-icon-secondary)]' aria-hidden />
              </Button>
            </ChatActionTooltip>
          )}
        </div>
        {skill && reply.complete && reply.sources.length > 0 && renderSkillActions?.(
          skill, reply, id, () => actions.current.authorize(turn, reply.sources[0]),
          fresh ? question : undefined
        )}
      </div>
    );
  }), [actions, chat.turns, chat.freshRequest, copy, name, openMeetingSource, pending, renderSkillActions, t]);

  return (
    <Dialog open={open} onOpenChange={changeOpen} modal={open && !width}>
      {!page && <DialogTrigger asChild>
        <Button ref={trigger} type='button' size='sm' variant='ghost' className='gap-1.5 font-medium'>
          <ViewIcon layout={ViewLayout.AIChat} size='small' className='text-icon-primary' aria-hidden />
          {t('document.aiMeeting.chat.ask')}
        </Button>
      </DialogTrigger>}
      <DialogPortal>
        <DialogPrimitive.Content
          data-slot='dialog-content'
          data-meeting-chat-peek=''
          aria-label={prompt}
          aria-labelledby={undefined}
          aria-describedby={undefined}
          style={{ width: width || '100%' }}
          className='fixed inset-y-0 right-0 z-50 flex h-dvh flex-col overflow-hidden border-l border-line-border bg-background-primary text-sm text-text-primary outline-none'
          onInteractOutside={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            if (event.isComposing || event.keyCode === 229) event.preventDefault();
            // The dialog can receive Escape before the nested tooltip.
            else if (dismissScopeHint.current) {
              event.preventDefault();
              dismissScopeHint.current();
            }
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // A second meeting can take over before Radix restores focus.
            if (!document.querySelector('[data-meeting-chat-peek][data-state="open"]')) {
              if (page) onRestoreFocus?.();
              else trigger.current?.focus({ preventScroll: true });
            }
          }}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            const position = readingPosition.current;
            const target = position?.focused?.isConnected ? position.focused : input.current;

            readingPosition.current = undefined;
            if (position && log.current) log.current.scrollTop = position.top;
            target?.focus({ preventScroll: true });
          }}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className='flex shrink-0 items-center gap-2 border-b border-border-primary px-4 py-3'>
            <ViewIcon layout={ViewLayout.AIChat} size='medium' className='shrink-0 text-icon-primary' aria-hidden />
            <div className='min-w-0 flex-1'>
              <DialogPrimitive.Title asChild>
                <div className='font-medium'><TemplateLabel multiline>{chat.embeddedTitle ?? title}</TemplateLabel></div>
              </DialogPrimitive.Title>
              <div className='text-xs text-text-secondary'>{t(database || chat.embeddedTitle ? 'document.aiMeeting.chat.temporary' : 'document.aiMeeting.chat.scope')}</div>
            </div>
            {chat.canClear && (
              <ClearHistory description={t(copy.clear)} disabled={!!chat.pending} onConfirm={chat.clear} />
            )}
            <Button type='button' size='icon' variant='ghost' aria-label={t('button.close')} onClick={() => changeOpen(false)}>
              <CloseIcon className='h-4 w-4' aria-hidden />
            </Button>
          </div>

          {/* Let the pending status announce itself once, then resume announcing replies. */}
          <div
            role='log'
            aria-live={asking || chat.pending === 'loading' ? 'off' : undefined}
            ref={attachLog}
            className='min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-3'
          >
            {chat.pending === 'loading' && (
              <div role='status' aria-live='polite' className='flex items-center justify-center gap-2 text-text-secondary'>
                <LoadingDots aria-hidden />
                {t('document.aiMeeting.chat.loading')}
              </div>
            )}
            {open && chat.ready && !pending && !chat.error && !chat.canClear && !chat.turns.length && renderStarters?.((question) => {
              chat.setDraft(question);
              input.current?.focus();
            }, !!chat.draft)}
            {chat.turns.length > 0 && <div ref={attachHistory} />}
            {asking && (
              <div className='chat-message flex min-w-0 flex-col gap-2'>
                <HumanQuestionBubble name={name}>{chat.draft.trim()}</HumanQuestionBubble>
                <AnswerActivity status={t(copy.asking)} />
              </div>
            )}
          </div>

          <div className='shrink-0 space-y-2 px-4 pb-4 pt-2'>
            {chat.error && <p role='alert' className='text-text-error'>{t(scope === 'page' && chat.error === 'unavailable'
              ? 'document.aiMeeting.chat.pageUnavailable' : `document.aiMeeting.chat.${chat.error}` as const)}</p>}
            {(chat.pending === 'checking' || chat.pending === 'clearing') && (
              <div role='status' className='flex items-center gap-2 text-text-secondary'>
                <LoadingDots aria-hidden />
                {t(`document.aiMeeting.chat.${chat.pending}` as const)}
              </div>
            )}
            {lengthError && <p id={lengthErrorId} role='alert' className='text-text-error'>{lengthError}</p>}
            <ChatInputFrame focused={focused} invalid={chat.tooLong}>
              <TextareaAutosize
                ref={input}
                variant='ghost'
                maxRows={4}
                className={`bg-transparent text-foreground placeholder:text-placeholder focus:caret-primary ${chatInputTextClassName}`}
                value={asking ? '' : chat.draft}
                aria-label={prompt}
                placeholder={prompt}
                aria-invalid={chat.tooLong}
                aria-describedby={lengthError ? lengthErrorId : undefined}
                readOnly={!chat.ready || !!chat.pending}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onChange={(event) => chat.setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    chat.ask();
                  }
                }}
              />
              <div className='flex items-center justify-between gap-2'>
                <ChatActionTooltip label={t(`document.aiMeeting.chat.${scopeHint}`)} longPress dismissRef={dismissScopeHint}>
                  <span
                    tabIndex={0}
                    className={`${focus} flex min-w-0 cursor-help select-none items-center gap-1 rounded-100 px-1.5 text-xs text-text-secondary hover:bg-fill-content-hover focus-visible:bg-fill-content-hover`}
                  >
                    <LockIcon className='h-4 w-4 shrink-0' aria-hidden />
                    {t(`document.aiMeeting.chat.${scopeLabel}`)}
                  </span>
                </ChatActionTooltip>
                {asking ? (
                  <ChatActionTooltip label={t('button.cancel')}>
                    <span className='inline-flex shrink-0'>
                      <ChatSubmitControl state='stop' aria-label={t('button.cancel')} onClick={chat.cancel} />
                    </span>
                  </ChatActionTooltip>
                ) : (
                  <SendQuestion
                    disabledReason={chat.ready && !chat.pending && chat.draft.trim() ? lengthError : t('document.aiMeeting.chat.enterQuestion')}
                    onSend={() => {
                      chat.ask();
                      input.current?.focus();
                    }}
                  />
                )}
              </div>
            </ChatInputFrame>
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
      {ownsChat && historyHost && createPortal(
        <MeetingChatPendingContext.Provider value={pending}>
          <MeetingTaskDestinationContext.Provider value={chat.lastDestination}>
            <div className='space-y-4' onKeyDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
              {history}
            </div>
          </MeetingTaskDestinationContext.Provider>
        </MeetingChatPendingContext.Provider>,
        historyHost
      )}
    </Dialog>
  );
});
