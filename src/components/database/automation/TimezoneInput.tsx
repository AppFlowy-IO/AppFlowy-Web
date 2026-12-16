import { useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Input } from '@/components/ui/input';

// Intl normalizes spelling and can turn an alias into a different zone name.
// Cloud expects the original IANA case. Alias words use title case except for
// these abbreviations and compound names from the IANA 2025b links.
const spellings = new Map(
  'ACT BajaNorte BajaSur CHAT ComodRivadavia CST6CDT DeNoronha EasterIsland EST5EDT GB GMT GMT+0 GMT0 IN LHI MST7MDT NSW NZ PST8PDT SU UCT US UTC'
    .split(' ')
    .map((word) => [word.toLowerCase(), word] as const)
);

export function validTimezone(zone: string) {
  if (!/^[A-Z]/.test(zone)) return false;
  try {
    const resolved = new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;

    if (resolved === zone) return true;
    if (resolved.toLowerCase() === zone.toLowerCase()) return false;
    // ICU also accepts non-IANA short names such as PST and CST.
    if (/^[a-z]{3}$/i.test(zone))
      return ['CET', 'EET', 'EST', 'GMT', 'HST', 'MET', 'MST', 'PRC', 'ROC', 'ROK', 'UCT', 'WET'].includes(zone);

    return zone.split(/[/_-]/).every((word) => {
      const expected = spellings.get(word.toLowerCase()) ?? word.slice(0, 1).toUpperCase() + word.slice(1).toLowerCase();

      return expected === word;
    });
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
