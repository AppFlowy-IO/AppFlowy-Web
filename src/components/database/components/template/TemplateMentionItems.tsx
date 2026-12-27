import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { TemplatePropertyToken, TemplateToken } from '@/application/database-yjs/template/variables';
import { ReactComponent as CalendarIcon } from '@/assets/icons/calendar.svg';
import { ReactComponent as DateIcon } from '@/assets/icons/date.svg';
import { ReactComponent as ClockIcon } from '@/assets/icons/reminder_clock.svg';
import { ReactComponent as UserIcon } from '@/assets/icons/user.svg';
import { Button } from '@/components/ui/button';
import { DropdownMenuItemTick } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

import { rowFocus } from './TemplateChoices';

export interface TemplateChoice<Token extends TemplatePropertyToken = TemplateToken> {
  kind: 'template';
  key: Token;
  label: string;
  Icon: typeof CalendarIcon;
}

export function useTemplateChoices() {
  const { t } = useTranslation();

  return useMemo<TemplateChoice[]>(
    () => [
      {
        kind: 'template',
        key: '@today',
        label: t('grid.rowTemplate.today', { defaultValue: 'Today' }),
        Icon: DateIcon,
      },
      { kind: 'template', key: '@now', label: t('grid.rowTemplate.now', { defaultValue: 'Now' }), Icon: ClockIcon },
      {
        kind: 'template',
        key: '@today+7',
        label: t('grid.rowTemplate.nextWeek', { defaultValue: 'In one week' }),
        Icon: CalendarIcon,
      },
      { kind: 'template', key: '@me', label: t('grid.rowTemplate.me', { defaultValue: 'Me' }), Icon: UserIcon },
    ],
    [t]
  );
}

export function matchingChoices(choices: TemplateChoice[], query: string) {
  const prefix = query.toLocaleLowerCase();

  return choices.filter(
    ({ key, label }) => key.slice(1).startsWith(prefix) || label.toLocaleLowerCase().startsWith(prefix)
  );
}

export function TemplateMentionItems<Token extends TemplatePropertyToken>({
  choices,
  onSelect,
  selected,
  listId,
  showCheck = false,
}: {
  choices: TemplateChoice<Token>[];
  onSelect: (token: Token) => void;
  selected?: string;
  listId?: string;
  showCheck?: boolean;
}) {
  const { t } = useTranslation();

  const heading = t('grid.rowTemplate.whenDuplicated', { defaultValue: 'When duplicated' });

  if (!choices.length) return null;
  return (
    <div
      id={listId}
      role={listId ? 'listbox' : undefined}
      aria-label={listId ? heading : undefined}
      className='flex flex-col gap-0.5 px-2 py-1'
    >
      <div aria-hidden={listId ? true : undefined} className='px-2 py-1 text-xs font-normal text-text-secondary'>
        {heading}
      </div>
      {choices.map(({ key, label, Icon }, index) => (
        <Button
          key={key}
          type='button'
          variant='ghost'
          size='sm'
          data-testid={'template-mention-' + key}
          data-option-index={index}
          id={listId && listId + '-' + index}
          role={listId ? 'option' : undefined}
          tabIndex={listId ? -1 : undefined}
          aria-selected={listId ? selected === key : undefined}
          aria-pressed={listId ? undefined : selected === key}
          className={cn(
            rowFocus,
            'min-h-8 w-full justify-start gap-2 rounded-300 px-2 text-sm font-normal text-text-primary hover:bg-fill-content-hover max-sm:min-h-10',
            selected === key && 'bg-fill-theme-select'
          )}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(key);
          }}
        >
          {!showCheck && <Icon aria-hidden className='h-5 w-5 shrink-0 text-icon-secondary' />}
          <span className='min-w-0 whitespace-normal break-words text-start'>{label}</span>
          {showCheck
            ? selected === key && <DropdownMenuItemTick aria-hidden />
            : key !== '@this_page' && <span className='ml-auto text-text-secondary'>{key}</span>}
        </Button>
      ))}
    </div>
  );
}
