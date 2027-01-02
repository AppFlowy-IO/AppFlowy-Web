import { nanoid } from 'nanoid';
import { createContext, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import {
  MAX_MEETING_SKILLS as MAX_SKILLS,
  MEETING_ACTIONS as DEFAULTS,
  type MeetingSkill,
  type MeetingSkillTemplate,
} from '@/application/services/js-services/http/meeting-chat-api';
import { captureTokenSession, isTokenSessionCurrent, type TokenSessionWitness } from '@/application/session/token';
import { ViewLayout } from '@/application/types';
import { ReactComponent as AIIcon } from '@/assets/icons/ai.svg';
import { ReactComponent as EditIcon } from '@/assets/icons/edit.svg';
import { ReactComponent as MinusIcon } from '@/assets/icons/minus.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { ReactComponent as TemplateIcon } from '@/assets/icons/template.svg';
import { SupportMenu } from '@/components/_shared/help/Help';
import { ViewIcon } from '@/components/_shared/view-icon';
import { TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { isMac } from '@/utils/hotkeys';

import { useMeetingSkillDefaults } from './useMeetingSkillDefaults';

// These use the same private answer route as a personal prompt. Only the
// original actions can request a task preview or summary replacement.
const DRAFTS = ['actionDraft', 'handoff', 'gaps', 'painPoints', 'prd'] as const;
const CHANGED = 'appflowy-meeting-skills-changed';

interface Skill {
  id: string;
  name: string;
  prompt: string;
}

function kind(id: string): MeetingSkill {
  return DEFAULTS.find((name) => name === id) ?? 'custom';
}

function valid({ id, name, prompt }: Skill) {
  return typeof id === 'string' && !!id && typeof name === 'string' && !!name.trim() && name.length <= 80 &&
    typeof prompt === 'string' && !!prompt.trim() && new TextEncoder().encode(prompt.trim()).length <= 2000;
}

function savedSkills(text: string | null): Skill[] {
  if (!text) return [];
  try {
    const skills = JSON.parse(text);

    if (Array.isArray(skills)) return skills.filter((skill) => skill && valid(skill)).slice(0, MAX_SKILLS);
  } catch {
    // Unreadable browser preferences must not block built-in actions.
  }

  return [];
}

function subscribe(refresh: () => void) {
  window.addEventListener(CHANGED, refresh);
  window.addEventListener('storage', refresh);
  return () => {
    window.removeEventListener(CHANGED, refresh);
    window.removeEventListener('storage', refresh);
  };
}

function SkillButton({ label, children, onClick, round, shortcut, hideTooltip }: {
  label: string; children: ReactNode; onClick: () => void; round?: boolean; shortcut?: boolean; hideTooltip?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number>();

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <Tooltip delayDuration={500} open={open && !hideTooltip} onOpenChange={setOpen}>
      <TooltipTrigger
        asChild
        onFocus={(event) => {
          event.preventDefault();
          if (event.target.hasAttribute('data-return-focus')) return;
          if (event.target.matches(':focus-visible')) timer.current = window.setTimeout(() => setOpen(true), 500);
        }}
        onBlur={() => { clearTimeout(timer.current); setOpen(false); }}
      >
        <Button
          type='button'
          size={round ? 'icon-lg' : 'icon'}
          variant={round ? 'outline' : 'ghost'}
          className={cn('max-sm:h-10 max-sm:w-10', round && 'rounded-full')}
          aria-label={shortcut ? `Eva · ${label}` : label}
          aria-keyshortcuts={shortcut ? (isMac() ? 'Meta+J' : 'Control+J') : undefined}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent sideOffset={4} className={shortcut ? 'flex-row items-center gap-2 whitespace-nowrap' : undefined}>
        {label}{shortcut && <TooltipShortcut className='text-text-on-fill'>{isMac() ? '⌘J' : 'Ctrl+J'}</TooltipShortcut>}
      </TooltipContent>
    </Tooltip>
  );
}

export function EvaButton({ onAsk, expanded, meetings }: { onAsk: () => void; expanded?: boolean; meetings?: boolean }) {
  const { t } = useTranslation();
  const label = t(meetings ? 'document.aiMeeting.chat.meetingsLaunch' : 'document.aiMeeting.chat.pageLaunch');

  return (
    <SkillButton round shortcut hideTooltip={expanded} label={label} onClick={onAsk}>
      <ViewIcon layout={ViewLayout.AIChat} size='small' className='text-icon-primary' aria-hidden />
    </SkillButton>
  );
}

export type RunMeetingSkill = (prompt: string, skill: MeetingSkill) => void;

// A page can watch the block's position and invoke its skills without copying meeting content.
export interface PageMeeting {
  id: string;
  anchor: HTMLElement;
  run: RunMeetingSkill;
}

export const PageMeetings = createContext<((meeting: PageMeeting) => () => void) | null>(null);

interface Props {
  workspaceId: string;
  docked?: boolean;
  inView?: boolean;
  onAsk?: () => void;
  onRun: RunMeetingSkill;
}

/** Discard an open edit before switching the workspace or localized defaults. */
export function MeetingSkills(props: Props) {
  const { i18n } = useTranslation();
  const locale = i18n?.language || i18n?.resolvedLanguage || 'en';
  const [session] = useState(captureTokenSession);

  return <SkillMenu key={JSON.stringify([props.workspaceId, locale])} {...props} locale={locale} session={session} />;
}

function SkillMenu({ workspaceId, docked, inView = true, onAsk, onRun, locale, session }: Props & {
  locale: string; session: TokenSessionWitness;
}) {
  const { t } = useTranslation();
  const remote = useMeetingSkillDefaults(workspaceId, locale, session);
  const [expanded, setExpanded] = useState(!docked);
  // Control the popover so the panel is pinned before focus moves into its portal.
  const [supportOpen, setSupportOpen] = useState(false);
  const primaryButton = useRef<HTMLButtonElement>(null);
  const keyboard = useRef(false);
  const [dialog, setDialog] = useState<'library' | 'edit'>();
  const [draft, setDraft] = useState<Skill>({ id: '', name: '', prompt: '' });
  const [failed, setFailed] = useState(false);
  const key = `appflowy:meeting-skills:${workspaceId}:${session.userId}`;

  const text = useSyncExternalStore(subscribe, () => {
    try {
      return session.userId && isTokenSessionCurrent(session) ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  });
  const saved = savedSkills(text);
  // Keep all nine existing personal slots. Edited drafts become personal
  // shortcuts and only untouched suggestions yield space to new ones.
  const custom = saved.filter((s) => kind(s.id) === 'custom').slice(0, MAX_SKILLS - DEFAULTS.length);
  const slots = MAX_SKILLS - DEFAULTS.length - custom.length;
  const defaults: MeetingSkillTemplate[] = remote ?? [...DEFAULTS, ...DRAFTS].map((id) => ({
    id, name: t(`document.aiMeeting.skills.${id}`),
    prompt: t(`document.aiMeeting.skills.${id}Prompt`),
  }));
  const suggestions = defaults.filter(({ id }) => kind(id) === 'custom' && !custom.some((s) => s.id === id)).slice(0, slots);
  const skills = [...custom, ...defaults
    .filter((s) => kind(s.id) !== 'custom' || suggestions.includes(s))
    .map(({ id, name, prompt, page_prompt }) => saved.find((s) => s.id === id) ?? {
      id, name, prompt: docked && id === 'tasks' ? page_prompt ?? t('document.aiMeeting.skills.pageTasksPrompt') : prompt,
    })];
  const atLimit = slots === 0;
  const title = t('document.aiMeeting.skills.title');
  const create = t('document.aiMeeting.skills.create');
  const library = t('document.aiMeeting.skills.library');
  const stale = !isTokenSessionCurrent(session);
  const pinned = !!dialog || supportOpen;
  // Scrolling should dismiss a hover panel without losing an open skill draft or help menu.
  const showSkills = inView || pinned;

  useEffect(() => {
    if (!showSkills) {
      keyboard.current = false;
      setExpanded(false);
      return;
    }

    if (!docked || !expanded || pinned || stale) return;
    // Hover leaves focus in Slate. Handle Escape before the editor drops its
    // selection, preserving the panel's own keyboard and dialog behavior.
    const dismissHover = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.target instanceof Element && event.target.closest('[data-meeting-skills], [role="dialog"], [role="alertdialog"]')) return;
      event.preventDefault();
      event.stopPropagation();
      setExpanded(false);
    };

    document.addEventListener('keydown', dismissHover, true);
    return () => document.removeEventListener('keydown', dismissHover, true);
  }, [docked, expanded, pinned, showSkills, stale]);

  if (stale) return null;
  if (!showSkills) return onAsk ? <EvaButton onAsk={onAsk} /> : null;

  function edit(skill?: Skill) {
    setFailed(false);
    setDraft(skill ?? { id: '', name: '', prompt: '' });
    setDialog('edit');
  }

  function save(remove = false) {
    if (!isTokenSessionCurrent(session)) return;
    if (!session.userId) return setFailed(true);
    const next = saved.filter((skill) => skill.id !== draft.id);

    if (!remove) {
      if ((!draft.id && atLimit) || !valid({ ...draft, id: draft.id || 'new' })) return;
      next.unshift({ id: draft.id || nanoid(), name: draft.name.trim(), prompt: draft.prompt.trim() });
    }

    try {
      localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new Event(CHANGED));
      setDialog(undefined);
    } catch {
      setFailed(true);
    }
  }

  function run(skill: Skill) {
    if (isTokenSessionCurrent(session)) onRun(skill.prompt, kind(skill.id));
  }

  function editButton(skill: Skill) {
    return (
      <SkillButton label={t('document.aiMeeting.skills.editName', { name: skill.name })} onClick={() => edit(skill)}>
        <EditIcon aria-hidden className='h-4 w-4 text-icon-primary' />
      </SkillButton>
    );
  }

  function row(skill: Skill, manage = false) {
    return (
      <div key={skill.id} className='flex items-center gap-1'>
        <Button
          type='button'
          size='sm'
          variant='ghost'
          className='min-w-0 flex-1 justify-start px-2 max-sm:h-10'
          onClick={() => manage ? edit(skill) : run(skill)}
        >
          <TemplateLabel>{skill.name}</TemplateLabel>
        </Button>
        {editButton(skill)}
      </div>
    );
  }

  // Keep the shortcut mounted through expansion so it retains focus and the pending click.
  const [primary, ...otherSkills] = skills;

  const panel = (
    <div
      role='group'
      aria-label={title}
      contentEditable={false}
      data-meeting-skills={docked ? 'docked' : 'inline'}
      className={cn(
        'min-w-0 max-w-full',
        (!docked || expanded) && 'rounded-500 bg-surface-primary p-2 shadow-sm ring-1 ring-border-primary',
        // Offset the panel padding to keep the shortcut and Eva under the pointer.
        docked && expanded && 'flex max-h-[calc(100dvh-2rem)] translate-x-2 translate-y-2 flex-col overflow-y-auto'
      )}
      onPointerEnter={(event) => {
        if (docked && event.pointerType !== 'touch') setExpanded(true);
      }}
      onPointerLeave={() => {
        if (docked && !keyboard.current && !pinned) setExpanded(false);
      }}
      onFocus={(event) => {
        if (event.target.hasAttribute('data-return-focus')) return;
        keyboard.current = event.target.matches(':focus-visible');
        if (docked && keyboard.current) setExpanded(true);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          keyboard.current = false;
          if (docked && !pinned) setExpanded(false);
        }
      }}
      onKeyDown={(event) => {
        if (docked && event.key === 'Escape' && expanded && !pinned) {
          event.preventDefault();
          event.stopPropagation();
          primaryButton.current?.focus();
          setExpanded(false);
        }
      }}
    >
      {expanded && (
        <>
          <div className='flex items-center gap-1'>
            <div className='min-w-0 flex-1 pl-2 text-xs text-text-secondary'><TemplateLabel>{title}</TemplateLabel></div>
            <SkillButton label={library} onClick={() => setDialog('library')}>
              <TemplateIcon className='h-4 w-4 text-icon-primary' aria-hidden />
            </SkillButton>
            {!atLimit && <SkillButton label={create} onClick={() => edit()}>
              <PlusIcon className='h-4 w-4 text-icon-primary' aria-hidden />
            </SkillButton>}
            <SkillButton label={t('document.aiMeeting.skills.collapse')} onClick={() => setExpanded(false)}>
              <MinusIcon className='h-4 w-4 text-icon-primary' aria-hidden />
            </SkillButton>
          </div>
          <div className='max-h-48 min-h-10 w-72 max-w-full overflow-y-auto overscroll-contain'>
            {otherSkills.map((skill) => row(skill))}
          </div>
          {docked && (
            <div className='mt-1 border-t border-border-primary pt-1'>
              <SupportMenu placement='skills' open={supportOpen} onOpenChange={setSupportOpen} />
            </div>
          )}
        </>
      )}
      <div className='flex items-center justify-end gap-2 pt-1'>
        {expanded && editButton(primary)}
        <Button ref={primaryButton} type='button' size='sm' variant='outline' className='min-w-0 shrink rounded-full shadow-sm max-sm:h-10'
          onClick={() => run(primary)}>
          <AIIcon className='h-4 w-4 text-icon-primary' aria-hidden />
          <TemplateLabel>{primary.name}</TemplateLabel>
        </Button>
        {!expanded && (
          <span className={docked ? 'hidden [@media(hover:none)]:contents' : 'contents'}>
            <SkillButton label={title} onClick={() => setExpanded(true)}>
              <TemplateIcon className='h-4 w-4 text-icon-primary' aria-hidden />
            </SkillButton>
          </span>
        )}
        {onAsk && (docked ? <EvaButton onAsk={onAsk} expanded={expanded} /> :
          <SkillButton round label={`Eva · ${t('document.aiMeeting.chat.ask')}`} onClick={onAsk}>
            <ViewIcon layout={ViewLayout.AIChat} size='small' className='text-icon-primary' aria-hidden />
          </SkillButton>
        )}
      </div>
    </div>
  );

  return (
    <div contentEditable={false} className={docked ? 'contents' : 'flex justify-end px-4 pb-4'} onKeyDown={(event) => event.stopPropagation()}>
      {panel}
      <Dialog open={!!dialog} onOpenChange={(open) => { if (!open) setDialog(undefined); }}>
        <DialogContent
          size='sm'
          className='gap-4 overflow-y-auto'
          closeLabel={t('button.close')}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <DialogHeader>
            <DialogTitle>{dialog === 'library' ? library : draft.id ? t('document.aiMeeting.skills.edit') : create}</DialogTitle>
            <DialogDescription>{t('document.aiMeeting.skills.local')}</DialogDescription>
          </DialogHeader>
          {dialog === 'library' ? (
            <>
              <div>{skills.map((skill) => row(skill, true))}</div>
              {atLimit ? <p className='text-sm text-text-secondary'>{t('document.aiMeeting.skills.limit')}</p>
                : <DialogFooter><Button type='button' onClick={() => edit()}>{create}</Button></DialogFooter>}
            </>
          ) : (
            <>
              <label className='block space-y-1 text-sm'>
                <span>{t('document.aiMeeting.skills.name')}</span>
                <Input autoFocus value={draft.name} maxLength={80} className='w-full'
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
              </label>
              <label className='block space-y-1 text-sm'>
                <span>{t('document.aiMeeting.skills.instructions')}</span>
                <TextareaAutosize className='w-full' minRows={4} maxRows={9} value={draft.prompt}
                  onChange={(event) => setDraft({ ...draft, prompt: event.target.value })} />
              </label>
              {new TextEncoder().encode(draft.prompt.trim()).length > 2000 &&
                <p role='alert' className='text-sm text-text-error'>{t('document.aiMeeting.chat.tooLong')}</p>}
              {failed && <p role='alert' className='text-sm text-text-error'>{t('document.aiMeeting.skills.saveError')}</p>}
              <DialogFooter className='flex-wrap'>
                {saved.some((skill) => skill.id === draft.id) && (
                  <Button type='button' variant='ghost' onClick={() => save(true)}>
                    {defaults.some(({ id }) => id === draft.id)
                      ? t('document.aiMeeting.skills.restore') : t('button.delete')}
                  </Button>
                )}
                <Button type='button' variant='outline' onClick={() => setDialog(undefined)}>{t('button.cancel')}</Button>
                <Button type='button' onClick={() => save()} disabled={!valid({ ...draft, id: draft.id || 'new' })}>
                  {t('button.save')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
