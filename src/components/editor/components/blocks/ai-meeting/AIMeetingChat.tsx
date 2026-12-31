import { type RefObject, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  type MeetingChatClient,
  type MeetingChatSource,
  meetingChatClient,
} from '@/application/services/js-services/http/meeting-chat-api';
import { ReactComponent as AIIcon } from '@/assets/icons/ai.svg';
import { ReactComponent as ArrowUpIcon } from '@/assets/icons/arrow_up.svg';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { COPY_META, formatTimestamp, type TabKey } from './ai-meeting.utils';
import { useMeetingChat } from './useMeetingChat';

interface Props {
  workspaceId: string;
  sourceId: string;
  meetingBlockId: string;
  title: string;
  contentRef: RefObject<HTMLElement | null>;
  showTab: (section: TabKey) => void;
  client?: MeetingChatClient;
}

function SendQuestion({ disabledReason, onSend }: { disabledReason?: string; onSend: () => void }) {
  const { t } = useTranslation();
  const send = t('document.aiMeeting.chat.send');
  const [open, setOpen] = useState(false);
  const timer = useRef<number>();

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <Tooltip delayDuration={500} open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        asChild
        onFocus={(event) => {
          // Radix applies its delay to hover only. Give keyboard focus the same delay.
          event.preventDefault();
          if (event.target.matches(':focus-visible')) timer.current = window.setTimeout(() => setOpen(true), 500);
        }}
        onBlur={() => window.clearTimeout(timer.current)}
      >
        <span className='inline-flex shrink-0'>
          <Button
            type='button'
            size='icon'
            className='rounded-full text-icon-on-fill'
            aria-label={send}
            aria-keyshortcuts='Enter'
            disabled={!!disabledReason}
            onClick={onSend}
          >
            <ArrowUpIcon className='h-4 w-4' aria-hidden />
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent sideOffset={4} className='max-w-xs'>{disabledReason || `${send} (Enter)`}</TooltipContent>
    </Tooltip>
  );
}

