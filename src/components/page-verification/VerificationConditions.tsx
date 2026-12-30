import { endOfDay, startOfDay } from 'date-fns';
import { useTranslation } from 'react-i18next';

import { Filter, useConditionsReadOnly } from '@/application/database-yjs';
import {
  parseVerificationFilter,
  serializeVerificationFilter,
  VerificationFilterCondition,
  VerificationFilterStatus,
  VerificationPredicate,
} from '@/application/database-yjs/fields/verification';
import { ReactComponent as ClearIcon } from '@/assets/icons/close.svg';
import { verificationFilterConditions } from '@/components/database/components/filters/filter-conditions';
import FieldMenuTitle from '@/components/database/components/filters/filter-menu/FieldMenuTitle';
import FilterConditionsSelect from '@/components/database/components/filters/filter-menu/FilterConditionsSelect';
import { useFilterValueUpdater } from '@/components/database/components/filters/filter-menu/FilterEditorContext';
import {
  verificationFilterContent,
  verificationLimitDate,
  verificationLimitLabel,
} from '@/components/database/components/filters/overview/useFilterChipLabel';
import { DateFilterValuePicker } from '@/components/database/components/filters/value-controls/DateFilterValuePicker';
import { filterValueItemClassName } from '@/components/database/components/filters/value-controls/filter-value-item';
import { TemplateLabel } from '@/components/database/components/template/TemplateChoices';
import { Button } from '@/components/ui/button';
import { DropdownMenuItemTick } from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

import { useDayFormat } from './useDayFormat';
import { VerificationStatusIcon, VerificationStatusLabel } from './VerificationStatusIcon';

/** In the order of the groups. */
const statuses = [
  { value: VerificationFilterStatus.Verified, status: 'verified' },
  { value: VerificationFilterStatus.Expired, status: 'expired' },
  { value: VerificationFilterStatus.Unverified, status: 'unverified' },
] as const;

function hasStatus({ condition }: VerificationPredicate) {
  return condition === VerificationFilterCondition.Is || condition === VerificationFilterCondition.IsNot;
}

/** One native leaf editor, shared by the simple chip and advanced rule value. */
export function VerificationFilterMenu({
  filter,
  showHeader = true,
  disabled = false,
}: {
  filter: Filter;
  showHeader?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const readOnly = useConditionsReadOnly();
  const updateFilter = useFilterValueUpdater();
  const value = parseVerificationFilter(filter.condition, filter.content ?? '');
  const cannotEdit = readOnly || disabled;
  const update = (patch: Partial<VerificationPredicate>) => {
    if (cannotEdit) return;
    updateFilter({
      filterId: filter.id,
      fieldId: filter.fieldId,
      ...(patch.condition === undefined ? {} : { condition: patch.condition }),
      transformContent: (current) => {
        const next = { ...parseVerificationFilter(filter.condition, current), ...patch };

        if (next.condition === VerificationFilterCondition.IsEmpty) {
          next.expiresAfterMicros = null;
          next.expiresBeforeMicros = null;
        }

        return serializeVerificationFilter(next);
      },
    });
  };

  return (
    <div className='flex flex-col gap-1' data-testid='verification-filter'>
      {showHeader && (
        <FieldMenuTitle
          fieldId={filter.fieldId}
          filterId={filter.id}
          renderConditionSelect={
            <FilterConditionsSelect
              filter={filter}
              conditions={verificationFilterConditions(t)}
              disabled={cannotEdit}
              onSelect={(condition) => update({ condition })}
            />
          }
        />
      )}
      {hasStatus(value) && (
        <div>
          {statuses.map(({ value: option, status }) => (
            <button
              key={status}
              type='button'
              disabled={cannotEdit}
              data-testid={`verification-filter-${option}`}
              aria-pressed={value.status === option}
              className={filterValueItemClassName}
              onClick={() => update({ status: option })}
            >
              <VerificationStatusLabel status={status} />
              {value.status === option && <DropdownMenuItemTick />}
            </button>
          ))}
        </div>
      )}
      {value.condition !== VerificationFilterCondition.IsEmpty && (
        <>
          {hasStatus(value) && <Separator className='my-1' />}
          <div className='grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 px-2 py-1 text-sm'>
            <VerificationExpiryFilter
              boundary='expiresAfterMicros'
              value={value.expiresAfterMicros}
              disabled={cannotEdit}
              update={update}
            />
            <VerificationExpiryFilter
              boundary='expiresBeforeMicros'
              value={value.expiresBeforeMicros}
              disabled={cannotEdit}
              update={update}
            />
          </div>
        </>
      )}
    </div>
  );
}

/** The value of a rule in one line, for the advanced filter. */
export function VerificationFilterSummary({ filter }: { filter: Filter }) {
  const { t } = useTranslation();
  const formatDay = useDayFormat();
  const value = parseVerificationFilter(filter.condition, filter.content ?? '');
  const status = hasStatus(value) && statuses.find((item) => item.value === value.status)?.status;
  const content = verificationFilterContent(value, t, formatDay);

  return (
    <span className='flex min-w-0 items-center gap-2'>
      {status && <VerificationStatusIcon status={status} />}
      <span className={cn('min-w-0', !content && 'text-text-tertiary')}>
        <TemplateLabel>{content || t('grid.verification.anyDate')}</TemplateLabel>
      </span>
    </span>
  );
}

function VerificationExpiryFilter({
  boundary,
  value,
  disabled,
  update,
}: {
  boundary: 'expiresBeforeMicros' | 'expiresAfterMicros';
  value: bigint | null;
  disabled: boolean;
  update: (patch: Partial<VerificationPredicate>) => void;
}) {
  const { t } = useTranslation();
  const formatDay = useDayFormat();
  const upper = boundary === 'expiresBeforeMicros';
  const label = t(upper ? 'grid.verification.expiresOnOrBefore' : 'grid.verification.expiresOnOrAfter');
  const dateLabel = value === null ? t('grid.verification.anyDate') : verificationLimitLabel(value, t, formatDay);

  return (
    <>
      <span aria-hidden='true' className='text-text-secondary'>
        {label}
      </span>
      <div className='flex min-w-0 items-center gap-1'>
        <div className='min-w-0 flex-1'>
          <DateFilterValuePicker
            isRange={false}
            closeOnSingleSelect
            selected={{ from: value === null ? undefined : verificationLimitDate(value) }}
            disabled={disabled}
            label={
              <>
                <span className='sr-only'>{label}</span>
                <span className={cn('truncate', value === null && 'text-text-tertiary')}>{dateLabel}</span>
              </>
            }
            onSelect={({ from }) => {
              if (!from) return;
              // Bounds include the whole local calendar day, including microseconds.
              const micros =
                BigInt((upper ? endOfDay(from) : startOfDay(from)).getTime()) * 1000n + (upper ? 999n : 0n);

              update({ [boundary]: micros });
            }}
          />
        </div>
        {value !== null && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant='ghost'
                size='icon-sm'
                aria-label={`${t('button.clear')} ${label}`}
                disabled={disabled}
                onClick={() => update({ [boundary]: null })}
              >
                <ClearIcon aria-hidden='true' className='h-5 w-5' />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('grid.field.clearDate')}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </>
  );
}
