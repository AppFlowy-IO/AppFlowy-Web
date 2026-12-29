import { fromZonedTime } from 'date-fns-tz';
import { useContext, useId } from 'react';
import { useTranslation } from 'react-i18next';

import type { PropertyValue } from '@/application/services/js-services/http/automation-api';
import { RAW_INTERPOLATION } from '@/components/mcp/rawInterpolation';
import { Input } from '@/components/ui/input';

import { validValue } from './model';
import { RuleZone } from './rule-zone';

/** A fixed date and time, shown and chosen in the time zone of the automation. */
export function DateTimeField({ value, change }: { value: PropertyValue; change: (value: PropertyValue) => void }) {
  const { t } = useTranslation();
  const zone = useContext(RuleZone);
  const errorId = useId();
  const saved = String(value.value ?? '');
  const readable = validValue(value);
  const unreadable = !!saved && !readable;
  // Swedish writes a date and a time like the input, which leaves out seconds that are zero.
  const shown = readable
    ? new Date(saved).toLocaleString('sv-SE', { timeZone: zone }).padStart(19, '0').replace(' ', 'T').replace(/:00$/, '')
    : '';

  return (
    <div className='flex min-w-0 flex-col gap-1'>
      <label className='flex flex-col gap-1'>
        {t('databaseAutomation.dateTime', { zone, ...RAW_INTERPOLATION })}
        <Input
          type='datetime-local'
          step='any'
          max='9999-12-31T23:59:59'
          required={!unreadable}
          aria-invalid={unreadable}
          aria-describedby={unreadable ? errorId : undefined}
          variant={unreadable ? 'destructive' : 'default'}
          value={shown}
          onChange={(e) => {
            const instant = fromZonedTime(e.target.value, zone);

            change({
              ...value,
              value: Number.isFinite(instant.getTime()) ? instant.toISOString().replace('.000', '') : '',
            });
          }}
        />
      </label>
      {unreadable && (
        <p id={errorId} className='text-xs text-text-error'>
          {t('databaseAutomation.unreadableDate', { value: saved, ...RAW_INTERPOLATION })}
        </p>
      )}
    </div>
  );
}
