import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';

import { readButtonOpenTarget } from '@/application/automation/button';
import { FieldType, useDatabaseFields, useDatabaseView, usePropertiesSelector } from '@/application/database-yjs';
import { parseSelectOptionTypeOptions } from '@/application/database-yjs/fields/select-option/parse';
import { getTypeOptions } from '@/application/database-yjs/fields/type_option';
import {
  DatabaseRule,
  isRuleConflict,
  ruleApi,
  RuleDefinition,
  RuleRun,
} from '@/application/services/js-services/http/automation-api';
import { YjsDatabaseKey } from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toIntlLocale } from '@/i18n/intl-locale';

import { ConditionFields } from './ConditionFields';
import { prepareCopy, saveCopy } from './duplicate';
import { InvocationFields } from './InvocationFields';
import {
  canEditRule,
  Capabilities,
  hasSourceRow,
  includesDeletion,
  isWebhookAction,
  newAction,
  newRule,
  reorderActions,
  ruleChanges,
  RuleField,
  validRule,
  validRuleName,
} from './model';
import { PendingRuleFields } from './pending-rule-fields';
import { ActionFields, TriggerFields } from './RuleFields';
import { selectAssignmentsFit } from './select-variable';
import { useWebhookSetupAllowed } from './useAutomationCapabilities';

