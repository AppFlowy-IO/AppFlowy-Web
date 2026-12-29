import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { MAX_FORM_CONDITIONS } from '@/application/database-yjs/form-conditions';
import type { ShowWhen, ShowWhenCondition } from '@/application/types/form';
import { ReactComponent as ChevronRight } from '@/assets/icons/alt_arrow_right.svg';
import { ReactComponent as PlusIcon } from '@/assets/icons/plus.svg';
import { TemplateSelect } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';

export type BranchChoice = { condition: ShowWhenCondition; label: string; index: number };

const MATCH_MODES = [
  { value: 'all', label: 'All conditions' },
  { value: 'any', label: 'Any condition' },
];
const MISSING_CHOICE = { value: '-1', label: 'Missing choice' };

function choiceIndex(choices: BranchChoice[], target: ShowWhenCondition) {
  return choices.findIndex(
    ({ condition }) =>
      condition.question_id === target.question_id &&
      condition.operator === target.operator &&
      condition.option_id === target.option_id
  );
}

export function invalidRule(rule: ShowWhen | undefined, choices: BranchChoice[], index: number) {
  if (!rule) return false;
  return (
    !rule.conditions.length ||
    rule.conditions.some((condition) => {
      const choice = choices[choiceIndex(choices, condition)];

      return !choice || choice.index >= index;
    })
  );
}

export function ShowWhenEditor({
  index,
  rule,
  choices,
  onChange,
}: {
  index: number;
  rule?: ShowWhen;
  choices: BranchChoice[];
  onChange: (rule?: ShowWhen) => void;
}) {
  const { t } = useTranslation();
  const earlier = choices.filter((item) => item.index < index);
  const conditions = rule?.conditions ?? [];
  const available = earlier.filter((item) => !conditions.some((c) => choiceIndex([item], c) === 0));

  const options = earlier.map((item, i) => ({ value: String(i), label: item.label }));
  const invalid = invalidRule(rule, choices, index);
  const panelId = useId();
  const [panel, setPanel] = useState({ invalid, open: invalid });

  // A rule that breaks opens the panel and a repaired one closes it. The
  // author can toggle it at any other time.
  if (panel.invalid !== invalid) setPanel({ invalid, open: invalid });

  if (!earlier.length && !rule) return null;
  const removeLabel = panel.open && conditions.length > 0 ? t('button.remove') : '';

  function replace(next: ShowWhenCondition[]) {
    onChange(next.length ? { mode: rule?.mode ?? 'all', conditions: next } : undefined);
  }

  return (
    <div className='px-1 pb-2 pt-1 text-sm' onMouseDown={(e) => e.stopPropagation()}>
      {/* The card's drag sensor takes Space from anything that is not a native control. */}
      <Button
        type='button'
        variant='ghost'
        size='sm'
        aria-expanded={panel.open}
        aria-controls={panel.open ? panelId : undefined}
        className='max-w-full items-start justify-start whitespace-normal text-left text-text-secondary'
        onClick={() => setPanel({ invalid, open: !panel.open })}
      >
        <ChevronRight aria-hidden='true' className={cn('h-5 w-5', panel.open && 'rotate-90')} />
        <span className='min-w-0 break-words'>
          Show when
          {rule &&
            ' · ' +
              conditions
                .map((c) => earlier[choiceIndex(earlier, c)]?.label ?? MISSING_CHOICE.label)
                .join(rule.mode === 'all' ? ' and ' : ' or ')}
        </span>
      </Button>
      {panel.open && (
        <div id={panelId} className='flex flex-col gap-2 px-3 pt-2'>
          {invalid && (
            <div role='alert' className='text-text-error'>
              Choose an earlier question and an available option, or remove this rule.
            </div>
          )}
          {conditions.length > 1 && (
            <TemplateSelect
              label='Match conditions'
              showLabel={false}
              testId='show-when-mode'
              value={rule?.mode ?? 'all'}
              choices={MATCH_MODES}
              onChange={(mode) => onChange({ conditions, mode: mode === 'all' ? 'all' : 'any' })}
            />
          )}
          {conditions.map((condition, i) => {
            const current = choiceIndex(earlier, condition);

            return (
              <div key={i} className='flex items-center gap-2'>
                <TemplateSelect
                  label={'Condition ' + (i + 1)}
                  showLabel={false}
                  wrapChoices
                  testId={'show-when-condition-' + i}
                  value={String(current)}
                  choices={current < 0 ? [MISSING_CHOICE, ...options] : options}
                  onChange={(value) => {
                    const choice = earlier[Number(value)];

                    if (choice) replace(conditions.map((c, n) => (i === n ? choice.condition : c)));
                  }}
                />
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  aria-label={t('form.removeCondition', {
                    action: removeLabel,
                    number: i + 1,
                    // Keep the visible action in the accessible name even without a local template.
                    fallbackLng: [],
                    defaultValue: '{{action}} {{number}}',
                    interpolation: { escapeValue: false },
                  })}
                  onClick={() => replace(conditions.filter((_, n) => n !== i))}
                >
                  {removeLabel}
                </Button>
              </div>
            );
          })}
          <div className='flex flex-wrap gap-2'>
            {available.length > 0 && conditions.length < MAX_FORM_CONDITIONS && (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild>
                  <Button type='button' variant='outline' size='sm'>
                    <PlusIcon aria-hidden='true' className='h-5 w-5 text-icon-secondary' />
                    Add condition…
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align='start'
                  className='max-h-[min(400px,var(--radix-dropdown-menu-content-available-height))] max-w-xs sm:max-w-md'
                >
                  {available.map((item, i) => (
                    <DropdownMenuItem key={i} onSelect={() => replace([...conditions, item.condition])}>
                      <span className='min-w-0 break-words'>{item.label}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {rule && (
              <Button type='button' variant='ghost' size='sm' onClick={() => onChange()}>
                Always show
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
