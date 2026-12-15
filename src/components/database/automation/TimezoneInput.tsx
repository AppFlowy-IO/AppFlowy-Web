import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Input } from '@/components/ui/input';

// Calendar rules need a named zone, never a fixed offset that silently misses DST.
// Accept aliases supported by Intl even when they aren't in supportedValuesOf.
export function validTimezone(zone: string) {
  if (!/^[a-z]/i.test(zone)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

const { supportedValuesOf } = Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] };
const zones = ['UTC', ...(supportedValuesOf?.('timeZone') ?? [])];

export function TimezoneInput({ value, change }: { value: string; change: (value: string) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const [focused, setFocused] = useState(false);
  const invalid = useMemo(() => !validTimezone(value), [value]);

  return (
    <div className='min-w-0'>
      <label className='flex flex-col gap-1'>
        {t('databaseAutomation.timezone')}
        <Input
          required
          value={value}
          aria-invalid={invalid}
          variant={invalid ? 'destructive' : 'default'}
          aria-describedby={invalid ? id + '-error' : undefined}
          list={id}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      {focused && (
        <datalist id={id}>
          {zones.map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
      )}
      {invalid && (
        <p id={id + '-error'} className='mt-1 text-xs text-text-error'>
          {t('databaseAutomation.invalidTimezone')}
        </p>
      )}
    </div>
  );
}
