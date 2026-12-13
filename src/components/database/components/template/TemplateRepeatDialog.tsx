import { Dialog } from '@mui/material';
import { Repeat2, X } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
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
import { Button } from '@/components/ui/button';
import { isUnsupportedRouteError } from '@/utils/errors';

import { TemplateParentContext } from './TemplateParentContext';

type Session = Awaited<ReturnType<typeof openTemplateSchedule>>;
const timeZones =
  (Intl as typeof Intl & { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf?.('timeZone') ?? [];
const control =
  'mt-1.5 h-9 w-full rounded-lg border border-border-primary bg-surface-primary px-2 text-sm text-text-primary';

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
  const parent = useContext(TemplateParentContext);
  const [session, setSession] = useState<Session>();
  const [rule, setRule] = useState(defaultRule);
  const [enabled, setEnabled] = useState(false);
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
        defaultValue: 'This server does not support repeating templates yet.',
      });
    return t('grid.rowTemplate.scheduleFailed', {
      defaultValue: 'Check your connection and let the template sync before trying again.',
    });
  };

  const [failure, setFailure] = useState<unknown>();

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
        setEnabled(Boolean(loaded.rule));
        setSession(loaded);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setFailure(reason);
      });
    return () => controller.abort();
  }, [scope, templateId, parent, retry]);

  const save = async () => {
    const controller = current.current;

    if (!session || !controller || controller.signal.aborted || saving) return;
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

  return (
    <Dialog open onClose={() => !saving && onClose()} aria-labelledby='repeat-title' maxWidth={false}>
      <form
        className='w-[390px] max-w-full bg-surface-primary p-5 text-sm text-text-primary'
        data-testid='template-repeat-dialog'
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className='mb-1 flex items-center gap-2'>
          <Repeat2 className='h-4 w-4 text-icon-secondary' />
          <h2 id='repeat-title' className='flex-1 text-base font-semibold'>
            {t('grid.rowTemplate.repeating', { defaultValue: 'Repeat' })}
          </h2>
          <button
            type='button'
            aria-label={t('button.close', { defaultValue: 'Close' })}
            disabled={saving}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
        <div className='mb-4 truncate text-text-secondary'>{name}</div>
        {!session && !failure && <div role='status'>{t('button.loading', { defaultValue: 'Loading…' })}</div>}
        {session && (
          <fieldset disabled={saving} className='flex flex-col gap-3'>
            <div className='flex items-end gap-3'>
              <label className='flex-1'>
                {t('grid.rowTemplate.frequency', { defaultValue: 'Frequency' })}
                <select
                  className={control}
                  value={enabled ? rule.frequency : ''}
                  data-testid='template-repeat-frequency'
                  onChange={(event) => {
                    const frequency = frequencies.find((item) => item === event.target.value);

                    setEnabled(!!frequency);
                    if (frequency) setRule({ ...rule, frequency });
                  }}
                >
                  <option value=''>{t('grid.rowTemplate.noRepeat', { defaultValue: 'Does not repeat' })}</option>
                  {frequencies.map((item) => (
                    <option key={item} value={item}>
                      {t('grid.rowTemplate.' + item, { defaultValue: item[0].toUpperCase() + item.slice(1) })}
                    </option>
                  ))}
                </select>
              </label>
              {enabled && (
                <label className='w-24'>
                  {t('grid.rowTemplate.interval', { defaultValue: 'Interval' })}
                  <input
                    className={control}
                    type='number'
                    min={1}
                    max={365}
                    required
                    value={rule.interval || ''}
                    onChange={(event) => setRule({ ...rule, interval: Number(event.target.value) })}
                  />
                </label>
              )}
            </div>
            {enabled && (
              <>
                <label>
                  {t('grid.rowTemplate.start', { defaultValue: 'First occurrence' })}
                  <input
                    className={control}
                    type='datetime-local'
                    required
                    value={rule.start}
                    data-testid='template-repeat-start'
                    onChange={(event) => setRule({ ...rule, start: event.target.value })}
                  />
                </label>
                <label>
                  {t('grid.rowTemplate.zone', { defaultValue: 'Time zone' })}
                  <input
                    className={control}
                    list='template-zones'
                    required
                    value={rule.timezone}
                    data-testid='template-repeat-zone'
                    onChange={(event) => setRule({ ...rule, timezone: event.target.value })}
                  />
                  <datalist id='template-zones'>
                    <option value='UTC' />
                    {timeZones.map((zone) => (
                      <option key={zone} value={zone} />
                    ))}
                  </datalist>
                </label>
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
        <div className='mt-5 flex justify-end gap-2'>
          <Button type='button' variant='outline' disabled={saving} onClick={onClose}>
            {t('button.cancel')}
          </Button>
          {session ? (
            <Button type='submit' disabled={saving || (enabled && !validRule(rule))} loading={saving}>
              {t('button.save', { defaultValue: 'Save' })}
            </Button>
          ) : (
            !!failure &&
            !(failure instanceof LinkedTemplateError) && (
              <Button type='button' onClick={() => setRetry((value) => value + 1)}>
                {t('button.retry')}
              </Button>
            )
          )}
        </div>
      </form>
    </Dialog>
  );
}