export function RuleManager({
  workspace,
  database,
  caps,
  row,
  rowScope,
  viewerUid,
}: {
  workspace: string;
  database: string;
  caps: Capabilities;
  row?: { id: string; owner: string };
  rowScope?: string;
  viewerUid?: string;
}) {
  const { t } = useTranslation();
  const { properties } = usePropertiesSelector(false);
  const webhooksAllowed = useWebhookSetupAllowed(workspace, !row && caps.workspaceWebhookPolicy);
  const view = useDatabaseView();
  const [rules, setRules] = useState<DatabaseRule[]>();
  const [selected, setSelected] = useState<{ id: string; base?: DatabaseRule }>();
  const [history, setHistory] = useState<DatabaseRule>();
  const [invoke, setInvoke] = useState<DatabaseRule>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const active = useRef<AbortController>();
  const pendingCopies = useRef(new Map<string, Awaited<ReturnType<typeof prepareCopy>>>());
  const copying = useRef(false);
  const [copyError, setCopyError] = useState(false);

  async function duplicate(rule: DatabaseRule) {
    if (copying.current) return;
    copying.current = true;
    setLoading(true);
    setCopyError(false);
    try {
      let copy = pendingCopies.current.get(rule.id);

      if (!copy) {
        copy = await prepareCopy(
          workspace,
          database,
          rule.id,
          uuid(),
          (name) => t('databaseAutomation.copyOf', { name }),
          caps,
          rowScope
        );
        pendingCopies.current.set(rule.id, copy);
      }

      await saveCopy(workspace, database, copy, caps, rowScope);
      pendingCopies.current.delete(rule.id);
      setRefresh((n) => n + 1);
    } catch {
      setCopyError(true);
    } finally {
      copying.current = false;
      setLoading(false);
    }
  }

  useEffect(() => {
    const ac = new AbortController();

    setError(false);
    setRules(undefined);
    ruleApi
      .list(workspace, database, ac.signal, rowScope)
      .then((r) => {
        if (!ac.signal.aborted) setRules(r.items);
      })
      .catch(() => {
        if (!ac.signal.aborted) setError(true);
      });
    return () => {
      ac.abort();
      active.current?.abort();
    };
  }, [workspace, database, rowScope, refresh]);

  async function edit(rule: DatabaseRule) {
    active.current?.abort();
    const ac = new AbortController();

    active.current = ac;
    setLoading(true);
    setError(false);
    try {
      const base = await ruleApi.get(workspace, database, rule.id, ac.signal, rowScope);

      if (!ac.signal.aborted) setSelected({ id: base.id, base });
    } catch {
      if (!ac.signal.aborted) setError(true);
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }

  const visibleRules = row
    ? rules?.filter(
        (rule) => rule.trigger.type === 'manual' && rule.enabled && canonicalizeUserUid(rule.owner_uid) === row.owner
      )
    : rules;

  if (invoke)
    return (
      <InvocationFields
        workspace={workspace}
        database={database}
        rule={invoke}
        fixedRow={rowScope || row?.id}
        rowScope={rowScope}
        customRecurrence={caps.customRecurrence}
        back={() => {
          setInvoke(undefined);
          setRefresh((n) => n + 1);
        }}
      />
    );
  if (history)
    return (
      <History
        includeDatabase={!rowScope && caps.triggers.includes('scheduled')}
        rowScope={rowScope}
        workspace={workspace}
        database={database}
        rule={history}
        back={() => setHistory(undefined)}
      />
    );
  if (selected)
    return (
      <RuleForm
        key={selected.id}
        workspace={workspace}
        database={database}
        id={selected.id}
        base={selected.base}
        rowScope={rowScope}
        fields={properties}
        caps={caps}
        workspaceWebhooksAllowed={webhooksAllowed}
        copyFilters={() => view?.get(YjsDatabaseKey.filters)?.toJSON() || []}
        back={() => setSelected(undefined)}
        saved={() => {
          setSelected(undefined);
          setRules(undefined);
          setRefresh((n) => n + 1);
        }}
      />
    );
  return (
    <div className='flex flex-col gap-3'>
      {error ? (
        <p role='alert'>
          {t('databaseAutomation.loadError')}{' '}
          <Button variant='ghost' onClick={() => setRefresh((n) => n + 1)}>
            {t('databaseAutomation.retry')}
          </Button>
        </p>
      ) : !rules ? (
        <p role='status'>{t('databaseAutomation.loading')}</p>
      ) : !visibleRules?.length ? (
        <p>{t('databaseAutomation.empty')}</p>
      ) : null}
      {!row && visibleRules?.some((rule) => rule.status === 'setting_up') && (
        <Button className='self-start' variant='ghost' disabled={loading} onClick={() => setRefresh((n) => n + 1)}>
          {t('databaseAutomation.checkSetupStatus')}
        </Button>
      )}
      {copyError && <p role='alert'>{t('databaseAutomation.copyError')}</p>}
      {visibleRules?.map((rule) =>
        row ? (
          <Button key={rule.id} variant='ghost' onClick={() => setInvoke(rule)}>
            {rule.name}
          </Button>
        ) : (
          <div className='flex items-center gap-2 border-b border-border-primary py-2' key={rule.id}>
            <button
              className='min-w-0 flex-1 truncate text-left text-text-primary'
              disabled={loading}
              onClick={() => void edit(rule)}
            >
              {rule.name}
            </button>
            <span className='text-xs text-text-secondary'>
              {t(`databaseAutomation.status.${rule.status}`, { defaultValue: rule.status })}
            </span>
            {caps.triggers.includes(rule.trigger.type) &&
              ['manual', 'scheduled'].includes(rule.trigger.type) &&
              ((rowScope && rule.trigger.type === 'scheduled') ||
                (!!viewerUid && canonicalizeUserUid(rule.owner_uid) === viewerUid)) && (
                <Button
                  variant='ghost'
                  size='sm'
                  disabled={loading || (rule.trigger.type === 'manual' && !rule.enabled)}
                  onClick={() => setInvoke(rule)}
                >
                  {t(rule.trigger.type === 'manual' ? 'databaseAutomation.run' : 'databaseAutomation.schedule')}
                </Button>
              )}
            {canEditRule(rule, caps) &&
              !(rowScope && rule.trigger.type === 'button') &&
              (webhooksAllowed || !rule.actions.some((a) => isWebhookAction(a.type))) && (
                <Button variant='ghost' size='sm' disabled={loading} onClick={() => void duplicate(rule)}>
                  {t('databaseAutomation.duplicate')}
                </Button>
              )}
            <Button variant='ghost' size='sm' disabled={loading} onClick={() => setHistory(rule)}>
              {t('databaseAutomation.history')}
            </Button>
          </div>
        )
      )}
      {!row && (!rowScope || (rules && !error)) && (
        <Button disabled={loading} onClick={() => setSelected({ id: uuid() })}>
          {t('databaseAutomation.create')}
        </Button>
      )}
    </div>
  );
}

export function RuleForm({
  workspace,
  database,
  id,
  base,
  fields,
  caps,
  workspaceWebhooksAllowed,
  copyFilters,
  buttonScope,
  rowScope = buttonScope?.row,
  back,
  saved,
}: {
  workspace: string;
  database: string;
  id: string;
  base?: DatabaseRule;
  fields: RuleField[];
  caps: Capabilities;
  workspaceWebhooksAllowed?: boolean;
  copyFilters: () => unknown[];
  buttonScope?: { row: string; field: string };
  rowScope?: string;
  back: () => void;
  saved: () => void;
}) {
  const { t } = useTranslation();
  const sourceFields = useDatabaseFields();
  const standaloneWebhooksAllowed = useWebhookSetupAllowed(
    workspace,
    workspaceWebhooksAllowed === undefined && caps.workspaceWebhookPolicy
  );
  const webhooksAllowed = workspaceWebhooksAllowed ?? standaloneWebhooksAllowed;
  const actionChoices = caps.actions.filter((type) => webhooksAllowed || !isWebhookAction(type));
  const [original, setOriginal] = useState(base);
  const [draft, setDraft] = useState<RuleDefinition>(
    () => base || { ...newRule(caps), ...(buttonScope && { trigger: { type: 'button', field_id: buttonScope.field } }) }
  );
  const [stepKeys, setStepKeys] = useState(() => draft.actions.map(() => uuid()));
  const [error, setError] = useState<'saveError' | 'conflict' | 'incompatibleOptions'>();
  const [busy, setBusy] = useState(false);
  // A new destination, removed filter or conflict reload must require fresh consent.
  const [confirmedAllRows, confirmAllRows] = useState<RuleDefinition>();
  const [pendingFields, setPendingFields] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [editingConditions, setEditingConditions] = useState(false);
  const [calendarHasRow, setCalendarHasRow] = useState(false);
  const scheduledRule = !rowScope && original?.trigger.type === 'scheduled' ? original.id : undefined;

  useEffect(() => {
    setCalendarHasRow(false);
    if (!scheduledRule) return;
    const controller = new AbortController();

    async function loadRowBinding(ruleId: string) {
      try {
        const calendar = await ruleApi.getSchedule(workspace, database, ruleId, controller.signal);

        if (!controller.signal.aborted) setCalendarHasRow(!!calendar.row_id);
      } catch {
        if (!controller.signal.aborted) setCalendarHasRow(false);
      }
    }

    void loadRowBinding(scheduledRule);
    return () => controller.abort();
  }, [workspace, database, scheduledRule, original?.revision]);

  const running = useRef(false);
  const verification = useRef<AbortController>();

  useEffect(() => () => verification.current?.abort(), [workspace, database, id, rowScope]);
  const supported = !original || canEditRule(original, caps);
  const change = (changes: Partial<RuleDefinition>) => setDraft((prev) => ({ ...prev, ...changes }));
  const updateActions = (index: number, next: RuleDefinition['actions'][number]) =>
    setDraft((current) => ({ ...current, actions: current.actions.map((a, i) => (i === index ? next : a)) }));
  const moveAction = (index: number, offset: number) => {
    const actions = draft.actions.slice();

    [actions[index], actions[index + offset]] = [actions[index + offset], actions[index]];
    setStepKeys(actions.map((action) => stepKeys[draft.actions.indexOf(action)]));
    change({ actions: reorderActions(draft.actions, actions) });
  };

  const scope: [] | [string] = rowScope ? [rowScope] : [];

  async function submit(remove: boolean) {
    if (running.current || (!remove && !canSave)) return;
    running.current = true;
    const controller = new AbortController();

    verification.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      if (!remove && supported && !metadataOnly) {
        const valid = await selectAssignmentsFit(database, draft.actions, async (destination, fieldIds) => {
          if (destination === database) {
            return fieldIds.flatMap((id) => {
              const field = sourceFields?.get(id);

              return field
                ? [
                    {
                      id,
                      type: Number(field.get(YjsDatabaseKey.type)),
                      options: parseSelectOptionTypeOptions(field).options ?? [],
                    },
                  ]
                : [];
            });
          }

          const remote = await ruleApi.fields(workspace, destination, controller.signal);

          return remote.map((field) => ({
            id: field.id,
            type: field.field_type_id,
            options: field.type_option?.content?.options ?? [],
          }));
        });

        if (controller.signal.aborted) return;
        if (!valid) {
          setError('incompatibleOptions');
          return;
        }
      }

      if (remove && original) await ruleApi.remove(workspace, database, id, original.revision, ...scope);
      else if (original)
        await ruleApi.patch(workspace, database, id, original.revision, ruleChanges(original, draft), ...scope);
      else await ruleApi.create(workspace, database, id, draft, ...scope);
      if (!controller.signal.aborted) saved();
    } catch (e) {
      if (!controller.signal.aborted) setError(isRuleConflict(e) ? 'conflict' : 'saveError');
    } finally {
      running.current = false;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function reload() {
    setBusy(true);
    try {
      const latest = rowScope
        ? await ruleApi.get(workspace, database, id, undefined, rowScope)
        : await ruleApi.get(workspace, database, id);

      setOriginal(latest);
      setDraft(latest);
      setStepKeys(latest.actions.map(() => uuid()));
      setError(undefined);
      setDeleting(false);
    } catch {
      setError('saveError');
    } finally {
      setBusy(false);
    }
  }

  const changedKeys = original ? Object.keys(ruleChanges(original, draft)) : [];
  const hasChanges = !original || changedKeys.length > 0;
  const metadataOnly = !!original && changedKeys.every((key) => key === 'name' || (key === 'enabled' && !draft.enabled));
  const boundRow = !!rowScope || calendarHasRow;
  const needsWebhookSetup =
    !webhooksAllowed &&
    draft.actions.some((a) => isWebhookAction(a.type)) &&
    (!original || (!original.enabled && draft.enabled));
  // Button navigation belongs to the field. Both its default and a row override must
  // produce the requested created row at the exact step that the field references.
  const button =
    caps.buttonInteractions && draft.trigger.type === 'button' && draft.trigger.field_id
      ? getTypeOptions(sourceFields?.get(draft.trigger.field_id), FieldType.Button)?.toJSON()
      : undefined;
  const target = readButtonOpenTarget(button?.open_target);
  const missingCreateStep =
    supported &&
    !metadataOnly &&
    (rowScope || buttonScope || button?.automation_id === id) &&
    target?.type === 'created_row' &&
    draft.actions[target.action_index]?.type !== 'create_row';
  const allRowSteps = draft.actions.flatMap((a, i) =>
    a.type === 'edit_row' && a.row?.type === 'matching' && a.row.conditions.length === 0 ? [i + 1] : []
  );
  const needsConfirmation = supported && !metadataOnly && allRowSteps.length > 0;
  const canSave =
    pendingFields === 0 &&
    error !== 'conflict' &&
    (!needsConfirmation || confirmedAllRows === draft) &&
    !needsWebhookSetup &&
    !missingCreateStep &&
    hasChanges &&
    validRuleName(draft.name) &&
    (!supported || metadataOnly || validRule(draft, fields, boundRow, database));

  return (
    <form
      className='flex flex-col gap-3 text-sm'
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <fieldset disabled={busy} className='flex flex-col gap-3'>
        <label>
          {t('databaseAutomation.name')}
          <Input value={draft.name} required onChange={(e) => change({ name: e.target.value })} />
        </label>
        <label className='flex gap-2'>
          <input
            type='checkbox'
            checked={draft.enabled}
            disabled={
              (!supported && !original?.enabled) ||
              (!webhooksAllowed &&
                original?.enabled === false &&
                !draft.enabled &&
                draft.actions.some((a) => isWebhookAction(a.type)))
            }
            onChange={(e) => change({ enabled: e.target.checked })}
          />
          {t('databaseAutomation.enabled')}
        </label>
        {supported ? (
          <>
            {!buttonScope && (
              <TriggerFields
                trigger={draft.trigger}
                fields={fields}
                caps={caps}
                onChange={(trigger) =>
                  change({
                    trigger,
                    ...(trigger.type === 'scheduled' && {
                      actions: draft.actions.map((action) =>
                        action.type === 'notify' && action.notify_actor ? { ...action, notify_actor: false } : action
                      ),
                    }),
                  })
                }
              />
            )}
            <label>
              {t('databaseAutomation.timezone')}
              <Input required value={draft.timezone} onChange={(e) => change({ timezone: e.target.value })} />
            </label>
            <div className='flex flex-wrap items-center gap-2'>
              <span>{t('databaseAutomation.filterCount', { count: draft.conditions.length })}</span>
              {!buttonScope && !includesDeletion(draft.trigger) && (
                <Button type='button' variant='ghost' size='sm' onClick={() => change({ conditions: copyFilters() })}>
                  {t('databaseAutomation.useFilters')}
                </Button>
              )}
              {draft.conditions.length > 0 && (
                <Button type='button' variant='ghost' size='sm' onClick={() => change({ conditions: [] })}>
                  {t('databaseAutomation.clearFilters')}
                </Button>
              )}
            </div>
            {!includesDeletion(draft.trigger) && (
              <>
                <Button type='button' size='sm' variant='ghost' onClick={() => setEditingConditions((open) => !open)}>
                  {t(editingConditions ? 'databaseAutomation.closeConditions' : 'databaseAutomation.editConditions')}
                </Button>
                {editingConditions && (
                  <ConditionFields
                    source
                    fields={fields}
                    conditions={draft.conditions}
                    change={(conditions) => change({ conditions })}
                  />
                )}
              </>
            )}
            {draft.actions.map((action, index) => (
              <fieldset
                className='flex flex-col gap-2 rounded-400 border border-border-primary p-3'
                key={stepKeys[index]}
              >
                <legend>{t('databaseAutomation.step', { n: index + 1 })}</legend>
                <PendingRuleFields.Provider value={setPendingFields}>
                  <ActionFields
                    workspace={workspace}
                    sourceDatabase={database}
                    previous={draft.actions.slice(0, index)}
                    action={action}
                    fields={fields}
                    caps={caps}
                    webhooksAllowed={webhooksAllowed}
                    expressionRow={hasSourceRow(draft.trigger, boundRow)}
                    scheduled={draft.trigger.type === 'scheduled'}
                    deleted={includesDeletion(draft.trigger)}
                    change={(a) => updateActions(index, a)}
                  />
                </PendingRuleFields.Provider>
                <div className='flex gap-2'>
                  {index > 0 && (
                    <Button variant='ghost' size='sm' type='button' onClick={() => moveAction(index, -1)}>
                      {t('databaseAutomation.up')}
                    </Button>
                  )}
                  {index < draft.actions.length - 1 && (
                    <Button variant='ghost' size='sm' type='button' onClick={() => moveAction(index, 1)}>
                      {t('databaseAutomation.down')}
                    </Button>
                  )}
                  <Button
                    variant='ghost'
                    size='sm'
                    type='button'
                    disabled={draft.actions.length === 1}
                    onClick={() => {
                      setStepKeys(stepKeys.filter((_, i) => i !== index));
                      change({
                        actions: reorderActions(
                          draft.actions,
                          draft.actions.filter((_, i) => i !== index)
                        ),
                      });
                    }}
                  >
                    {t('databaseAutomation.remove')}
                  </Button>
                </div>
              </fieldset>
            ))}
            {draft.actions.length < 5 && actionChoices.length > 0 && (
              <Button
                variant='outline'
                type='button'
                onClick={() => {
                  setStepKeys([...stepKeys, uuid()]);
                  change({
                    actions: [...draft.actions, newAction(actionChoices[0], draft.trigger.type === 'scheduled')],
                  });
                }}
              >
                {t('databaseAutomation.addAction')}
              </Button>
            )}
          </>
        ) : (
          <p role='status'>{t('databaseAutomation.unsupported')}</p>
        )}
      </fieldset>
      {error && (
        <div role='alert' className='text-text-error'>
          {t(`databaseAutomation.${error}`)}
          {error === 'conflict' && (
            <Button type='button' disabled={busy} variant='ghost' onClick={() => void reload()}>
              {t('databaseAutomation.reload')}
            </Button>
          )}
        </div>
      )}
      {missingCreateStep && target?.type === 'created_row' && (
        <p role='alert'>{t('databaseAutomation.missingCreateStep', { step: target.action_index + 1 })}</p>
      )}
      {needsConfirmation && !deleting && (
        <label className='flex items-start gap-2'>
          <input
            type='checkbox'
            disabled={busy}
            checked={confirmedAllRows === draft}
            onChange={(e) => confirmAllRows(e.target.checked ? draft : undefined)}
          />
          {t('databaseAutomation.confirmAllRows', { steps: allRowSteps.join(', ') })}
        </label>
      )}
      {deleting ? (
        <div>
          <p>{t('databaseAutomation.confirmDelete', { name: draft.name })}</p>
          <Button
            type='button'
            disabled={busy || error === 'conflict'}
            variant='destructive'
            onClick={() => void submit(true)}
          >
            {t('databaseAutomation.delete')}
          </Button>
          <Button type='button' disabled={busy} variant='ghost' onClick={() => setDeleting(false)}>
            {t('databaseAutomation.cancel')}
          </Button>
        </div>
      ) : (
        <div className='flex justify-between gap-2'>
          {original && (
            <Button type='button' variant='destructive-outline' disabled={busy} onClick={() => setDeleting(true)}>
              {t('databaseAutomation.delete')}
            </Button>
          )}
          <Button variant='ghost' type='button' disabled={busy} onClick={back}>
            {t('databaseAutomation.cancel')}
          </Button>
          <Button type='submit' disabled={busy || !canSave}>
            {t('databaseAutomation.save')}
          </Button>
        </div>
      )}
    </form>
  );
}

function History({
  includeDatabase,
  rowScope,
  workspace,
  database,
  rule,
  back,
}: {
  includeDatabase: boolean;
  rowScope?: string;
  workspace: string;
  database: string;
  rule: DatabaseRule;
  back: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [runs, setRuns] = useState<RuleRun[]>([]);
  const [cursor, setCursor] = useState<number>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const active = useRef<AbortController>();

  async function load(before?: number) {
    active.current?.abort();
    const ac = new AbortController();

    active.current = ac;
    setBusy(true);
    setError(false);
    try {
      const page = await ruleApi.runs(workspace, database, rule.id, before, ac.signal, includeDatabase, rowScope);

      if (!ac.signal.aborted) {
        setRuns((old) => (before === undefined ? page.items : [...old, ...page.items]));
        setCursor(page.next_cursor);
      }
    } catch {
      if (!ac.signal.aborted) setError(true);
    } finally {
      if (!ac.signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    void load();
    return () => active.current?.abort();
  }, [workspace, database, rule.id, includeDatabase, rowScope]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <section className='flex flex-col gap-3'>
      <h3>
        {rule.name} · {t('databaseAutomation.history')}
      </h3>
      {runs.map((run) => (
        <div key={run.id} className='border-b border-border-primary py-2'>
          <span>
            {new Date(run.event_observed_at).toLocaleString(toIntlLocale(i18n.language))} ·{' '}
            {t(`databaseAutomation.status.${run.status}`, { defaultValue: run.status })}
          </span>
          <div className='text-sm text-text-secondary'>
            {t('databaseAutomation.runCounts', { attempts: run.attempts, count: run.notified_count })}
            {run.reason &&
              ` · ${t(`databaseAutomation.reasons.${run.reason}`, { defaultValue: run.reason.replaceAll('_', ' ') })}`}
          </div>
        </div>
      ))}
      {!busy && !error && !runs.length && <p>{t('databaseAutomation.noRuns')}</p>}
      {busy && <p role='status'>{t('databaseAutomation.loading')}</p>}
      {error && <p role='alert'>{t('databaseAutomation.loadError')}</p>}
      {(error || cursor !== undefined) && (
        <Button disabled={busy} variant='outline' onClick={() => void load(cursor)}>
          {t(error ? 'databaseAutomation.retry' : 'databaseAutomation.more')}
        </Button>
      )}
      <Button variant='ghost' onClick={back}>
        {t('databaseAutomation.back')}
      </Button>
    </section>
  );
}
