import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ReactComponent as CloseIcon } from '@/assets/icons/close.svg';
import { ReactComponent as SearchIcon } from '@/assets/icons/search.svg';
import { DatabaseSearchInput } from '@/components/database/components/conditions/DatabaseSearchAction';
import { useDatabaseSearch } from '@/components/database/components/conditions/DatabaseSearchContext';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { DASHBOARD_ICON_BUTTON_CLASS } from '../dashboard-ui';
import { useWidgetContext } from '../WidgetContext';

import { MOBILE_TOOL_HIT_AREA_CLASS } from './constants';

/**
 * The phone's widget search (WP14 §1.4.5): WP09's search in a field that
 * takes the header's width in place of the title. 40px tall, a 20px icon,
 * 16px text (no zoom on iOS) and a clear button. Typing commits the trimmed
 * query after 300 ms; Escape, the clear button or leaving it empty clears the
 * search and gives the title back, while a query keeps it open. It is never a
 * sheet: the keyboard would hide the results.
 */
export function MobileWidgetSearchField({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { setSearchActive } = useWidgetContext();
  const { query, setQuery, clearToken } = useDatabaseSearch();
  const [inputValue, setInputValue] = useState(query);
  const handledClearTokenRef = useRef(clearToken);

  // "Clear search" (the empty state) cleared the query: give the title back.
  useEffect(() => {
    if (handledClearTokenRef.current === clearToken) return;
    handledClearTokenRef.current = clearToken;
    setInputValue('');
    setSearchActive(false);
  }, [clearToken, setSearchActive]);

  const closeSearch = () => {
    setInputValue('');
    setQuery('');
    setSearchActive(false);
  };

  return (
    <div
      className={cn(
        'flex h-10 min-w-0 flex-1 items-center gap-1.5 rounded-300 border border-border-primary bg-fill-content px-2 focus-within:border-border-theme-thick focus-within:ring-1 focus-within:ring-border-theme-thick',
        className
      )}
      // The typed text is the committed query (the debounce has elapsed): tests wait on it.
      data-committed={inputValue.trim() === query ? 'true' : 'false'}
      data-mobile='true'
      data-search-active='true'
      data-testid='database-actions-search-field'
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null) && !inputValue.trim()) closeSearch();
      }}
      onClick={(event) => event.stopPropagation()}
      role='search'
    >
      <SearchIcon aria-hidden='true' className='h-5 w-5 shrink-0 text-icon-secondary' />
      <DatabaseSearchInput
        mobile
        value={inputValue}
        setQuery={setQuery}
        onChange={setInputValue}
        onEscape={closeSearch}
      />
      {inputValue ? (
        <Button
          aria-label={t('button.clear')}
          className={cn(DASHBOARD_ICON_BUTTON_CLASS, 'relative shrink-0', MOBILE_TOOL_HIT_AREA_CLASS)}
          data-testid='database-actions-search-clear'
          onClick={closeSearch}
          variant='ghost'
          size='icon-lg'
          type='button'
        >
          <CloseIcon aria-hidden='true' className='h-5 w-5' />
        </Button>
      ) : null}
    </div>
  );
}

export default MobileWidgetSearchField;
