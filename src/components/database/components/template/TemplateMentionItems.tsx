import { CalendarDays, CalendarPlus, Clock, UserRound, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { TemplatePropertyToken, TemplateToken } from '@/application/database-yjs/template/variables';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface TemplateChoice<Token extends TemplatePropertyToken = TemplateToken> {
  kind: 'template';
  key: Token;
  label: string;
  Icon: LucideIcon;
}

export function useTemplateChoices() {
  const { t } = useTranslation();

  return useMemo<TemplateChoice[]>(
    () => [
      {
        kind: 'template',
        key: '@today',
        label: t('grid.rowTemplate.today', { defaultValue: 'Today' }),
        Icon: CalendarDays,
      },
      { kind: 'template', key: '@now', label: t('grid.rowTemplate.now', { defaultValue: 'Now' }), Icon: Clock },
      {
        kind: 'template',
        key: '@today+7',
        label: t('grid.rowTemplate.nextWeek', { defaultValue: 'In one week' }),
        Icon: CalendarPlus,
      },
      { kind: 'template', key: '@me', label: t('grid.rowTemplate.me', { defaultValue: 'Me' }), Icon: UserRound },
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
}: {
  choices: TemplateChoice<Token>[];
  onSelect: (token: Token) => void;
  selected?: string;
}) {
  const { t } = useTranslation();

  if (!choices.length) return null;
  return (
    <div className='flex flex-col gap-0.5 px-2 py-1'>
      <div className='px-2 py-1 text-xs font-medium text-text-secondary'>
        {t('grid.rowTemplate.whenDuplicated', { defaultValue: 'When duplicated' })}
      </div>
      {choices.map(({ key, label, Icon }, index) => (
        <Button
          key={key}
          type='button'
          variant='ghost'
          size='sm'
          data-testid={'template-mention-' + key}
          data-option-index={index}
          aria-pressed={selected === key}
          className={cn(
            'min-h-8 w-full justify-start gap-2 rounded-300 px-2 text-sm font-normal text-text-primary hover:bg-fill-content-hover max-sm:min-h-10',
            selected === key && 'bg-fill-theme-select'
          )}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(key);
          }}
        >
          <Icon aria-hidden className='h-5 w-5 text-icon-secondary' />
          {label}
          {key !== '@this_page' && <span className='ml-auto text-text-secondary'>{key}</span>}
        </Button>
      ))}
    </div>
  );
}
