import { Dialog } from '@mui/material';
import { Repeat2 } from 'lucide-react';
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  defaultRule,
  frequencies,
  LinkedTemplateError,
  openTemplateSchedule,
  TemplateChangedError,
  TemplateDepthError,
  TemplateScope,
  validRule,
} from '@/application/database-yjs/template/schedule';
import { ReactComponent as XIcon } from '@/assets/icons/close.svg';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isUnsupportedRouteError } from '@/utils/errors';

import { TemplateParentContext } from './TemplateParentContext';

type Session = Awaited<ReturnType<typeof openTemplateSchedule>>;
const timeZones =
  (Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf?.('timeZone') ?? [];
const focus = 'focus-visible:ring-2 focus-visible:ring-border-theme-thick';
const control = 'mt-1 w-full rounded-200 max-sm:h-10 max-sm:rounded-300 max-sm:text-base';
const selectControl = `${control} h-8 min-w-0 border border-border-primary bg-surface-layer-03 px-2 text-sm font-normal text-text-primary hover:border-border-primary-hover focus-visible:border-border-theme-thick focus-visible:outline-none disabled:bg-fill-content-hover disabled:text-text-tertiary`;
const label = 'flex min-w-0 flex-col text-xs font-medium text-text-secondary';
const fieldError = 'mt-1 text-xs font-normal text-text-error';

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
      await session.save(enabled ? rule : null);
      if (controller.signal.aborted) return;
      parent?.changed();
      onClose();
    } catch (reason) {
      if (!controller.signal.aborted) setError(failed(reason));
    } finally {
      if (!controller.signal.aborted) setSaving(false);
    }
  };

  const frequencyOptions = frequencies.map((item) => (
    <option key={item} value={item}>
      {t('grid.rowTemplate.' + item, { defaultValue: item[0].toUpperCase() + item.slice(1) })}
    </option>
  ));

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
        className='min-w-0 px-5 py-4 text-base text-text-primary sm:text-sm [[data-dark-mode=true]_&]:[color-scheme:dark]'
        data-testid='template-repeat-dialog'
        onChange={() => setError('')}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className='mb-1 flex items-center gap-2'>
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
        <div className='mb-4 truncate text-text-secondary' title={name}>
          {name}
        </div>
        {!session && !failure && <div role='status'>{t('button.loading', { defaultValue: 'Loading…' })}</div>}
        {session && (
          <fieldset disabled={saving} className='flex min-w-0 flex-col gap-3'>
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
                    setRule({ ...rule, frequency, interval: 1 });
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
            {mode === 'custom' && (
              <div className='flex min-w-0 flex-col gap-3 sm:flex-row'>
                <label className={`${label} flex-1`}>
                  {t('grid.rowTemplate.frequency', { defaultValue: 'Frequency' })}
                  <select
                    className={selectControl}
                    data-testid='template-repeat-custom-unit'
                    value={rule.frequency}
                    onChange={(event) => {
                      const frequency = frequencies.find((item) => item === event.target.value);

                      if (frequency) setRule({ ...rule, frequency });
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
                  {intervalError && (
                    <span className={fieldError} id={id + '-interval-error'} role='alert'>
                      {t('grid.rowTemplate.invalidInterval', { defaultValue: 'Enter a whole number from 1 to 365.' })}
                    </span>
                  )}
                </div>
              </div>
            )}
            {enabled && (
              <>
                <div className={label}>
                  <label htmlFor={id + '-start'}>
                    {t('grid.rowTemplate.start', { defaultValue: 'First occurrence' })}
                  </label>
                  <Input
                    id={id + '-start'}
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
                  {startError && (
                    <span className={fieldError} id={id + '-start-error'} role='alert'>
                      {t('grid.rowTemplate.invalidStart', {
                        defaultValue: 'Enter a date and time from 1970 through 2200.',
                      })}
                    </span>
                  )}
                </div>
                <div className={label}>
                  <label htmlFor={id + '-zone'}>{t('grid.rowTemplate.zone', { defaultValue: 'Time zone' })}</label>
                  <Input
                    id={id + '-zone'}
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
                  {zoneError && (
                    <span className={fieldError} id={id + '-zone-error'} role='alert'>
                      {t('grid.rowTemplate.invalidZone', { defaultValue: 'Select a time zone such as Europe/Paris.' })}
                    </span>
                  )}
                  <datalist id={id + '-zones'}>
                    <option value='UTC' />
                    {timeZones.map((zone) => (
                      <option key={zone} value={zone} />
                    ))}
                  </datalist>
                </div>
                <p className='text-xs text-text-secondary'>
                  {parent
                    ? t('grid.rowTemplate.nested', {
                        defaultValue:
                          'Each copy of this database starts its own schedule. A daily template cannot contain another template.',
                      })
                    : t('grid.rowTemplate.repeatCloud', {
                        defaultValue:
                          'Cloud creates rows even when the app is closed. A daily template cannot contain another template.',
                      })}
                </p>
              </>
            )}
          </fieldset>
        )}
        {!!(error || failure) && (
          <div role='alert' className='mt-3 text-sm text-text-error'>
            {error || failed(failure)}
          </div>
        )}
        <div className='mt-4 flex flex-wrap justify-end gap-2'>
          <Button className={focus} type='button' variant='outline' disabled={saving} onClick={onClose}>
            {t('button.cancel')}
          </Button>
          {session ? (
            <Button className={focus} type='submit' disabled={saving || invalid} loading={saving}>
              {t('button.save', { defaultValue: 'Save' })}
            </Button>
          ) : (
            !!failure &&
            !(failure instanceof LinkedTemplateError) &&
            !isUnsupportedRouteError(failure) && (
              <Button className={focus} type='button' onClick={() => setRetry((value) => value + 1)}>
                {t('button.retry')}
              </Button>
            )
          )}
        </div>
      </form>
    </Dialog>
  );
}
