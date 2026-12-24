import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as DownloadIcon } from '@/assets/icons/download.svg';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { ReactComponent as TickIcon } from '@/assets/icons/tick.svg';
import { ReactComponent as HistoryIcon } from '@/assets/icons/time.svg';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useAppLocale } from '@/i18n/useAppLocale';

import DeleteConfirm from './DeleteConfirm';
import { deleteSlides, deletionProblem } from './deletion';
import { loadSavedDeck, PresentationAPIError } from './presentation-client';
import { spinner } from './PresentationLoading';
import {
  findSlideHistory, isSameVersion, readSlideHistory, versionKey, withoutDeleted,
  type SlideHistoryRows, type Version,
} from './slide-history';

import type { PresentationScope, SlideHistoryEntry } from './server-contract';
import type { SavedDeck } from './types';

/** What the studio does with the history of its page. */
export interface SlideHistoryActions {
  /** What the page opens with, also while an earlier version is on the screen. */
  pageDeck: SavedDeck;
  /** The versions that were deleted here. The rows can come from before. */
  deleted: SlideHistoryEntry[];
  /** Shows a version. `pageDeck` comes along if the page opens with another version than this tab knew. */
  onOpen: (deck: SavedDeck, pageDeck?: SavedDeck) => void;
  onLatest: () => void;
  /** A version was deleted. The promise ends when the page shows what is left. */
  onDeleted: (entry: SlideHistoryEntry) => Promise<void>;
}

interface Props extends SlideHistoryActions {
  scope: PresentationScope;
  /** The newest entries, which are known before the list is read. */
  entries: SlideHistoryEntry[];
  shown: Version;
  /** Missing while this member cannot download slides of this page. */
  onDownload?: (entry: SlideHistoryEntry) => void;
}

/** A link button in a line of text, as large as that text. */
const inlineLink = 'p-0 text-[length:inherit] leading-[inherit]';

const isLater = (a: Pick<SavedDeck, 'createdAt'>, b: Pick<SavedDeck, 'createdAt'>) => Date.parse(a.createdAt) > Date.parse(b.createdAt);

/**
 * The newest entries of a page that has a history. It asks once for each deck that the page opens with, after that deck
 * is on the screen, and nothing waits for the answer.
 */
export function useSlideHistory(scope?: PresentationScope, pageDeck?: Version): SlideHistoryEntry[] | undefined {
  const [known, setKnown] = useState<{ key: string; entries?: SlideHistoryEntry[] }>();
  const key = scope && pageDeck && [scope.workspaceId, scope.pageId, versionKey(pageDeck)].join(':');
  const due = !!key && known?.key !== key;

  useEffect(() => {
    if (!due || !scope) return;
    const controller = new AbortController();

    findSlideHistory(scope, controller.signal).then((entries) => setKnown({ key, entries })).catch(() => undefined);
    return () => controller.abort();
  }, [due, key, scope]);

  // The rows from before another deck are out of date. That there are some stays true.
  return due && known?.entries ? [] : known?.entries;
}

export function useVersionDate(): (createdAt: string) => string {
  const { i18n } = useTranslation();
  const appLocale = useAppLocale();
  // "en" does not say whose English: the browser decides between "23 Dec, 14:05" and "Dec 23, 2:05 PM".
  const locale = navigator.languages.find((tag) => tag.startsWith(`${i18n.language}-`)) ?? appLocale;

  return useMemo(() => {
    const format: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
    const thisYear = new Intl.DateTimeFormat(locale, format);
    const anyYear = new Intl.DateTimeFormat(locale, { ...format, year: 'numeric' });

    return (createdAt) => {
      const date = new Date(createdAt);

      return (date.getFullYear() === new Date().getFullYear() ? thisYear : anyYear).format(date);
    };
  }, [locale]);
}

/** Stands below the title while the deck on the screen is not the one that the page opens with. */
export function EarlierVersion({ deck, pageDeck, onLatest }: { deck: SavedDeck; pageDeck: SavedDeck; onLatest: () => void }) {
  const { t } = useTranslation();
  const formatDate = useVersionDate();
  // The deck of another member can be later than the one that the page opens with.
  const name = isLater(pageDeck, deck) ? 'earlier' : 'other';

  return (
    <span className='flex flex-wrap gap-x-2'>
      {t(`presentation.history.${name}`, { date: formatDate(deck.createdAt), interpolation: { escapeValue: false } })}
      <Button variant='link' className={inlineLink} onClick={onLatest}>
        {t('presentation.history.backToLatest')}
      </Button>
    </span>
  );
}

/** A button with the list of all results of the page below it. */
export default function SlideHistory(props: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button ref={trigger} variant='outline'>
          <HistoryIcon className='h-4 w-4' aria-hidden='true' />
          {t('presentation.history.open')}
        </Button>
      </PopoverTrigger>
      {open && (
        <SlideHistoryList
          {...props}
          container={trigger.current?.closest('[role="dialog"]')}
          onClose={() => setOpen(false)}
        />
      )}
    </Popover>
  );
}

