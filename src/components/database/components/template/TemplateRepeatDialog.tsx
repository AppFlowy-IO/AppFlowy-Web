import { Dialog } from '@mui/material';
import { Repeat2 } from 'lucide-react';
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  canonicalRule,
  defaultRule,
  frequencies,
  LinkedTemplateError,
  openTemplateSchedule,
  type RepeatRule,
  selectedWeekdays,
  TemplateChangedError,
  TemplateDepthError,
  TemplateScope,
  validRule,
} from '@/application/database-yjs/template/schedule';
import { ReactComponent as XIcon } from '@/assets/icons/close.svg';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAppLocale } from '@/i18n/useAppLocale';
import { isUnsupportedRouteError } from '@/utils/errors';

import { TemplateParentContext } from './TemplateParentContext';

type Session = Awaited<ReturnType<typeof openTemplateSchedule>>;
const timeZones =
  (Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf?.('timeZone') ?? [];
const focus = 'focus-visible:ring-2 focus-visible:ring-border-theme-thick';
const action = `${focus} h-10 text-base sm:h-8 sm:text-sm`;
const control = 'mt-2 h-10 w-full rounded-300 px-3 text-base sm:mt-1 sm:h-8 sm:rounded-200 sm:px-2 sm:text-sm';
const selectControl = `${control} min-w-0 border border-border-primary bg-surface-layer-03 font-normal text-text-primary enabled:hover:border-border-primary-hover focus-visible:border-border-theme-thick focus-visible:outline-none disabled:bg-fill-content-hover disabled:text-text-tertiary`;
const label = 'flex min-w-0 flex-col text-xs font-medium text-text-secondary';

// Size each message in the current language, even while its field is valid.
function FieldError({ id, invalid, children }: { id: string; invalid: boolean; children: string }) {
  return (
    <span
      id={id}
      role={invalid ? 'alert' : undefined}
      className={`mt-1 block text-xs font-normal text-text-error ${invalid ? '' : 'invisible'}`}
    >
      {children}
    </span>
  );
}

function WeekdayPicker({
  enabled,
  rule,
  onChange,
}: {
  enabled: boolean;
  rule: RepeatRule;
  onChange: (rule: RepeatRule) => void;
}) {
  const { t } = useTranslation();
  const locale = useAppLocale();
  const days = useMemo(() => {
    const format = (weekday: 'long' | 'short' | 'narrow') =>
      new Intl.DateTimeFormat(locale, { weekday, timeZone: 'UTC' });
    const long = format('long');
    const short = format('short');
    const narrow = format('narrow');

    return Array.from({ length: 7 }, (_, index) => {
      const day = index + 1;
      // January 1, 2024 was a Monday.
      const date = Date.UTC(2024, 0, day);
      const name = short.format(date);

      return { day, full: long.format(date), compact: name.length > 3 ? narrow.format(date) : name };
    });
  }, [locale]);
  const selected = enabled ? selectedWeekdays(rule) : [];

  return (
    <fieldset className='mb-3 min-w-0'>
      <legend className={label}>{t('grid.rowTemplate.repeatOn', { defaultValue: 'Repeat on' })}</legend>
      <div className='mt-2 grid grid-cols-7 gap-1 sm:mt-1'>
        {days.map(({ day, full, compact }) => {
          const pressed = selected.includes(day);
          const last = pressed && selected.length === 1;

          return (
            <Button
              key={day}
              type='button'
              variant={pressed ? 'default' : 'outline'}
              size='sm'
              title={full}
              aria-label={full}
              aria-pressed={pressed}
              data-testid={'template-repeat-weekday-' + day}
              disabled={!enabled || last}
              className={`${focus} h-10 min-w-0 px-0 text-xs font-medium sm:h-8 ${
                last ? 'disabled:bg-fill-theme-thick disabled:text-text-on-fill' : ''
              }`}
              onClick={() => {
                const weekdays = pressed ? selected.filter((value) => value !== day) : [...selected, day];

                onChange(canonicalRule({ ...rule, weekdays }));
              }}
            >
              {compact}
            </Button>
          );
        })}
      </div>
    </fieldset>
  );
}

export function TemplateRepeatDialog({
  scope,
  templateId,
  name,
  onClose,
}: {
  scope: TemplateScope;
  templateId: string;
  name: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const parent = useContext(TemplateParentContext);
  const [session, setSession] = useState<Session>();
  const [rule, setRule] = useState(defaultRule);
  const [mode, setMode] = useState<'off' | 'preset' | 'custom'>('off');
  const enabled = mode !== 'off';
  const custom = mode === 'custom';
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const current = useRef<AbortController>();
  const failed = (reason: unknown) => {
    if (reason instanceof TemplateDepthError)
      return t('grid.rowTemplate.nesting', {
        defaultValue: 'Use at most three template levels. A daily template cannot contain another template.',
      });
    if (reason instanceof LinkedTemplateError)
      return t('grid.rowTemplate.linkedSchedule', { defaultValue: 'Open the linked database to change its schedule.' });
    if (reason instanceof TemplateChangedError)
      return t('grid.rowTemplate.changed', { defaultValue: 'The template changed. Reopen it before saving.' });
    if (isUnsupportedRouteError(reason))
      return t('grid.rowTemplate.scheduleUnavailable', {
        defaultValue: 'This server does not support repeating templates yet. You can still create rows manually.',
      });
    return t('grid.rowTemplate.scheduleFailed', {
      defaultValue: 'Check your connection and let the template sync before trying again.',
    });
  };

  const [failure, setFailure] = useState<unknown>();

  // Validate each field independently with the same rules used to save a schedule.
  const defaults = defaultRule();
  const intervalError = enabled && !validRule({ ...defaults, interval: rule.interval });
  const startError = enabled && !validRule({ ...defaults, start: rule.start });
  const zoneError = enabled && !validRule({ ...defaults, timezone: rule.timezone });
  const invalid = intervalError || startError || zoneError;

  useEffect(() => {
    const controller = new AbortController();

    current.current = controller;
    setSession(undefined);
    setFailure(undefined);
    setError('');
    void openTemplateSchedule(scope, templateId, parent, controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setRule(loaded.rule ?? defaultRule());
        setMode(!loaded.rule ? 'off' : loaded.rule.interval === 1 ? 'preset' : 'custom');
        setSession(loaded);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setFailure(reason);
      });
    return () => controller.abort();
  }, [scope, templateId, parent, retry]);

  const save = async () => {
    const controller = current.current;

    if (!session || !controller || controller.signal.aborted || saving || invalid) return;
    setSaving(true);
    setError('');
    try {
      // Keep weekday choices while trying other units in this draft.
      const { weekdays, ...base } = rule;
      const settings = rule.frequency === 'weekly' && weekdays ? rule : base;

      await session.save(enabled ? settings : null);
      if (controller.signal.aborted) return;
      parent?.changed();
      onClose();
    } catch (reason) {
      if (!controller.signal.aborted) setError(failed(reason));
    } finally {
      if (!controller.signal.aborted) setSaving(false);
    }
  };

  const changeFrequency = (frequency: RepeatRule['frequency'], interval = rule.interval) => {
    setRule({ ...rule, frequency, interval });
  };

  const frequencyOptions = frequencies.map((item) => (
    <option key={item} value={item}>
      {t('grid.rowTemplate.' + item, { defaultValue: item[0].toUpperCase() + item.slice(1) })}
    </option>
  ));

  const hint = parent
    ? t('grid.rowTemplate.nested', {
        defaultValue:
          'Each copy of this database starts its own schedule. A daily template cannot contain another template.',
      })
    : t('grid.rowTemplate.repeatCloud', {
        defaultValue:
          'Cloud creates rows even when the app is closed. A daily template cannot contain another template.',
      });

  return (
    <Dialog
      open
      onClose={() => !saving && onClose()}
      aria-labelledby={id}
      maxWidth={false}
      slotProps={{
        paper: {
          className: '!m-2 w-[300px] !max-w-[calc(100vw-16px)] !rounded-500 !bg-surface-layer-03 sm:w-[400px]',
        },
      }}
    >
      <form
        className='flex min-h-0 min-w-0 flex-col px-5 py-4 text-base text-text-primary sm:text-sm [[data-dark-mode=true]_&]:[color-scheme:dark]'
        data-testid='template-repeat-dialog'
        onChange={() => setError('')}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className='mb-1 flex shrink-0 items-center gap-2'>
          <Repeat2 aria-hidden className='h-5 w-5 text-icon-secondary' />
          <h2 id={id} className='flex-1 text-base font-semibold'>
            {t('grid.rowTemplate.repeating', { defaultValue: 'Repeat' })}
          </h2>
          <Button
            type='button'
            variant='ghost'
            size='icon'
            className={focus}
            aria-label={t('button.close', { defaultValue: 'Close' })}
            disabled={saving}
            onClick={onClose}
          >
            <XIcon aria-hidden className='h-5 w-5' />
          </Button>
        </div>
        <div className='mb-4 shrink-0 truncate text-text-secondary' title={name}>
          {name}
        </div>
        <div className='relative -mx-1 min-h-0 overflow-y-auto px-1'>
          {!session && !failure && (
            <div role='status' className='absolute inset-0 grid place-items-center text-text-secondary'>
              {t('button.loading', { defaultValue: 'Loading…' })}
            </div>
          )}
          {!failure && (
            <fieldset
              aria-hidden={!session}
              disabled={saving || !session}
              className={`flex min-w-0 flex-col gap-1 ${session ? '' : 'invisible'}`}
            >
              <label className={label}>
                {t('grid.rowTemplate.repeating', { defaultValue: 'Repeat' })}
                <select
                  className={selectControl}
                  data-testid='template-repeat-frequency'
                  value={mode === 'preset' ? rule.frequency : enabled ? 'custom' : ''}
                  onChange={(event) => {
                    const choice = event.target.value;
                    const frequency = frequencies.find((item) => item === choice);

                    if (frequency) {
                      setMode('preset');
                      changeFrequency(frequency, 1);
                    } else {
                      setMode(choice === 'custom' ? 'custom' : 'off');
                    }
                  }}
                >
                  {frequencyOptions}
                  <option value='custom'>{t('datePicker.reminderOptions.custom', { defaultValue: 'Custom' })}</option>
                  <option value=''>{t('grid.rowTemplate.noRepeat', { defaultValue: 'Does not repeat' })}</option>
                </select>
              </label>
              <div className='mt-3'>
                <div className='flex min-w-0 flex-col gap-4 sm:flex-row'>
                  <label className={`${label} flex-1`}>
                    {t('grid.rowTemplate.frequency', { defaultValue: 'Frequency' })}
                    <select
                      className={selectControl}
                      disabled={!custom}
                      data-testid='template-repeat-custom-unit'
                      value={rule.frequency}
                      onChange={(event) => {
                        const frequency = frequencies.find((item) => item === event.target.value);

                        if (frequency) changeFrequency(frequency);
                      }}
                    >
                      {frequencyOptions}
                    </select>
                  </label>
                  <div className={`${label} sm:w-28`}>
                    <label htmlFor={id + '-interval'}>
                      {t('grid.rowTemplate.interval', { defaultValue: 'Interval' })}
                    </label>
                    <Input
                      id={id + '-interval'}
                      disabled={!custom}
                      aria-invalid={intervalError}
                      aria-describedby={intervalError ? id + '-interval-error' : undefined}
                      variant={intervalError ? 'destructive' : 'default'}
                      className={control}
                      type='number'
                      min={1}
                      max={365}
                      required
                      value={Number.isNaN(rule.interval) ? '' : rule.interval}
                      onChange={(event) => setRule({ ...rule, interval: event.currentTarget.valueAsNumber })}
                    />
                  </div>
                </div>
                <div className='sm:text-right'>
                  <FieldError id={id + '-interval-error'} invalid={intervalError}>
                    {t('grid.rowTemplate.invalidInterval', { defaultValue: 'Enter a whole number from 1 to 365.' })}
                  </FieldError>
                </div>
              </div>
              <WeekdayPicker
                rule={rule}
                enabled={enabled && rule.frequency === 'weekly'}
                onChange={(next) => {
                  setError('');
                  setRule(next);
                }}
              />
              <div className={label}>
                <label htmlFor={id + '-start'}>
                  {t('grid.rowTemplate.start', { defaultValue: 'Start date and time' })}
                </label>
                <Input
                  id={id + '-start'}
                  disabled={!enabled}
                  aria-invalid={startError}
                  aria-describedby={startError ? id + '-start-error' : undefined}
                  variant={startError ? 'destructive' : 'default'}
                  className={control}
                  type='datetime-local'
                  required
                  value={rule.start}
                  data-testid='template-repeat-start'
                  onChange={(event) => setRule({ ...rule, start: event.target.value })}
                />
                <FieldError id={id + '-start-error'} invalid={startError}>
                  {t('grid.rowTemplate.invalidStart', {
                    defaultValue: 'Enter a date and time from 1970 through 2200.',
                  })}
                </FieldError>
              </div>
              <div className={label}>
                <label htmlFor={id + '-zone'}>{t('grid.rowTemplate.zone', { defaultValue: 'Time zone' })}</label>
                <Input
                  id={id + '-zone'}
                  disabled={!enabled}
                  aria-invalid={zoneError}
                  aria-describedby={zoneError ? id + '-zone-error' : undefined}
                  variant={zoneError ? 'destructive' : 'default'}
                  className={control}
                  list={id + '-zones'}
                  required
                  value={rule.timezone}
                  data-testid='template-repeat-zone'
                  onChange={(event) => setRule({ ...rule, timezone: event.target.value })}
                />
                <FieldError id={id + '-zone-error'} invalid={zoneError}>
                  {t('grid.rowTemplate.invalidZone', { defaultValue: 'Select a time zone such as Europe/Paris.' })}
                </FieldError>
                <datalist id={id + '-zones'}>
                  <option value='UTC' />
                  {timeZones.map((zone) => (
                    <option key={zone} value={zone} />
                  ))}
                </datalist>
              </div>
              <div className='grid text-xs'>
                <p className={`col-start-1 row-start-1 text-text-secondary ${error ? 'invisible' : ''}`}>{hint}</p>
                {error && (
                  <p role='alert' className='col-start-1 row-start-1 text-text-error'>
                    {error}
                  </p>
                )}
              </div>
            </fieldset>
          )}
          {!!failure && (
            <div role='alert' className='text-sm text-text-error'>
              {failed(failure)}
            </div>
          )}
        </div>
        <div className='mt-4 flex shrink-0 flex-wrap justify-end gap-2'>
          <Button className={action} type='button' variant='outline' disabled={saving} onClick={onClose}>
            {t('button.cancel')}
          </Button>
          {!failure ? (
            <Button className={action} type='submit' disabled={!session || saving || invalid} loading={saving}>
              {t('button.save', { defaultValue: 'Save' })}
            </Button>
          ) : (
            !(failure instanceof LinkedTemplateError) &&
            !isUnsupportedRouteError(failure) && (
              <Button className={action} type='button' onClick={() => setRetry((value) => value + 1)}>
                {t('button.retry')}
              </Button>
            )
          )}
        </div>
      </form>
    </Dialog>
  );
}
