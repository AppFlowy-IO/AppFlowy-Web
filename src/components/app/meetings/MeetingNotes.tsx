import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  listMeetingNotes,
  type MeetingNote,
  type MeetingNotePage,
  type MeetingOrder,
} from '@/application/integrations/meeting-history';
import { ReactComponent as NotesIcon } from '@/assets/icons/ai_notes.svg';
import { ReactComponent as ArrowIcon } from '@/assets/icons/alt_arrow_down.svg';
import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as SearchIcon } from '@/assets/icons/search.svg';
import { ReactComponent as SettingsIcon } from '@/assets/icons/settings.svg';
import { ReactComponent as SortIcon } from '@/assets/icons/sort.svg';
import { ReactComponent as AscendingIcon } from '@/assets/icons/sort_ascending.svg';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { SearchInput } from '@/components/ui/search-input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export const focus = 'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-border-theme-thick';

export function Tool({ label, children, onClick }: { label: string; children: React.ReactNode; onClick: () => void }) {
  return (
    <Tooltip delayDuration={500}>
      <TooltipTrigger asChild>
        <Button variant='ghost' size='icon-lg' aria-label={label} onClick={onClick} className={focus}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

interface Props {
  workspaceId: string;
  supported: boolean;
  refresh: number;
  busy: boolean;
  onOpen: (note: MeetingNote) => void;
  onCreate: () => void;
  onSettings?: () => void;
}

export function MeetingNotes({ workspaceId, supported, refresh, busy, onOpen, onCreate, onSettings }: Props) {
  const { t, i18n } = useTranslation();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState<MeetingOrder>('newest');
  const [cursor, setCursor] = useState<string>();
  const [page, setPage] = useState<MeetingNotePage>();
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [version, retry] = useState(0);
  const newest = order === 'newest';

  useEffect(() => setCursor(undefined), [refresh]);
  useEffect(() => {
    if (!supported) return;
    const controller = new AbortController();
    const { signal } = controller;

    if (!cursor) setPage(undefined);
    setFailed(false);
    setLoading(true);
    const timer = setTimeout(
      () => {
        void listMeetingNotes(workspaceId, signal, query.trim(), order, cursor).then(
          (next) => {
            if (signal.aborted) return;
            setPage((old) => (!cursor || !old ? next : { ...next, items: [...old.items, ...next.items] }));
            setLoading(false);
          },
          () => {
            if (signal.aborted) return;
            setPage(undefined);
            setFailed(true);
            setLoading(false);
          }
        );
      },
      query && !cursor ? 250 : 0
    );

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [workspaceId, query, order, cursor, refresh, supported, version]);

  const Sort = newest ? SortIcon : AscendingIcon;
  const Search = searching ? CloseIcon : SearchIcon;
  const month = new Intl.DateTimeFormat(i18n.language, { year: 'numeric', month: 'short' });
  const groups = new Map<string, MeetingNote[]>();

  for (const note of page?.items ?? []) {
    const name = month.format(note.started_at_ms);
    const notes = groups.get(name) ?? [];

    notes.push(note);
    groups.set(name, notes);
  }

  return (
    <section className='space-y-2'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <h3 className='flex items-center gap-2 font-semibold text-text-secondary'>
          <NotesIcon aria-hidden='true' className='h-5 w-5 text-text-secondary' />
          {t('meetings.recent')}
        </h3>
        <div className='ml-auto flex flex-wrap items-center justify-end gap-1'>
          {supported && (
            <>
              <Tool
                label={t(searching ? 'meetings.closeSearch' : 'meetings.search')}
                onClick={() => {
                  setSearching(!searching);
                  setQuery('');
                  setCursor(undefined);
                }}
              >
                <Search aria-hidden='true' className='h-4 w-4' />
              </Tool>
              <Tool
                label={t(newest ? 'meetings.newest' : 'meetings.oldest')}
                onClick={() => {
                  setOrder(newest ? 'oldest' : 'newest');
                  setCursor(undefined);
                }}
              >
                <Sort aria-hidden='true' className='h-4 w-4' />
              </Tool>
            </>
          )}
          {onSettings && (
            <Tool label={t('meetings.settings')} onClick={onSettings}>
              <SettingsIcon aria-hidden='true' className='h-4 w-4' />
            </Tool>
          )}
          <Button
            disabled={busy}
            onClick={onCreate}
            className='focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-text-on-fill'
          >
            {t('meetings.newMeeting')}
          </Button>
        </div>
      </div>
      {searching && supported && (
        <SearchInput
          autoFocus
          aria-label={t('meetings.search')}
          placeholder={t('meetings.search')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCursor(undefined);
          }}
        />
      )}
      {!supported ? (
        <p className='text-text-secondary'>{t('meetings.unsupported')}</p>
      ) : failed ? (
        <div role='alert' className='flex flex-wrap items-center justify-between gap-2'>
          {t('meetings.noteError')}
          <Button
            variant='outline'
            className={focus}
            onClick={() => {
              setCursor(undefined);
              retry((value) => value + 1);
            }}
          >
            {t('button.retry')}
          </Button>
        </div>
      ) : (
        <>
          {page && !page.items.length && !page.next_cursor && (
            <p role='status' className='text-text-secondary'>
              {t(query.trim() ? 'meetings.noResults' : 'meetings.noNotes')}
            </p>
          )}
          {Array.from(groups, ([name, notes]) => (
            <MeetingMonth key={name} name={name} notes={notes} busy={busy} onOpen={onOpen} />
          ))}
          {loading && <Progress variant='primary' />}
          {!loading && page?.next_cursor && (
            <Button variant='ghost' className={focus} onClick={() => setCursor(page.next_cursor)}>
              {t('button.seeMore')}
            </Button>
          )}
        </>
      )}
    </section>
  );
}

function MeetingMonth({
  name,
  notes,
  busy,
  onOpen,
}: Pick<Props, 'busy' | 'onOpen'> & { name: string; notes: MeetingNote[] }) {
  const { t, i18n } = useTranslation();
  const [expanded, setExpanded] = useState(true);
  const date = new Intl.DateTimeFormat(i18n.language, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  return (
    <div className='rounded-500 bg-surface-container-layer-01 px-3 py-2'>
      <Button variant='ghost' className={focus} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        <ArrowIcon aria-hidden='true' className={'h-4 w-4 text-text-secondary ' + (expanded ? '' : '-rotate-90')} />
        {name}
      </Button>
      {expanded && (
        <>
          <div aria-hidden='true' className='hidden items-center gap-2 py-2 text-xs text-text-secondary sm:flex'>
            <span className='min-w-0 flex-1'>{t('title')}</span>
            <span className='w-1/5'>{t('meetings.date')}</span>
            <span className='w-1/5'>{t('meetings.filedIn')}</span>
            <span className='w-28' />
          </div>
          <ul className='divide-y divide-border-primary border-t border-border-primary'>
            {notes.map((note) => (
              <li key={note.meeting_id} className='flex flex-wrap items-center gap-2 py-2'>
                <div className='flex min-w-32 flex-1 items-center gap-2'>
                  <NotesIcon aria-hidden='true' className='h-4 w-4 shrink-0 text-text-secondary' />
                  <div className='min-w-0 break-words'>
                    <p className='font-medium'>{note.title || t('document.aiMeeting.titleDefault')}</p>
                    <p className='mt-1 text-xs text-text-secondary sm:hidden'>
                      {[date.format(note.started_at_ms), note.filing_label].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </div>
                <span className='hidden w-1/5 break-words text-text-secondary sm:block'>
                  {date.format(note.started_at_ms)}
                </span>
                <span className='hidden w-1/5 break-words text-text-secondary sm:block'>{note.filing_label}</span>
                <div className='ml-auto flex justify-end sm:w-28'>
                  <Button disabled={busy} variant='outline' size='sm' className={focus} onClick={() => onOpen(note)}>
                    {t('meetings.open')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