/** What can be done with a version that is not opened first. */
function VersionMenu({ label, container, onDownload, onDelete }: {
  label: string;
  container?: Element | null;
  onDownload?: () => void;
  onDelete?: () => void;
}) {
  const { t } = useTranslation();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant='ghost'
          size='icon'
          // A finger needs more room than the icon. Beside it, a tap opens the version.
          className="relative mr-1 text-text-secondary before:absolute before:-inset-2 before:content-['']"
          aria-label={label}
        >
          <MoreIcon aria-hidden='true' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align='end'
        container={container}
        className='z-[1500] min-w-[160px]'
        onCloseAutoFocus={(event) => {
          // The question that an item opened has the focus already.
          if (document.activeElement?.closest('[role="dialog"]')) event.preventDefault();
        }}
      >
        <DropdownMenuItem disabled={!onDownload} onSelect={onDownload}>
          <DownloadIcon aria-hidden='true' />
          {t('button.download')}
        </DropdownMenuItem>
        {onDelete && (
          <DropdownMenuItem variant='destructive' onSelect={onDelete}>
            <DeleteIcon aria-hidden='true' />
            {t('button.delete')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SlideHistoryList({
  scope,
  entries: known,
  shown,
  pageDeck,
  deleted,
  onOpen,
  onLatest,
  onDeleted,
  onDownload,
  container,
  onClose,
}: Props & { container?: Element | null; onClose: () => void }) {
  const { t } = useTranslation();
  const formatDate = useVersionDate();
  const list = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<SlideHistoryRows>({ entries: known });
  const entries = useMemo(() => withoutDeleted(rows.entries, deleted), [rows, deleted]);
  // The read that runs or ran last: the rows after the known ones, or the first rows.
  const [read, setRead] = useState<{ known?: SlideHistoryRows }>({});
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  // The row that was clicked last, while its deck loads or after that failed.
  const [clicked, setClicked] = useState<{ key: string; state: 'loading' | 'gone' | 'openFailed' }>();
  const opening = useRef<AbortController>();
  // The version that the member may delete after a question, and its place in the list.
  const [asked, setAsked] = useState<{ entry: SlideHistoryEntry; index: number }>();

  useEffect(() => {
    const controller = new AbortController();

    readSlideHistory(scope, controller.signal, read.known).then(
      (next) => {
        if (controller.signal.aborted) return;
        setRows(next);
        setState('ready');
      },
      () => {
        if (!controller.signal.aborted) setState('failed');
      }
    );
    return () => controller.abort();
  }, [scope, read]);

  useEffect(() => {
    const element = list.current;

    if (!element || state !== 'ready' || !rows.after) return;
    const readOn = () => {
      if (element.scrollHeight - element.scrollTop - element.clientHeight > 200) return;
      setState('loading');
      setRead({ known: rows });
    };

    // A list that is too short to scroll asks at once.
    readOn();
    element.addEventListener('scroll', readOn);
    return () => element.removeEventListener('scroll', readOn);
  }, [rows, entries, state]);

  useLayoutEffect(() => {
    // The focused row or button can go away. The keyboard stays in the list then.
    if (document.activeElement === document.body) list.current?.focus();
  }, [rows, state]);

  useEffect(() => () => opening.current?.abort(), []);

  async function show(entry: SlideHistoryEntry) {
    const key = versionKey(entry);

    // The second click of a double click.
    if (clicked?.key === key && clicked.state === 'loading') return;
    opening.current?.abort();
    if (isSameVersion(entry, shown)) return onClose();
    // Another tab can have replaced the deck of the page, or made a later one. That is what the page opens with now.
    const replaced = entries.find((item) => item.latest && item.id === pageDeck.id && item.version !== pageDeck.version);
    const isPageDeck = entry === replaced || (entry.latest && entry.own && isLater(entry, pageDeck));

    if (!replaced && isSameVersion(entry, pageDeck)) {
      onLatest();
      return onClose();
    }

    const controller = new AbortController();

    opening.current = controller;
    setClicked({ key, state: 'loading' });
    try {
      const [deck, current] = await Promise.all([
        loadSavedDeck(scope, entry.id, entry.version, controller.signal),
        replaced && !isPageDeck
          ? loadSavedDeck(scope, replaced.id, replaced.version, controller.signal).catch(() => undefined)
          : undefined,
      ]);

      if (controller.signal.aborted) return;
      onOpen(deck, isPageDeck ? deck : current);
      onClose();
    } catch (error) {
      if (controller.signal.aborted) return;
      setClicked({ key, state: error instanceof PresentationAPIError && error.status === 404 ? 'gone' : 'openFailed' });
    }
  }

  function retry() {
    setState('loading');
    setRead({ known: rows.after ? rows : undefined });
  }

  function ask(entry: SlideHistoryEntry, index: number) {
    // A version that still opens would close the list, and the question with it.
    opening.current?.abort();
    setClicked(undefined);
    setAsked({ entry, index });
  }

  async function remove(entry: SlideHistoryEntry) {
    await deleteSlides(scope, entry);
    await onDeleted(entry);
    setAsked(undefined);
  }

  /** The row can be gone. Then the next one is in its place, so that the keyboard goes on from there. */
  function focusRow(index: number) {
    const items = list.current?.querySelectorAll('li');
    const buttons = items?.[Math.min(index, items.length - 1)]?.querySelectorAll('button');

    (buttons?.[buttons.length - 1] ?? list.current)?.focus();
  }

  // The keys of a menu and of the question come here as well, although they are not inside the list.
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    // Escape closes the menu, the question or the list. The dialog around them would close with it, and also if one of
    // them has just opened and does not listen yet.
    if (event.key === 'Escape') event.stopPropagation();
    if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not([aria-haspopup])')];
    const index = buttons.findIndex((button) => button.parentElement!.contains(document.activeElement));
    const targets: Record<string, number | undefined> = {
      ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1,
    };
    const target = targets[event.key];

    if (target === undefined) return;
    event.preventDefault();
    buttons[target]?.focus();
  }

  return (
    <PopoverContent
      ref={list}
      align='start'
      // Inside the dialog, because a screen reader reads nothing outside it while it is open.
      container={container ?? undefined}
      collisionBoundary={container}
      collisionPadding={8}
      aria-label={t('presentation.history.list')}
      className='ps-history z-[1500] max-h-[min(400px,var(--radix-popover-content-available-height))] w-[372px] max-w-[var(--radix-popover-content-available-width)] overflow-y-auto border border-border-primary p-2 text-text-primary'
      // Escape closes the list and not the dialog around it.
      onEscapeKeyDown={(event) => event.stopPropagation()}
      onKeyDown={onKeyDown}
    >
      <ul>
        {entries.map((entry, index) => {
          const key = versionKey(entry);
          const date = formatDate(entry.createdAt);
          const isShown = isSameVersion(entry, shown);
          const Thumb = entry.rating === 'up' ? ThumbsUp : ThumbsDown;
          const problem = clicked?.key === key && clicked.state !== 'loading' ? clicked.state : undefined;

          return (
            <li key={key}>
              <div className='ps-history-row'>
                <button type='button' aria-current={isShown || undefined} onClick={() => void show(entry)}>
                  <span className='ps-history-title'>
                    <span title={entry.title}>{entry.title}</span>{' '}
                    {entry.latest && entry.id === pageDeck.id && <span className='ps-tag'>{t('presentation.history.latest')}</span>}
                  </span>{' '}
                  <span className='ps-history-details'>
                    {[
                      t('presentation.deck.slideCount', { count: entry.slideCount }),
                      date,
                      entry.edit && t('presentation.history.edited'),
                      !entry.own && t('presentation.history.otherMember'),
                    ].filter(Boolean).join(' · ')}
                    {entry.rating && (
                      <Thumb size={12} fill='currentColor' role='img' aria-label={t(`presentation.feedback.${entry.rating === 'up' ? 'good' : 'bad'}`)} />
                    )}
                  </span>
                  {clicked?.key === key && clicked.state === 'loading' ? (
                    <span className={spinner} aria-hidden='true' />
                  ) : (
                    isShown && <TickIcon aria-hidden='true' />
                  )}
                </button>
                {(onDownload || entry.canDelete) && (
                  <VersionMenu
                    label={[t('button.more'), entry.title, date].join(' · ')}
                    container={container}
                    onDownload={onDownload && (() => {
                      onClose();
                      onDownload(entry);
                    })}
                    onDelete={entry.canDelete ? () => ask(entry, index) : undefined}
                  />
                )}
              </div>
              {problem && <p role='alert'>{t(`presentation.history.${problem}`)}</p>}
            </li>
          );
        })}
      </ul>
      {state === 'loading' && (
        <p role='status' className='flex items-center gap-2'>
          <span className={spinner} aria-hidden='true' />
          {t('presentation.history.loading')}
        </p>
      )}
      {state === 'ready' && !entries.length && <p role='status'>{t('presentation.history.empty')}</p>}
      {state === 'failed' && (
        <p role='alert'>
          {t('presentation.history.failed')}{' '}
          <Button variant='link' className={inlineLink} onClick={retry}>{t('presentation.retry')}</Button>
        </p>
      )}
      {asked && (
        <DeleteConfirm
          title={t('presentation.history.deleteTitle')}
          text={t('presentation.history.deleteText', {
            title: asked.entry.title, date: formatDate(asked.entry.createdAt), interpolation: { escapeValue: false },
          })}
          problemOf={(error) => deletionProblem(error, 'slides')}
          container={container}
          onDelete={() => remove(asked.entry)}
          onClose={() => setAsked(undefined)}
          onCloseAutoFocus={() => focusRow(asked.index)}
        />
      )}
    </PopoverContent>
  );
}
