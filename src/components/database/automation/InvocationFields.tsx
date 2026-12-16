import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  DatabaseRule,
  isRuleConflict,
  isCustomSchedule,
  ruleApi,
  RuleSchedule,
} from '@/application/services/js-services/http/automation-api';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toIntlLocale } from '@/i18n/intl-locale';

import { runManual } from './manualRun';
import { scheduleRequiresSourceRow, validRowId } from './model';
import { InvocationRow } from './RowPicker';
import { Select } from './Select';
import { TimezoneInput, validTimezone } from './TimezoneInput';

export function InvocationFields({
  workspace,
  database,
  rule,
  back,
  viewerUid,
  onSaving,
  customRecurrence,
  fixedRow,
  rowScope,
}: {
  workspace: string;
  database: string;
  rule: DatabaseRule;
  back: () => void;
  viewerUid?: string;
  onSaving?: (saving: boolean) => void;
  customRecurrence: boolean;
  fixedRow?: string;
  rowScope?: string;
}) {
  const { t, i18n } = useTranslation();
  const localViewer = useId();
  const viewer = useCurrentUserOptional()?.uuid || viewerUid || localViewer;
  const intervalErrorId = useId();
  const endErrorId = useId();
  const scheduled = rule.trigger.type === 'scheduled';
  const [currentRule, setCurrentRule] = useState(rule);
  const rowRequired = useMemo(() => !scheduled || scheduleRequiresSourceRow(currentRule), [currentRule, scheduled]);
  const [revision, setRevision] = useState(rule.revision);
  const [schedule, setSchedule] = useState<RuleSchedule>(() => ({
    ...(fixedRow && { row_id: fixedRow }),
    frequency: 'daily',
    starts_on: '',
    local_time: '09:00:00',
    timezone: rule.timezone,
  }));
  const [loadedCustom, setLoadedCustom] = useState(false);
  const [loading, setLoading] = useState(scheduled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'loadError' | 'saveError' | 'conflict'>();
  const [refresh, setRefresh] = useState(0);
  const sending = useRef(false);
  const [done, setDone] = useState(false);
  const [next, setNext] = useState<string | null>();
  const [edited, setEdited] = useState(false);

  useEffect(() => {
    const ac = new AbortController();

    async function load() {
      if (!scheduled && refresh === 0) return;
      setLoading(true);
      setError(undefined);
      try {
        const current = await ruleApi.get(workspace, database, rule.id, ac.signal, rowScope);

        if (ac.signal.aborted) return;
        if (current.trigger.type !== rule.trigger.type) {
          setError('loadError');
          return;
        }

        setCurrentRule(current);
        setRevision(current.revision);
        if (scheduled) {
          try {
            const state = await ruleApi.getSchedule(workspace, database, rule.id, ac.signal, rowScope);

            if (ac.signal.aborted) return;
            if (state.revision !== current.revision) {
              // A concurrent edit can change the required row. Reload the rule and calendar together.
              setError('conflict');
              return;
            }

            const { row_id, frequency, starts_on, ends_on, local_time, timezone, interval, weekdays } = state;

            if ((rowScope && row_id !== rowScope) || (!customRecurrence && isCustomSchedule(state))) {
              throw new Error('Calendar requires a newer server capability');
            }

            setLoadedCustom(isCustomSchedule(state));
            setEdited(false);
            setSchedule({
              row_id,
              frequency,
              starts_on,
              ends_on,
              local_time,
              timezone,
              ...(customRecurrence && { interval: interval ?? 1, weekdays: weekdays ?? [] }),
            });
            setNext(state.next_due_at);
            setRevision(state.revision);
          } catch (e) {
            if (!e || typeof e !== 'object' || !('code' in e) || e.code !== -2) throw e;
            setLoadedCustom(false);
            setNext(undefined);
            setEdited(false);
            setSchedule({
              row_id: fixedRow,
              frequency: 'daily',
              starts_on: '',
              local_time: '09:00:00',
              timezone: current.timezone,
            });
          }
        }
      } catch {
        if (!ac.signal.aborted) setError('loadError');
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => ac.abort();
  }, [workspace, database, rule.id, scheduled, refresh, customRecurrence, rowScope, rule.trigger.type, fixedRow]);
  const set = (updates: Partial<RuleSchedule>) => {
    if (busy || done) return;
    if (error === 'saveError') setError(undefined);
    setEdited(true);
    setSchedule((s) => ({ ...s, ...updates }));
  };

  async function submit() {
    if (sending.current || done || loading || !valid || error === 'conflict' || error === 'loadError') return;
    sending.current = true;
    onSaving?.(true);
    setBusy(true);
    setError(undefined);
    try {
      const scope: [] | [string] = rowScope ? [rowScope] : [];

      if (scheduled) {
        const saved = await ruleApi.putSchedule(
          workspace,
          database,
          rule.id,
          revision,
          {
            ...schedule,
            ...(customRecurrence && loadedCustom && !isCustomSchedule(schedule) && { replace_custom_recurrence: true }),
            row_id: rowScope || schedule.row_id || undefined,
            local_time: schedule.local_time.length === 5 ? schedule.local_time + ':00' : schedule.local_time,
          },
          ...scope
        );

        if (!saved.next_due_at || !Number.isFinite(Date.parse(saved.next_due_at))) {
          back();
          return;
        }

        // The server may have canonicalized the submitted zone. Show only its
        // acknowledged instant and zone, without offering a second Save.
        const timezone = saved.timezone || schedule.timezone;

        setSchedule({ ...schedule, timezone: validTimezone(timezone) ? timezone : 'UTC' });
        setEdited(false);
        setNext(saved.next_due_at);
      } else {
        if (!schedule.row_id) return;
        await runManual({ viewer, workspace, database, rule: rule.id, revision, row: schedule.row_id, rowScope });
      }

      setDone(true);
    } catch (e) {
      setError(isRuleConflict(e) ? 'conflict' : 'saveError');
    } finally {
      sending.current = false;
      onSaving?.(false);
      setBusy(false);
    }
  }

  const interval = schedule.interval ?? 1;
  const invalidInterval = customRecurrence && (!Number.isInteger(interval) || interval < 1 || interval > 999);
  const invalidEnd = !!schedule.ends_on && schedule.ends_on < schedule.starts_on;
  const validZone = useMemo(() => validTimezone(schedule.timezone), [schedule.timezone]);
  const valid =
    ((!rowRequired && !schedule.row_id) || validRowId(schedule.row_id)) &&
    (!scheduled || (!!schedule.starts_on && !!schedule.local_time && validZone && !invalidInterval && !invalidEnd));
  // next_due_at is authoritative for the saved calendar only. A local edit
  // invalidates that preview, even when changing between DST aliases.
  const nextRun =
    !edited && validZone && next && Number.isFinite(Date.parse(next))
      ? new Date(next).toLocaleString(toIntlLocale(i18n.language), { timeZone: schedule.timezone })
      : undefined;

  const nextLabel =
    nextRun &&
    t('databaseAutomation.nextRun', {
      date: nextRun + ' · ' + schedule.timezone,
      interpolation: { escapeValue: false },
    });

  const backButton = (
    <Button type='button' disabled={busy} variant='outline' onClick={back}>
      {t('databaseAutomation.back')}
    </Button>
  );

  if (done) {
    return (
      <div className='flex flex-col gap-3 text-sm'>
        <h3 className='break-words font-medium'>{currentRule.name}</h3>
        <p role='status' className='break-words'>
          {scheduled ? nextLabel : t('databaseAutomation.queued')}
        </p>
        <div className='flex justify-end'>{backButton}</div>
      </div>
    );
  }

  return (
    <form
      className='flex flex-col gap-3 text-sm'
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3 className='break-words font-medium'>{currentRule.name}</h3>
      <fieldset disabled={loading || busy} className='flex min-w-0 flex-col gap-3'>
        <InvocationRow
          workspace={workspace}
          database={database}
          required={rowRequired}
          fixed={!!fixedRow}
          value={schedule.row_id || ''}
          change={(row_id) => set({ row_id })}
        />
        {scheduled && (
          <div className='grid min-w-0 grid-cols-1 gap-3 rounded-400 border border-border-primary p-3 sm:grid-cols-2'>
            <Select
              label={t('databaseAutomation.frequency')}
              value={schedule.frequency}
              options={(customRecurrence
                ? ['daily', 'weekly', 'monthly', 'yearly']
                : ['daily', 'weekly', 'monthly']
              ).map((id) => ({
                id,
                name: t(`databaseAutomation.kinds.${id}`, { defaultValue: id }),
              }))}
              change={([f]) => {
                if (f)
                  set({ frequency: f as RuleSchedule['frequency'], ...(f !== 'weekly' && { weekdays: undefined }) });
              }}
            />
            {customRecurrence && (
              <div>
                <label className='flex flex-col gap-1'>
                  {t('databaseAutomation.interval')}
                  <Input
                    type='number'
                    aria-invalid={invalidInterval}
                    aria-describedby={invalidInterval ? intervalErrorId : undefined}
                    variant={invalidInterval ? 'destructive' : 'default'}
                    min={1}
                    max={999}
                    step={1}
                    required
                    value={schedule.interval === 0 ? '' : schedule.interval ?? 1}
                    onChange={(e) => set({ interval: Number(e.target.value) })}
                  />
                </label>
                {invalidInterval && (
                  <p id={intervalErrorId} className='text-xs text-text-error'>
                    {t('databaseAutomation.invalidInterval')}
                  </p>
                )}
              </div>
            )}
            {customRecurrence && schedule.frequency === 'weekly' && (
              <div className='sm:col-span-2'>
                <Select
                  multiple
                  label={t('databaseAutomation.weekdays')}
                  value={(schedule.weekdays ?? []).map(String)}
                  options={Array.from({ length: 7 }, (_, i) => ({
                    id: String(i + 1),
                    name: new Intl.DateTimeFormat(toIntlLocale(i18n.language), {
                      weekday: 'long',
                      timeZone: 'UTC',
                    }).format(Date.UTC(2024, 0, i + 1)),
                  }))}
                  change={(ids) => set({ weekdays: ids.map(Number) })}
                />
              </div>
            )}
            <label className='flex min-w-0 flex-col gap-1'>
              {t('databaseAutomation.startsOn')}
              <Input
                type='date'
                required
                value={schedule.starts_on}
                onChange={(e) => set({ starts_on: e.target.value })}
              />
            </label>
            <div className='min-w-0'>
              <label className='flex flex-col gap-1'>
                {t('databaseAutomation.endsOn')}
                <Input
                  type='date'
                  min={schedule.starts_on}
                  aria-invalid={invalidEnd}
                  aria-describedby={invalidEnd ? endErrorId : undefined}
                  variant={invalidEnd ? 'destructive' : 'default'}
                  value={schedule.ends_on || ''}
                  onChange={(e) => set({ ends_on: e.target.value || undefined })}
                />
              </label>
              {invalidEnd && (
                <p id={endErrorId} className='text-xs text-text-error'>
                  {t('databaseAutomation.invalidEndDate')}
                </p>
              )}
            </div>
            <label className='flex min-w-0 flex-col gap-1'>
              {t('databaseAutomation.localTime')}
              <Input
                type='time'
                step={1}
                required
                value={schedule.local_time}
                onChange={(e) => set({ local_time: e.target.value })}
              />
            </label>
            <TimezoneInput value={schedule.timezone} change={(timezone) => set({ timezone })} />
            {(edited || nextRun) && (
              <p className='break-words rounded-300 bg-surface-container-layer-00 px-3 py-2 text-text-secondary sm:col-span-2'>
                {edited ? t('databaseAutomation.calendarChanged') : nextLabel}
              </p>
            )}
          </div>
        )}
      </fieldset>
      {error && (
        <div role='alert'>
          {t(`databaseAutomation.${error}`)}
          {error !== 'saveError' && (
            <Button type='button' variant='ghost' onClick={() => setRefresh((n) => n + 1)}>
              {t(error === 'conflict' ? 'databaseAutomation.reload' : 'databaseAutomation.retry')}
            </Button>
          )}
        </div>
      )}
      <div className='flex flex-wrap items-center justify-end gap-2'>
        {backButton}
        <Button type='submit' disabled={busy || loading || !valid || error === 'conflict' || error === 'loadError'}>
          {t(scheduled ? 'databaseAutomation.save' : 'databaseAutomation.run')}
        </Button>
      </div>
    </form>
  );
}