export function AIMeetingChat({
  workspaceId, sourceId, meetingBlockId, title, contentRef, showTab, client = meetingChatClient,
}: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const passage = useRef<HTMLElement | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const chat = useMeetingChat(client, workspaceId, sourceId, meetingBlockId);
  const prompt = t('document.aiMeeting.chat.prompt');
  const lengthErrorId = useId();
  const lengthError = chat.tooLong ? t('document.aiMeeting.chat.tooLong') : undefined;

  useEffect(() => {
    if (open && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [chat.turns, open]);

  useEffect(() => {
    if (!open) return;
    // A narrower window can wrap row properties and push the popover anchor below the viewport.
    const keepAnchorVisible = () => {
      const button = trigger.current;
      const rect = button?.getBoundingClientRect();

      if (rect && (rect.top < 0 || rect.bottom > window.innerHeight)) {
        button?.scrollIntoView({ block: 'center' });
      }
    };

    window.addEventListener('resize', keepAnchorVisible);
    return () => window.removeEventListener('resize', keepAnchorVisible);
  }, [open]);

  function changeOpen(next: boolean) {
    if (next) chat.checkSession();
    else chat.cancel();
    setOpen(next);
  }

  function reveal(source: MeetingChatSource) {
    // The same document may be mounted in several peeks. Search only this meeting and section.
    const type = COPY_META[source.meeting_section].dataBlockType;
    const section = contentRef.current?.querySelector('[data-block-type="' + type + '"]');

    if (!section) return false;
    const block = Array.from(section.querySelectorAll<HTMLElement>('[data-block-id]'))
      .find((element) => element.dataset.blockId === source.block_id);

    if (!block || block.closest('.ai-meeting-content') !== contentRef.current) return false;

    // A private citation should never switch the saved tab for collaborators.
    passage.current = block;
    showTab(source.meeting_section);
    setOpen(false);
    return true;
  }

  function onCloseAutoFocus(event: Event) {
    // Wait for the selected tab to render. Returning focus normally can scroll back to the title.
    const block = passage.current;

    if (!block) return;
    passage.current = null;
    event.preventDefault();
    trigger.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      if (!block.isConnected) return;
      block.scrollIntoView({ block: 'center', behavior: 'smooth' });
      block.classList.add('highlight-block');
      setTimeout(() => block.classList.remove('highlight-block'), 5000);
    });
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverTrigger asChild>
        <Button ref={trigger} type='button' size='sm' variant='ghost' className='gap-1.5 font-medium'>
          <AIIcon className='h-5 w-5' aria-hidden />
          {t('document.aiMeeting.chat.ask')}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align='end'
        sideOffset={8}
        collisionPadding={12}
        aria-label={prompt}
        className='flex max-h-[min(75dvh,var(--radix-popover-content-available-height))] w-[min(26rem,calc(100vw-24px))] flex-col overflow-hidden text-sm text-text-primary'
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          input.current?.focus();
        }}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div className='flex items-center gap-2 border-b border-border-primary px-4 py-3'>
          <AIIcon className='h-5 w-5 shrink-0' aria-hidden />
          <div className='min-w-0 flex-1'>
            <div className='font-medium'><TemplateLabel multiline>{title}</TemplateLabel></div>
            <div className='text-xs text-text-secondary'>{t('document.aiMeeting.chat.scope')}</div>
          </div>
          {chat.turns.length > 0 && (
            <Button type='button' size='sm' variant='ghost' className='text-text-secondary' onClick={chat.clear}>
              {t('button.clear')}
            </Button>
          )}
          <Button type='button' size='icon' variant='ghost' aria-label={t('button.close')} onClick={() => changeOpen(false)}>
            <CloseIcon className='h-4 w-4' aria-hidden />
          </Button>
        </div>

        <div role='log' ref={log} className='min-h-0 space-y-4 overflow-y-auto overscroll-contain px-4 py-3'>
          {chat.turns.length === 0 && !chat.pending && !chat.error && (
            <div className='flex flex-wrap gap-2'>
              {[t('document.aiMeeting.chat.decisions'), t('document.aiMeeting.chat.followUps')].map((suggestion) => (
                <Button
                  key={suggestion}
                  type='button'
                  size='sm'
                  variant='outline'
                  className='shrink whitespace-normal text-left'
                  onClick={() => {
                    chat.setDraft(suggestion);
                    input.current?.focus();
                  }}
                >
                  {suggestion}
                </Button>
              ))}
            </div>
          )}
          {chat.turns.map(({ question, reply }, index) => (
            <div key={index} className='space-y-2 whitespace-pre-wrap break-words'>
              <p className='ml-auto w-fit max-w-[90%] rounded-400 bg-fill-content-visible px-3 py-2'>{question.question}</p>
              <p>{reply.sources.length ? reply.answer : t('document.aiMeeting.chat.insufficient')}</p>
              {!reply.complete && <p className='text-xs text-text-secondary'>{t('document.aiMeeting.chat.partial')}</p>}
              <div className='flex flex-wrap gap-1.5'>
                {reply.sources.map((source, number) => {
                  const label = [
                    t(`document.aiMeeting.tab.${source.meeting_section}` as const),
                    source.speaker?.name,
                    formatTimestamp(source.speaker?.start_seconds ?? undefined),
                  ].filter(Boolean).join(' · ');

                  return (
                    <Button
                      key={source.block_id}
                      type='button'
                      size='sm'
                      variant='outline'
                      className='max-w-full gap-1 px-2 text-xs'
                      disabled={!!chat.pending}
                      onClick={() => void chat.openSource(question, source, () => reveal(source))}
                    >
                      <span className='text-text-secondary'>{number + 1}</span>
                      <TemplateLabel>{label}</TemplateLabel>
                    </Button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className='space-y-2 px-4 pb-4'>
          {chat.error && <p role='alert' className='text-text-error'>{t(`document.aiMeeting.chat.${chat.error}` as const)}</p>}
          {chat.pending && <p role='status' className='text-text-secondary'>{t(`document.aiMeeting.chat.${chat.pending}` as const)}</p>}
          {lengthError && <p id={lengthErrorId} role='alert' className='text-text-error'>{lengthError}</p>}
          <div className={cn(
            'flex items-end gap-2 rounded-400 border p-2',
            lengthError ? 'border-border-error-thick' : 'border-border-primary focus-within:border-border-theme-thick'
          )}>
            <TextareaAutosize
              ref={input}
              variant='ghost'
              maxRows={4}
              className='w-full bg-transparent px-1 py-1'
              value={chat.draft}
              aria-label={prompt}
              placeholder={prompt}
              aria-invalid={chat.tooLong}
              aria-describedby={lengthError ? lengthErrorId : undefined}
              readOnly={!!chat.pending}
              onChange={(event) => chat.setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void chat.ask();
                }
              }}
            />
            {chat.pending ? (
              <Button type='button' variant='ghost' size='sm' onClick={chat.cancel}>{t('button.cancel')}</Button>
            ) : (
              <SendQuestion
                disabledReason={chat.draft.trim() ? lengthError : t('document.aiMeeting.chat.enterQuestion')}
                onSend={() => {
                  void chat.ask();
                  input.current?.focus();
                }}
              />
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
