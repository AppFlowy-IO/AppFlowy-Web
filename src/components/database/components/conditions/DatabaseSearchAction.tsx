import { type Ref, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as SearchIcon } from '@/assets/icons/search.svg';
import { useDatabaseSearch } from '@/components/database/components/conditions/DatabaseSearchContext';
import { DASHBOARD_ICON_BUTTON_CLASS } from '@/components/database/dashboard/dashboard-ui';
import { Button } from '@/components/ui/button';
import { preventTooltipOnFocus, Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

/** The committed query follows the typing after this pause (both clients). */
export const DATABASE_SEARCH_DEBOUNCE_MS = 300;

/** Mount only while expanded, so a dismissal cancels any pending query. */
export function DatabaseSearchInput({
  value,
  onChange,
  onEscape,
  setQuery,
  inputRef,
  label,
  debounceMs = DATABASE_SEARCH_DEBOUNCE_MS,
  mobile = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onEscape: () => void;
  setQuery: (query: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  label?: string;
  debounceMs?: number;
  mobile?: boolean;
}) {
  const { t } = useTranslation();
  const [composing, setComposing] = useState(false);

  useEffect(() => {
    if (composing) return;
    if (!debounceMs) {
      setQuery(value.trim());
      return;
    }

    const timeout = window.setTimeout(() => setQuery(value.trim()), debounceMs);

    return () => window.clearTimeout(timeout);
  }, [composing, value, setQuery, debounceMs]);

  return (
    <input
      ref={inputRef}
      aria-label={label ?? t('search.label')}
      autoFocus
      className={cn(
        'h-full min-w-0 flex-1 bg-transparent text-text-primary outline-none placeholder:text-text-tertiary',
        mobile ? 'text-base leading-6' : 'text-sm'
      )}
      data-testid='database-actions-search-input'
      enterKeyHint='search'
      onChange={(event) => onChange(event.target.value)}
      onCompositionStart={() => setComposing(true)}
      onCompositionEnd={(event) => {
        onChange(event.currentTarget.value);
        setComposing(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;

        // Escape belongs to the candidate window while composing.
        event.stopPropagation();
        if (composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

        event.preventDefault();
        onEscape();
      }}
      placeholder={t('databaseSearch.placeholder')}
      type='text'
      value={value}
    />
  );
}

export type DatabaseSearchActionVariant = 'toolbar' | 'widget';

/**
 * The Search control of a database toolbar (`toolbar`) or of a dashboard
 * widget header (`widget`, WP09 §1.2): a button that expands in place into a
 * search field. Typing commits the trimmed query after 300 ms; Escape or the
 * clear button clears and collapses; leaving an empty field collapses it,
 * while a query keeps it open. The field container carries
 * `data-search-active` while expanded, which keeps a widget's tools shown.
 */
export function DatabaseSearchAction({
  variant = 'toolbar',
  compact = true,
}: {
  variant?: DatabaseSearchActionVariant;
  /** Toolbar only: the small button of a compact toolbar (Gallery, Feed); a full-size one otherwise. */
  compact?: boolean;
}) {
  const { query, setQuery, clearToken, focusSearchToken } = useDatabaseSearch();

  return (
    <DatabaseToolbarSearch
      variant={variant}
      compact={compact}
      query={query}
      setQuery={setQuery}
      clearToken={clearToken}
      focusSearchToken={focusSearchToken}
    />
  );
}

/** The inline search field also works outside a Yjs database view. */
export function DatabaseToolbarSearch({
  variant = 'toolbar',
  compact = false,
  query,
  setQuery,
  label,
  clearToken = 0,
  focusSearchToken = 0,
  debounceMs = DATABASE_SEARCH_DEBOUNCE_MS,
  collapseOnClear = true,
}: {
  variant?: DatabaseSearchActionVariant;
  compact?: boolean;
  query: string;
  setQuery: (query: string) => void;
  label?: string;
  clearToken?: number;
  focusSearchToken?: number;
  /** Set to zero when the caller already debounces server requests. */
  debounceMs?: number;
  collapseOnClear?: boolean;
}) {
  const { t } = useTranslation();
  const searchLabel = label ?? t('search.label');
  const inputRef = useRef<HTMLInputElement>(null);
  const [expanded, setExpanded] = useState(() => Boolean(query));
  const [inputValue, setInputValue] = useState(query);
  const [handledClearToken, setHandledClearToken] = useState(clearToken);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const handledFocusTokenRef = useRef(focusSearchToken);
  const returnFocusOnEscape = useRef(false);
  const widget = variant === 'widget';

  // "Clear search", or Edit mode, cleared the query: reset the field and collapse it.
  if (handledClearToken !== clearToken) {
    setHandledClearToken(clearToken);
    setInputValue('');
    setExpanded(false);
  }

  useLayoutEffect(() => {
    if (expanded || (!returnFocusOnEscape.current && handledFocusTokenRef.current === focusSearchToken)) return;
    handledFocusTokenRef.current = focusSearchToken;
    buttonRef.current?.focus({ preventScroll: true });
    returnFocusOnEscape.current = false;
  }, [expanded, focusSearchToken]);

  const clearSearch = (collapse = true) => {
    setInputValue('');
    setQuery('');
    if (collapse) setExpanded(false);
    else inputRef.current?.focus();
  };

  if (!expanded) {
    return (
      <Tooltip disableHoverableContent={widget}>
        <TooltipTrigger
          asChild
          onFocus={(event) => {
            if (widget || returnFocusOnEscape.current) preventTooltipOnFocus(event);
          }}
        >
          <Button
            aria-label={searchLabel}
            className={cn(widget && DASHBOARD_ICON_BUTTON_CLASS)}
            data-parity-id={widget ? 'dash-widget-tool-search' : undefined}
            data-testid='database-actions-search'
            onClick={(event) => {
              event.stopPropagation();
              setExpanded(true);
            }}
            ref={buttonRef}
            size={widget || compact ? 'icon-sm' : 'icon'}
            type='button'
            variant='ghost'
          >
            <SearchIcon
              aria-hidden='true'
              className='h-5 w-5'
              data-parity-id={widget ? 'dash-widget-tool-search__icon' : undefined}
            />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{searchLabel}</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <div
      className={cn(
        'flex h-6 items-center gap-1 border border-border-primary bg-fill-content px-1.5 text-sm leading-5',
        widget
          ? 'h-8 w-[min(200px,45cqw)] min-w-0 max-w-[45%] gap-1.5 rounded-200 px-2 focus-within:border-border-theme-thick focus-within:ring-1 focus-within:ring-border-theme-thick hover:border-border-primary-hover supports-[width:1cqw]:max-w-full'
          : 'w-[200px] rounded-300'
      )}
      // The typed text is the committed query (the debounce has elapsed): tests wait on it.
      data-committed={inputValue.trim() === query ? 'true' : 'false'}
      data-parity-id={widget ? 'dash-widget-search-field' : undefined}
      data-search-active='true'
      data-testid='database-actions-search-field'
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null) && !inputValue.trim()) {
          clearSearch();
        }
      }}
      onClick={(event) => event.stopPropagation()}
      role='search'
    >
      <SearchIcon
        aria-hidden='true'
        className={cn('shrink-0 text-icon-secondary', widget ? 'h-5 w-5' : 'h-4 w-4')}
        data-parity-id={widget ? 'dash-widget-search-field__icon' : undefined}
      />
      <DatabaseSearchInput
        inputRef={inputRef}
        label={searchLabel}
        debounceMs={debounceMs}
        setQuery={setQuery}
        value={inputValue}
        onChange={setInputValue}
        onEscape={() => {
          returnFocusOnEscape.current = true;
          clearSearch();
        }}
      />
      {inputValue ? (
        <Button
          aria-label={t('button.clear')}
          className={cn(
            'p-0 text-icon-secondary',
            widget
              ? 'h-6 w-6 !rounded-200 focus-visible:ring-2 focus-visible:ring-border-theme-thick'
              : 'h-5 w-5 rounded-200'
          )}
          data-testid='database-actions-search-clear'
          onClick={() => clearSearch(collapseOnClear)}
          size='icon-sm'
          type='button'
          variant='ghost'
        >
          <CloseIcon aria-hidden='true' className={widget ? 'h-5 w-5' : 'h-3.5 w-3.5'} />
        </Button>
      ) : null}
    </div>
  );
}

export default DatabaseSearchAction;
