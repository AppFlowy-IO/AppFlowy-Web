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
  startWeekday,
  TemplateChangedError,
  TemplateDepthError,
  TemplateScope,
  validRule,
} from '@/application/database-yjs/template/schedule';
import { ReactComponent as XIcon } from '@/assets/icons/close.svg';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useAppLocale } from '@/i18n/useAppLocale';
import { isUnsupportedRouteError } from '@/utils/errors';

import { focus, templateDialogAction, TemplateLabel, TemplateSelect } from './TemplateChoices';
import { TemplateParentContext } from './TemplateParentContext';

type Session = Awaited<ReturnType<typeof openTemplateSchedule>>;
const timeZones =
  (Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf?.('timeZone') ?? [];
const control = 'mt-2 h-10 w-full px-3 text-base font-normal sm:mt-1 sm:h-8 sm:px-2 sm:text-sm';
const label = 'flex min-w-0 flex-col text-xs font-normal text-text-secondary';
const intervalUnits = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' } as const;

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

    const week = Array.from({ length: 7 }, (_, index) => {
      const day = index + 1;
      // January 1, 2024 was a Monday.
      const date = Date.UTC(2024, 0, day);

      return {
        day,
        full: long.format(date),
        short: short.format(date).replace(/\.$/u, ''),
        narrow: narrow.format(date),
      };
    });

    // Short French and Portuguese names differ only after the first letter.
    // Use narrow names only when they distinguish all seven days.
    const useNarrow = week.some(({ short }) => short.length > 3) && new Set(week.map(({ narrow }) => narrow)).size === 7;

    return week.map(({ day, full, short, narrow }) => ({
      day,
      full,
      compact: useNarrow ? narrow : Array.from(short).slice(0, 3).join(''),
    }));
  }, [locale]);
  const selected = enabled ? selectedWeekdays(rule) : [];

  return (
    <fieldset className='min-w-0'>
      <legend className='sr-only'>{t('grid.rowTemplate.repeatOn', { defaultValue: 'Repeat on' })}</legend>
      <div className='grid grid-cols-7 gap-1'>
        {days.map(({ day, full, compact }) => {
          const pressed = selected.includes(day);
          const last = pressed && selected.length === 1;

          return (
            <Tooltip key={day} delayDuration={500}>
              <TooltipTrigger asChild>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  aria-label={full}
                  aria-pressed={pressed}
                  data-testid={'template-repeat-weekday-' + day}
                  disabled={!enabled || last}
                  className={`${focus} h-10 min-w-0 px-0 text-xs font-medium sm:h-8 sm:text-sm ${
                    pressed
                      ? 'border-border-theme-thick bg-fill-theme-select hover:bg-fill-theme-select disabled:bg-fill-theme-select disabled:text-text-primary'
                      : ''
                  }`}
                  onClick={() => {
                    const weekdays = pressed ? selected.filter((value) => value !== day) : [...selected, day];

                    onChange(canonicalRule({ ...rule, weekdays }));
                  }}
                >
                  {compact}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{full}</TooltipContent>
            </Tooltip>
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
  const locale = useAppLocale();
  const [session, setSession] = useState<Session>();
  const [rule, setRule] = useState(defaultRule);
  const [mode, setMode] = useState<'off' | 'preset' | 'custom'>('off');
  const enabled = mode !== 'off';
  const custom = mode === 'custom';
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const current = useRef<AbortController>();
  const form = useRef<HTMLFormElement>(null);
  const nestingHint = t('grid.rowTemplate.nesting', {
    defaultValue: 'Use up to three template levels. A daily template can’t contain another template.',
  });
  const failed = (reason: unknown) => {
    if (reason instanceof TemplateDepthError) return nestingHint;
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

  const frequencyOptions = frequencies.map((item) => ({
    value: item,
    label: t('grid.rowTemplate.' + item, { defaultValue: item[0].toUpperCase() + item.slice(1) }),
  }));

  const hint = parent
    ? nestingHint
    : t('grid.rowTemplate.repeatCloud', {
        defaultValue: 'Repeats run on the server even when the app is closed.',
      });
  // A weekly rule can begin on a day the user has explicitly skipped.
  const skipsStartDay =
    enabled &&
    !startError &&
    rule.frequency === 'weekly' &&
    rule.weekdays &&
    !rule.weekdays.includes(startWeekday(rule.start));
  const intervalFormat = useMemo(
    () =>
      new Intl.NumberFormat(locale, {
        style: 'unit',
        unit: intervalUnits[rule.frequency],
        unitDisplay: 'long',
      }),
    [locale, rule.frequency]
  );
  const intervalHint = enabled && !intervalError ? intervalFormat.format(rule.interval) : '';

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        size='sm'
        showCloseButton={false}
        className='flex max-h-[calc(100dvh-1rem)] flex-col transition-none'
        onOpenAutoFocus={(event) => {
          // The first enabled button is Close while the schedule is loading.
          event.preventDefault();
          form.current?.focus({ preventScroll: true });
        }}
      >
        <form
          ref={form}
          tabIndex={-1}
          className='flex min-h-0 min-w-0 flex-col text-base text-text-primary outline-none sm:text-sm [[data-dark-mode=true]_&]:[color-scheme:dark]'
          data-testid='template-repeat-dialog'
          onChange={() => setError('')}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className='mb-3 flex shrink-0 items-center gap-2'>
            <DialogTitle className='flex-1'>
              {t('grid.rowTemplate.scheduleEdit', { defaultValue: 'Edit repeat schedule' })}
            </DialogTitle>
            <Tooltip delayDuration={500}>
              <TooltipTrigger asChild>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon-sm'
                  className={focus}
                  aria-label={t('button.close', { defaultValue: 'Close' })}
                  disabled={saving}
                  onClick={onClose}
                >
                  <XIcon aria-hidden className='h-4 w-4' />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('button.close', { defaultValue: 'Close' })}</TooltipContent>
            </Tooltip>
          </div>
          <DialogDescription className='mb-3 min-w-0 shrink-0 text-text-secondary'>
            <TemplateLabel>{name}</TemplateLabel>
          </DialogDescription>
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
                className={`flex min-w-0 flex-col gap-2 ${session ? '' : 'invisible'}`}
              >
                <TemplateSelect
                  label={t('grid.rowTemplate.repeating', { defaultValue: 'Repeat' })}
                  testId='template-repeat-frequency'
                  value={mode === 'preset' ? rule.frequency : enabled ? 'custom' : ''}
                  choices={[
                    ...frequencyOptions,
                    { value: 'custom', label: t('datePicker.reminderOptions.custom', { defaultValue: 'Custom' }) },
                    { value: '', label: t('grid.rowTemplate.noRepeat', { defaultValue: 'Does not repeat' }) },
                  ]}
                  disabled={!session || saving}
                  onChange={(choice) => {
                    setError('');
                    const frequency = frequencies.find((item) => item === choice);

                    if (frequency) {
                      setMode('preset');
                      changeFrequency(frequency, 1);
                    } else {
                      setMode(choice === 'custom' ? 'custom' : 'off');
                    }
                  }}
                />
                <div className='grid min-w-0 gap-3 sm:grid-cols-2'>
                  <TemplateSelect
                    label={t('grid.rowTemplate.frequency', { defaultValue: 'Frequency' })}
                    testId='template-repeat-custom-unit'
                    choices={frequencyOptions}
                    disabled={!custom || saving}
                    value={rule.frequency}
                    onChange={(value) => {
                      setError('');
                      const frequency = frequencies.find((item) => item === value);

                      if (frequency) changeFrequency(frequency);
                    }}
                  />
                  <div className={label}>
                    <Label className='font-normal text-text-secondary' htmlFor={id + '-interval'}>
                      {t('grid.rowTemplate.interval', { defaultValue: 'Interval' })}
                    </Label>
                    <Input
                      id={id + '-interval'}
                      disabled={!custom}
                      aria-invalid={intervalError}
                      aria-describedby={
                        intervalError ? id + '-interval-error' : intervalHint ? id + '-interval-hint' : undefined
                      }
                      variant={intervalError ? 'destructive' : 'default'}
                      className={control}
                      type='number'
                      min={1}
                      max={365}
                      required
                      value={Number.isNaN(rule.interval) ? '' : rule.interval}
                      onChange={(event) => setRule({ ...rule, interval: event.currentTarget.valueAsNumber })}
                    />
                    <div className='grid min-w-0 [&>*]:col-start-1 [&>*]:row-start-1'>
                      {intervalHint && (
                        <span className='mt-1 break-words' id={id + '-interval-hint'}>
                          {intervalHint}
                        </span>
                      )}
                      <FieldError id={id + '-interval-error'} invalid={intervalError}>
                        {t('grid.rowTemplate.invalidInterval', { defaultValue: 'Enter a whole number from 1 to 365.' })}
                      </FieldError>
                    </div>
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
                  <Label className='font-normal text-text-secondary' htmlFor={id + '-start'}>
                    {skipsStartDay
                      ? t('grid.dateFilter.startDate', { defaultValue: 'Start date' })
                      : t('grid.rowTemplate.start', { defaultValue: 'First occurrence' })}
                  </Label>
                  <Input
                    id={id + '-start'}
                    disabled={!enabled}
                    aria-invalid={startError}
                    aria-describedby={startError ? id + '-start-error' : undefined}
                    variant={startError ? 'destructive' : 'default'}
                    className={control + ' max-[360px]:px-2 max-[360px]:text-sm'}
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
                  <Label className='font-normal text-text-secondary' htmlFor={id + '-zone'}>
                    {t('grid.rowTemplate.zone', { defaultValue: 'Time zone' })}
                  </Label>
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
                <div className='grid min-h-10 text-balance text-sm font-normal'>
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
          <div className='mt-3 flex shrink-0 flex-wrap justify-end gap-3'>
            <Button className={templateDialogAction} type='button' variant='outline' disabled={saving} onClick={onClose}>
              {t('button.cancel')}
            </Button>
            {!failure ? (
              <Button
                className={templateDialogAction}
                type='submit'
                disabled={!session || saving || invalid}
                loading={saving}
              >
                {t('button.save', { defaultValue: 'Save' })}
              </Button>
            ) : (
              !(failure instanceof LinkedTemplateError) &&
              !isUnsupportedRouteError(failure) && (
                <Button className={templateDialogAction} type='button' onClick={() => setRetry((value) => value + 1)}>
                  {t('button.retry')}
                </Button>
              )
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
