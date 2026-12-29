import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';

import { readButtonOpenTarget } from '@/application/automation/button';
import { ERROR_CODE } from '@/application/constants';
import { FieldType, useDatabaseFields, useDatabaseView, usePropertiesSelector } from '@/application/database-yjs';
import { parseRelationTypeOption } from '@/application/database-yjs/fields/relation/parse';
import { parseSelectOptionTypeOptions } from '@/application/database-yjs/fields/select-option/parse';
import { getTypeOptions } from '@/application/database-yjs/fields/type_option';
import {
  DatabaseRule,
  ruleApi,
  type RuleAction,
  RuleDefinition,
} from '@/application/services/js-services/http/automation-api';
import { YjsDatabaseKey } from '@/application/types';
import { canonicalizeUserUid } from '@/application/user-uid';
import { ReactComponent as MoreIcon } from '@/assets/icons/more.svg';
import { RAW_INTERPOLATION } from '@/components/mcp/rawInterpolation';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { SearchInput } from '@/components/ui/search-input';
import { Switch } from '@/components/ui/switch';
import { isAPIErrorCode } from '@/utils/errors';

import { useUnsavedDraft } from './AutomationDialogContent';
import { AutomationTooltip } from './AutomationTooltip';
import { ConditionFields } from './ConditionFields';
import { WebhookPolicyNotice } from './DestinationSettings';
import { type Copy, prepareCopy, saveCopy } from './duplicate';
import { InvocationFields } from './InvocationFields';
import {
  canEditRule,
  Capabilities,
  changesOwner,
  copyViewFilters,
  hasSourceRow,
  includesDeletion,
  isWebhookAction,
  newAction,
  newRule,
  readsSourceRow,
  reorderActions,
  ruleChanges,
  RuleField,
  firstRuleIssue,
  takesOne,
  validRuleName,
} from './model';
import { BulkTargets, PendingRuleFields } from './pending-rule-fields';
import { isRuleGone, RuleFailure, ruleFailure } from './rule-failure';
import { moveDays, RuleZone, storedDays } from './rule-zone';
import { ActionFields, TriggerFields } from './RuleFields';
import { RuleSection, useRuleSummary } from './RuleSummary';
import { reasonText } from './run-reason';
import { RunHistory } from './RunHistory';
import { selectAssignmentsFit } from './select-variable';
import { TimezoneInput, validTimezone } from './TimezoneInput';
import { useWebhookPolicy, type WebhookPolicy } from './useAutomationCapabilities';

export function RuleManager({
  workspace,
  database,
  caps,
  row,
  rowScope,
  viewerUid,
  onSaving,
}: {
  workspace: string;
  database: string;
  caps: Capabilities;
  row?: { id: string; owner: string };
  rowScope?: string;
  viewerUid?: string;
  onSaving?: (busy: boolean) => void;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const { properties } = usePropertiesSelector(false);
  const webhookPolicy = useWebhookPolicy(workspace, !row && caps.workspaceWebhookPolicy);
  const webhooksAllowed = webhookPolicy.state === 'allowed';
  const view = useDatabaseView();
  const sourceFields = useDatabaseFields();
  const [query, setQuery] = useState('');
  const summary = useRuleSummary(properties);
  const [rules, setRules] = useState<DatabaseRule[]>();
  const [selected, setSelected] = useState<{ id: string; base?: DatabaseRule; activate?: boolean }>();
  const [removing, setRemoving] = useState<DatabaseRule>();
  const [changeError, setChangeError] = useState<RuleFailure<'changeError'>>();
  const [history, setHistory] = useState<DatabaseRule>();
  const [invoke, setInvoke] = useState<DatabaseRule>();
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  // While the list is read again, the old one stays on the screen. Its revisions are out of date.
  const [shown, setShown] = useState(refresh);
  const locked = loading || shown !== refresh;
  const focused = useRef<Element | null>(null);
  const active = useRef<AbortController>();
  const pendingCopies = useRef(new Map<string, Copy>());
  const [unscheduled, setUnscheduled] = useState<{ rule: DatabaseRule; copy: Copy }>();
  const copying = useRef(false);
  const [copyError, setCopyError] = useState<RuleFailure<'copyError'>>();

  /** An old message must not look like the result of the next action. */
  function clearFailures() {
    setChangeError(undefined);
    setCopyError(undefined);
  }

  /** A failed change may have arrived nevertheless, so its message goes only together with the old list. */
  function showList() {
    setRemoving(undefined);
    setHistory(undefined);
    setSelected(undefined);
    if (!changeError && !copyError) return;
    clearFailures();
    setRefresh((n) => n + 1);
  }

  async function duplicate(rule: DatabaseRule) {
    if (copying.current) return;
    copying.current = true;
    const read = new AbortController();

    active.current?.abort();
    active.current = read;
    onSaving?.(true);
    setLoading(true);
    clearFailures();
    try {
      let copy = pendingCopies.current.get(rule.id);

      if (!copy || copy.revision < rule.revision) {
        copy = await prepareCopy(
          workspace,
          database,
          rule.id,
          uuid(),
          (name) => t('databaseAutomation.copyOf', { name, ...RAW_INTERPOLATION }),
          caps,
          rowScope
        );
        // Switching workspaces or unmounting the toolbar cancels the intent
        // to create a copy while its definition and calendar are being read.
        if (read.signal.aborted) return;
        if (copy.ended) {
          setUnscheduled({ rule, copy });
          return;
        }

        pendingCopies.current.set(rule.id, copy);
      }

      await saveCopy(workspace, database, copy, caps, rowScope);
      pendingCopies.current.delete(rule.id);
      setRefresh((n) => n + 1);
    } catch (e) {
      if (reportGone(e)) return;
      setCopyError(ruleFailure(e, 'copyError'));
      // An unfinished copy may be there already.
      setRefresh((n) => n + 1);
    } finally {
      copying.current = false;
      onSaving?.(false);
      setLoading(false);
    }
  }

  /** The person has taken over an unfinished copy. The next Duplicate makes a new one. */
  function forgetCopy(id: string) {
    pendingCopies.current.forEach((copy, source) => {
      if (copy.id === id) pendingCopies.current.delete(source);
    });
  }

  // The list of another database or row must not stay.
  useEffect(() => setRules(undefined), [workspace, database, rowScope]);

  useEffect(() => {
    const ac = new AbortController();

    setError(false);
    ruleApi
      .list(workspace, database, ac.signal, rowScope)
      .then((r) => {
        if (ac.signal.aborted) return;
        setRules(r.items);
        setShown(refresh);
      })
      .catch(() => {
        if (ac.signal.aborted) return;
        setRules(undefined);
        setShown(refresh);
        setError(true);
      });
    return () => {
      ac.abort();
      active.current?.abort();
    };
  }, [workspace, database, rowScope, refresh]);

  // A browser takes the focus away from a switch that is locked. Give it back unless the person has moved on.
  useEffect(() => {
    const control = focused.current;

    if (locked) return;
    focused.current = null;
    if (control instanceof HTMLElement && document.activeElement?.contains(control)) control.focus();
  }, [locked]);

  /** Somebody else deleted the automation. The list is read again and shows what is left. */
  function reportGone(e: unknown) {
    if (!isRuleGone(e)) return false;
    setChangeError({ text: 'ruleGone' });
    setRefresh((n) => n + 1);
    return true;
  }

  async function applyListChange(rule: DatabaseRule, change: 'delete' | 'toggle') {
    if (locked) return;
    // A list switch must never bypass the editor's destination review
    // and explicit consent before enabling a whole-database edit,
    // or make the person the new owner without a word.
    if (
      change === 'toggle' &&
      (changesOwner(rule, viewerUid) ||
        (!rule.enabled &&
          (rule.actions.some(editsEveryRow) || missingButtonStep(rule, rule.id, sourceFields, caps, rowScope))))
    ) {
      await edit(rule, !rule.enabled);
      return;
    }

    const scope: [] | [string] = rowScope ? [rowScope] : [];

    focused.current = document.activeElement;
    clearFailures();
    setLoading(true);
    onSaving?.(true);
    try {
      if (change === 'delete') await ruleApi.remove(workspace, database, rule.id, rule.revision, ...scope);
      else await ruleApi.patch(workspace, database, rule.id, rule.revision, { enabled: !rule.enabled }, ...scope);
      forgetCopy(rule.id);
      setRules((items) =>
        change === 'delete'
          ? items?.filter((item) => item.id !== rule.id)
          : items?.map((item) => (item.id === rule.id ? { ...item, enabled: !rule.enabled } : item))
      );
      setRefresh((n) => n + 1);
    } catch (e) {
      if (!reportGone(e)) setChangeError(ruleFailure(e, 'changeError'));
    } finally {
      setRemoving(undefined);
      setLoading(false);
      onSaving?.(false);
    }
  }

  /** `activate`: what the switch of the list was set to. */
  async function edit(rule: DatabaseRule, activate?: boolean) {
    active.current?.abort();
    const ac = new AbortController();

    active.current = ac;
    setLoading(true);
    setError(false);
    try {
      const base = await ruleApi.get(workspace, database, rule.id, ac.signal, rowScope);

      if (!ac.signal.aborted)
        setSelected({ id: base.id, base, activate: rule.revision === base.revision ? activate : undefined });
    } catch (e) {
      if (!ac.signal.aborted && !reportGone(e)) setError(true);
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }

  const visibleRules = row
    ? rules?.filter(
        (rule) => rule.trigger.type === 'manual' && rule.enabled && canonicalizeUserUid(rule.owner_uid) === row.owner
      )
    : rules;

  // Search keystrokes can reuse translated trigger and action labels.
  const entries = useMemo(
    () =>
      visibleRules?.map((rule) => {
        const actions = rule.actions.map(summary.action);
        const trigger = summary.trigger(rule.trigger);
        const details = [trigger, ...actions].join(' → ');
        const headline = actions.length > 1 ? `${trigger} → ${actions[0]} · +${actions.length - 1}` : details;

        const status = t(`databaseAutomation.status.${rule.status}`, { defaultValue: rule.status });

        return {
          rule,
          status,
          headline,
          details,
          searchText: [rule.name, details].join(' ').toLocaleLowerCase(),
        };
      }),
    [visibleRules, summary, t]
  );
  const search = query.trim().toLocaleLowerCase();
  const results = search ? entries?.filter(({ searchText }) => searchText.includes(search)) : entries;

  if (removing)
    return (
      <DeleteConfirmation
        rule={removing}
        busy={loading}
        cancel={showList}
        confirm={() => void applyListChange(removing, 'delete')}
      />
    );
  if (unscheduled)
    return (
      <div className='flex min-w-0 flex-col gap-3 text-sm'>
        <div role='alert'>
          <p className='font-medium'>{t('databaseAutomation.copyWithoutSchedule')}</p>
          <p>{t('databaseAutomation.copyWithoutScheduleHelp')}</p>
        </div>
        <div className='flex flex-wrap justify-end gap-2'>
          <Button type='button' variant='outline' onClick={() => setUnscheduled(undefined)}>
            {t('databaseAutomation.cancel')}
          </Button>
          <Button
            type='button'
            onClick={() => {
              const { rule, copy } = unscheduled;

              pendingCopies.current.set(rule.id, { ...copy, calendar: undefined });
              setUnscheduled(undefined);
              void duplicate(rule);
            }}
          >
            {t('databaseAutomation.duplicate')}
          </Button>
        </div>
      </div>
    );
  if (invoke)
    return (
      <InvocationFields
        workspace={workspace}
        database={database}
        rule={invoke}
        viewerUid={viewerUid}
        onSaving={onSaving}
        fixedRow={rowScope || row?.id}
        rowScope={rowScope}
        customRecurrence={caps.customRecurrence}
        back={() => {
          forgetCopy(invoke.id);
          clearFailures();
          setInvoke(undefined);
          setRefresh((n) => n + 1);
        }}
      />
    );
  if (history)
    return (
      <RunHistory
        includeDatabase={!rowScope && caps.triggers.includes('scheduled')}
        rowScope={rowScope}
        workspace={workspace}
        database={database}
        rule={history}
        back={showList}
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
        activate={selected.activate}
        viewerUid={viewerUid}
        rowScope={rowScope}
        fields={properties}
        caps={caps}
        workspaceWebhookPolicy={webhookPolicy}
        onSaving={onSaving}
        copyFilters={() => copyViewFilters(view?.get(YjsDatabaseKey.filters), sourceFields)}
        back={(unsure) => {
          showList();
          if (!unsure) return;
          setRules(undefined);
          setRefresh((n) => n + 1);
        }}
        saved={() => {
          forgetCopy(selected.id);
          setSelected(undefined);
          setQuery('');
          clearFailures();
          setRules(undefined);
          setRefresh((n) => n + 1);
        }}
      />
    );
  return (
    <div className='flex min-w-0 flex-col gap-3 text-sm'>
      {!!visibleRules?.length && (
        <SearchInput
          type='search'
          aria-label={t('databaseAutomation.search')}
          placeholder={t('databaseAutomation.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {error ? (
        <p role='alert' className='text-text-error'>
          {t('databaseAutomation.loadError')}{' '}
          <Button variant='ghost' disabled={loading} onClick={() => setRefresh((n) => n + 1)}>
            {t('databaseAutomation.retry')}
          </Button>
        </p>
      ) : !rules ? (
        <p role='status'>{t('databaseAutomation.loading')}</p>
      ) : !visibleRules?.length ? (
        <p>
          {t(
            row
              ? 'databaseAutomation.noManualRules'
              : rowScope
              ? 'databaseAutomation.noRowRules'
              : 'databaseAutomation.empty'
          )}
        </p>
      ) : !results?.length ? (
        <p role='status'>{t('databaseAutomation.noResults')}</p>
      ) : null}
      {!row && visibleRules?.some((rule) => rule.status === 'setting_up') && (
        <Button className='self-start' variant='ghost' disabled={loading} onClick={() => setRefresh((n) => n + 1)}>
          {t('databaseAutomation.checkSetupStatus')}
        </Button>
      )}
      {changeError && (
        <div role='alert' className='text-text-error'>
          {t(`databaseAutomation.${changeError.text}`)} {changeError.reason}
          {changeError.text !== 'ruleGone' && (
            <Button
              variant='ghost'
              disabled={loading}
              onClick={() => {
                setChangeError(undefined);
                setRefresh((n) => n + 1);
              }}
            >
              {t('databaseAutomation.reload')}
            </Button>
          )}
        </div>
      )}
      {copyError && (
        <p role='alert' className='text-text-error'>
          {t(`databaseAutomation.${copyError.text}`)} {copyError.reason}
        </p>
      )}
      {!webhooksAllowed &&
        results?.some(({ rule }) => !rule.enabled && rule.actions.some((a) => isWebhookAction(a.type))) && (
          <WebhookPolicyNotice policy={webhookPolicy} />
        )}
      {results?.map(({ rule, status, headline, details }) =>
        row ? (
          <AutomationTooltip key={rule.id} label={rule.name}>
            <Button variant='ghost' disabled={locked} onClick={() => setInvoke(rule)}>
              <span className='truncate'>{rule.name}</span>
            </Button>
          </AutomationTooltip>
        ) : (
          <div className='flex min-w-0 items-center gap-1 border-b border-border-primary py-1.5' key={rule.id}>
            <Switch
              aria-label={t('databaseAutomation.enabled') + ' · ' + rule.name}
              checked={rule.enabled}
              disabled={
                locked ||
                (!rule.enabled &&
                  (!canEditRule(rule, caps) || (!webhooksAllowed && rule.actions.some((a) => isWebhookAction(a.type)))))
              }
              onCheckedChange={() => void applyListChange(rule, 'toggle')}
            />
            <AutomationTooltip label={rule.name + '\n' + status + ' · ' + details}>
              <button
                className='automation-list-item min-w-0 flex-1 rounded-300 px-1 py-1 text-left text-text-primary hover:bg-fill-content-hover'
                aria-label={rule.name}
                aria-describedby={listId + rule.id}
                disabled={locked}
                onClick={() => void edit(rule)}
              >
                <span id={listId + rule.id + '-name'} className='block truncate font-medium'>
                  {rule.name}
                </span>
                <span id={listId + rule.id} className='block truncate text-xs text-text-secondary'>
                  <span>{status}</span>
                  {' · '}
                  {headline}
                </span>
              </button>
            </AutomationTooltip>
            {caps.triggers.includes(rule.trigger.type) &&
              ['manual', 'scheduled'].includes(rule.trigger.type) &&
              ((rowScope && rule.trigger.type === 'scheduled') ||
                (!!viewerUid && canonicalizeUserUid(rule.owner_uid) === viewerUid)) && (
                <Button
                  variant='ghost'
                  size='sm'
                  aria-describedby={listId + rule.id + '-name'}
                  disabled={locked || (rule.trigger.type === 'manual' && !rule.enabled)}
                  onClick={() => setInvoke(rule)}
                >
                  {t(rule.trigger.type === 'manual' ? 'databaseAutomation.run' : 'databaseAutomation.schedule')}
                </Button>
              )}
            <DropdownMenu>
              <AutomationTooltip label={t('databaseAutomation.options', { name: rule.name, ...RAW_INTERPOLATION })}>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant='ghost'
                    size='icon-lg'
                    aria-label={t('databaseAutomation.options', { name: rule.name, ...RAW_INTERPOLATION })}
                    disabled={locked}
                  >
                    <MoreIcon className='h-5 w-5' />
                  </Button>
                </DropdownMenuTrigger>
              </AutomationTooltip>
              <DropdownMenuContent align='end' className='automation-rule-menu'>
                <DropdownMenuItem disabled={locked} onSelect={() => void edit(rule)}>
                  {t('databaseAutomation.editButtonRule')}
                </DropdownMenuItem>
                {canEditRule(rule, caps) &&
                  !(rowScope && rule.trigger.type === 'button') &&
                  (webhooksAllowed || !rule.actions.some((a) => isWebhookAction(a.type))) && (
                    <DropdownMenuItem disabled={locked} onSelect={() => void duplicate(rule)}>
                      {t('databaseAutomation.duplicate')}
                    </DropdownMenuItem>
                  )}
                <DropdownMenuItem disabled={locked} onSelect={() => setHistory(rule)}>
                  {t('databaseAutomation.history')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant='destructive' disabled={locked} onSelect={() => setRemoving(rule)}>
                  {t('databaseAutomation.delete')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      )}
      {!row && (!rowScope || (rules && !error)) && (
        <Button className='w-full whitespace-normal' disabled={loading} onClick={() => setSelected({ id: uuid() })}>
          {t('databaseAutomation.create')}
        </Button>
      )}
    </div>
  );
}

type PendingCounts = Record<string, number>;

/** Track pending local drafts by stable step identity, including across drag/reorder and unmount. */
function ActionDrafts({
  step,
  update,
  children,
}: {
  step: string;
  update: Dispatch<SetStateAction<PendingCounts>>;
  children: ReactNode;
}) {
  const count = useCallback(
    (change: SetStateAction<number>) => {
      update((current) => {
        const next = { ...current };
        const value = typeof change === 'function' ? change(current[step] ?? 0) : change;

        if (value) next[step] = value;
        else delete next[step];
        return next;
      });
    },
    [step, update]
  );

  return <PendingRuleFields.Provider value={count}>{children}</PendingRuleFields.Provider>;
}

/** The number of the action whose new row the Button opens. */
function openedButtonStep(
  draft: RuleDefinition,
  id: string,
  sourceFields: ReturnType<typeof useDatabaseFields>,
  caps: Capabilities,
  rowScope?: string
) {
  if (!caps.buttonInteractions || draft.trigger.type !== 'button' || !draft.trigger.field_id) return;
  const button = getTypeOptions(sourceFields?.get(draft.trigger.field_id), FieldType.Button)?.toJSON();

  if (!rowScope && button?.automation_id !== id) return;
  const target = readButtonOpenTarget(button?.open_target);

  if (target?.type === 'created_row') return target.action_index + 1;
}

// The default rule and every row override must produce the row that
// the Button opens, even when activated directly from the list.
function missingButtonStep(...args: Parameters<typeof openedButtonStep>) {
  const step = openedButtonStep(...args);

  if (step && args[0].actions[step - 1]?.type !== 'create_row') return step;
}

function editsEveryRow(action: RuleAction) {
  return action.type === 'edit_row' && action.row?.type === 'matching' && !action.row.conditions?.length;
}

function DeleteConfirmation({
  rule,
  busy,
  stale,
  cancel,
  confirm,
}: {
  rule: DatabaseRule;
  busy: boolean;
  stale?: boolean;
  cancel: () => void;
  confirm: () => void;
}) {
  const { t } = useTranslation();

  // A draft rename is never the identity of the persisted deletion target.
  return (
    <div className='flex min-w-0 flex-col gap-3'>
      <p role='alert' className='break-words'>
        {t('databaseAutomation.confirmDelete', { name: rule.name, ...RAW_INTERPOLATION })}
      </p>
      <div className='flex flex-wrap justify-end gap-2'>
        <Button type='button' disabled={busy} variant='outline' onClick={cancel}>
          {t('databaseAutomation.cancel')}
        </Button>
        <Button type='button' disabled={busy || stale} variant='destructive' onClick={confirm}>
          {t('databaseAutomation.delete')}
        </Button>
      </div>
    </div>
  );
}

export function RuleForm({
  workspace,
  database,
  id,
  base,
  activate,
  viewerUid,
  fields: listed,
  caps,
  workspaceWebhookPolicy,
  copyFilters,
  buttonScope,
  onSaving,
  rowScope = buttonScope?.row,
  back,
  saved,
}: {
  workspace: string;
  database: string;
  id: string;
  base?: DatabaseRule;
  activate?: boolean;
  viewerUid?: string;
  fields: RuleField[];
  caps: Capabilities;
  workspaceWebhookPolicy?: WebhookPolicy;
  copyFilters: () => unknown[];
  onSaving?: (busy: boolean) => void;
  buttonScope?: { row?: string; field: string };
  rowScope?: string;
  /** `unsure`: a save failed, but the server may have it. */
  back: (unsure: boolean) => void;
  saved: (removed: boolean) => void;
}) {
  const { t } = useTranslation();
  const sourceFields = useDatabaseFields();
  const fields = useMemo(
    () =>
      listed.map((field) => {
        const stored = [FieldType.Person, FieldType.Relation].includes(field.type) && sourceFields?.get(field.id);

        if (!stored) return field;
        return {
          ...field,
          single: takesOne(field.type, getTypeOptions(stored)?.toJSON()),
          ...(field.type === FieldType.Relation && { database_id: parseRelationTypeOption(stored).database_id }),
        };
      }),
    [listed, sourceFields]
  );
  const standaloneWebhookPolicy = useWebhookPolicy(workspace, !workspaceWebhookPolicy && caps.workspaceWebhookPolicy);
  const webhookPolicy = workspaceWebhookPolicy ?? standaloneWebhookPolicy;
  const webhooksAllowed = webhookPolicy.state === 'allowed';
  const actionChoices = caps.actions.filter((type) => webhooksAllowed || !isWebhookAction(type));
  const nameErrorId = useId();
  const [original, setOriginal] = useState(base);
  const [input, setDraft] = useState<RuleDefinition>(() =>
    base
      ? { ...base, enabled: activate ?? base.enabled }
      : { ...newRule(caps), ...(buttonScope && { trigger: { type: 'button', field_id: buttonScope.field } }) }
  );
  // Until it is changed, a new automation is no draft to lose.
  const [blank] = useState(input);
  const summary = useRuleSummary(fields);
  const suggestedName = [
    summary.kind(input.trigger.type),
    ...input.actions.slice(0, 1).map((a) => summary.kind(a.type)),
  ].join(' → ');
  // Keep the underlying draft identity stable for the whole-database consent check.
  const draft = useMemo(
    () => (original || input.name.trim() ? input : { ...input, name: suggestedName }),
    [input, original, suggestedName]
  );
  const [stepKeys, setStepKeys] = useState(() => draft.actions.map(() => uuid()));
  const [savedKeys, setSavedKeys] = useState(stepKeys);
  const [error, setError] = useState<
    'saveError' | 'changeError' | 'conflict' | 'ruleGone' | 'incompatibleOptions' | 'buttonMissingRule'
  >();
  const [reason, setReason] = useState<string>();
  const [busy, setBusy] = useState(false);
  // A new destination, removed filter or conflict reload must require fresh consent.
  const [targets, setTargets] = useState(() => new Map<RuleAction, string>());
  const [confirmedAllRows, confirmAllRows] = useState<{ draft: RuleDefinition; targets: Map<RuleAction, string> }>();
  const [pendingFields, setPendingFields] = useState<PendingCounts>({});
  const pendingIndex = stepKeys.findIndex((key) => pendingFields[key] > 0);
  const stale = error === 'conflict' || error === 'ruleGone' || error === 'buttonMissingRule';
  const [deleting, setDeleting] = useState(false);
  const [showTrigger, setShowTrigger] = useState(!base);
  const [expanded, setExpanded] = useState<string | undefined>(stepKeys[0]);
  const [editingConditions, setEditingConditions] = useState(false);
  const [calendarHasRow, setCalendarHasRow] = useState<boolean>();
  // A schedule was saved without a row. Before one is saved, the server accepts what reads a row.
  const [calendarLacksRow, setCalendarLacksRow] = useState(false);
  const scheduledRule = !rowScope && original?.trigger.type === 'scheduled' ? original.id : undefined;

  useEffect(() => {
    setCalendarHasRow(undefined);
    setCalendarLacksRow(false);
    if (!scheduledRule) return;
    const controller = new AbortController();

    async function loadRowBinding(ruleId: string) {
      try {
        const calendar = await ruleApi.getSchedule(workspace, database, ruleId, controller.signal);

        if (controller.signal.aborted) return;
        setCalendarHasRow(!!calendar.row_id);
        setCalendarLacksRow(!calendar.row_id);
      } catch (e) {
        // No schedule was saved yet. After any other failure the row stays unknown.
        if (!controller.signal.aborted && isRuleGone(e)) setCalendarHasRow(false);
      }
    }

    void loadRowBinding(scheduledRule);
    return () => controller.abort();
  }, [workspace, database, scheduledRule, original?.revision]);

  const running = useRef(false);
  const unsure = useRef(false);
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

  /** When the answer to an earlier attempt was lost, the server may have that draft. Then this one is a change of it. */
  async function create(signal: AbortSignal) {
    try {
      await ruleApi.create(workspace, database, id, draft, ...scope);
    } catch (e) {
      if (!unsure.current || !isAPIErrorCode(e, ERROR_CODE.INVALID_REQUEST)) throw e;
      const stored = await ruleApi.get(workspace, database, id, signal, rowScope).catch(() => undefined);

      if (!stored || signal.aborted) throw e;
      const changes = ruleChanges(stored, draft);

      if (Object.keys(changes).length) await ruleApi.patch(workspace, database, id, stored.revision, changes, ...scope);
    }
  }

  async function submit(remove: boolean) {
    if (running.current || stale || (!remove && !canSave)) return;
    running.current = true;
    onSaving?.(true);
    const controller = new AbortController();

    verification.current = controller;
    setBusy(true);
    setError(undefined);
    setReason(undefined);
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
      else await create(controller.signal);
      if (!controller.signal.aborted) saved(remove);
    } catch (e) {
      unsure.current = true;
      if (!controller.signal.aborted) {
        const failure = ruleFailure(e, remove ? 'changeError' : 'saveError');

        setError(failure.text);
        setReason(failure.reason);
        if (failure.text === 'ruleGone') setDeleting(false);
      }
    } finally {
      running.current = false;
      onSaving?.(false);
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function reload() {
    setBusy(true);
    try {
      const latest = rowScope
        ? await ruleApi.get(workspace, database, id, undefined, rowScope)
        : await ruleApi.get(workspace, database, id);

      // A fixed Button editor must never overwrite a rule reassigned to a different trigger.
      if (
        buttonScope &&
        (latest.id !== id || latest.trigger.type !== 'button' || latest.trigger.field_id !== buttonScope.field)
      ) {
        setError('buttonMissingRule');
        setDeleting(false);
        return;
      }

      setOriginal(latest);
      setDraft(latest);
      const keys = latest.actions.map(() => uuid());

      setStepKeys(keys);
      setSavedKeys(keys);
      setExpanded(keys[0]);
      setShowTrigger(false);
      setEditingConditions(false);
      confirmAllRows(undefined);
      setError(undefined);
      setDeleting(false);
    } catch (e) {
      // Keep the stale revision blocked until a successful reload.
      setError(isRuleGone(e) ? 'ruleGone' : 'conflict');
    } finally {
      setBusy(false);
    }
  }

  const changedKeys = Object.keys(ruleChanges(original ?? blank, input));

  useUnsavedDraft(!busy && (Object.values(pendingFields).some((count) => count > 0) || changedKeys.length > 0));
  const hasChanges = !original || changedKeys.length > 0;
  const metadataOnly = !!original && changedKeys.every((key) => key === 'name' || (key === 'enabled' && !draft.enabled));
  // As long as the calendar is not known, the server decides whether the row is missing.
  const boundRow = !!rowScope || (calendarHasRow ?? !!scheduledRule);
  const webhooksBlocked = !webhooksAllowed && !original?.enabled && draft.actions.some((a) => isWebhookAction(a.type));
  const needsWebhookSetup = webhooksBlocked && (!original || draft.enabled);
  const scheduleNeedsRow =
    calendarLacksRow && supported && !metadataOnly && draft.trigger.type === 'scheduled' && readsSourceRow(draft);
  const missingCreateStep =
    supported && !metadataOnly ? missingButtonStep(draft, id, sourceFields, caps, rowScope) : undefined;
  // The Button finds the action by its number. Another action that creates a row can take that place.
  const openedStep = openedButtonStep(draft, id, sourceFields, caps, rowScope);
  const createdRowMoved =
    openedStep !== undefined &&
    !missingCreateStep &&
    original?.actions[openedStep - 1]?.type === 'create_row' &&
    stepKeys[openedStep - 1] !== savedKeys[openedStep - 1];
  const allRowSteps = draft.actions.flatMap((a, i) => (editsEveryRow(a) ? [i + 1] : []));
  const needsConfirmation = supported && !metadataOnly && allRowSteps.length > 0;
  const unverified = needsConfirmation ? allRowSteps.find((step) => !targets.get(draft.actions[step - 1])) : undefined;
  const misfit = draft.actions.findIndex((action) => targets.get(action) === '');
  const consent = confirmedAllRows?.draft === draft && confirmedAllRows.targets === targets;
  const invalidZone = useMemo(() => !validTimezone(draft.timezone), [draft.timezone]);
  // The name of a zone is invalid while it is typed. Until it is complete, days and times keep the zone before.
  const [zone, setZone] = useState('UTC');

  if (!invalidZone && zone !== draft.timezone) setZone(draft.timezone);
  const issue = !validRuleName(draft.name)
    ? 'name'
    : pendingFields.trigger
    ? 'trigger'
    : pendingIndex >= 0
    ? pendingIndex
    : !supported || metadataOnly
    ? undefined
    : unverified !== undefined
    ? unverified - 1
    : invalidZone
    ? 'timezone'
    : firstRuleIssue(draft, fields, boundRow, database, sourceFields) ?? (misfit < 0 ? undefined : misfit);
  const triggerIssue = issue === 'trigger' || issue === 'timezone';
  const problemAction = typeof issue === 'number' ? draft.actions[issue] : undefined;
  const needsRecipient =
    problemAction?.type === 'notify' &&
    !problemAction.notify_actor &&
    !problemAction.user_ids?.length &&
    !problemAction.person_field_ids?.length;
  const canSave =
    !stale &&
    (!needsConfirmation || consent) &&
    !needsWebhookSetup &&
    !scheduleNeedsRow &&
    !missingCreateStep &&
    hasChanges &&
    issue === undefined;

  const editor = (
    <form
      className='flex min-w-0 flex-col gap-3 text-sm [&_fieldset]:min-w-0 [&_select]:min-w-0 [&_select]:max-w-full [&_select]:text-text-primary'
      onInvalidCapture={(event) => {
        // Browser constraint validation must be able to focus a control inside a collapsed action.
        const element = event.target as HTMLElement;
        const key = element.closest<HTMLElement>('[data-action-key]')?.dataset.actionKey;

        if (key) setExpanded(key);
        else setShowTrigger(true);
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!deleting) void submit(false);
      }}
    >
      <fieldset disabled={busy || deleting} className='flex min-w-0 flex-col gap-3'>
        <div className='flex min-w-0 flex-col gap-2'>
          <label className='flex min-w-0 flex-col gap-1'>
            {t('databaseAutomation.name')}
            <Input
              className='w-full font-medium'
              placeholder={suggestedName}
              value={input.name}
              aria-invalid={issue === 'name'}
              aria-describedby={issue === 'name' ? nameErrorId : undefined}
              variant={issue === 'name' ? 'destructive' : 'default'}
              required={!!original}
              onChange={(e) => change({ name: e.target.value })}
            />
          </label>
          <label className='flex cursor-pointer items-center gap-1.5 self-start rounded-300 text-text-secondary'>
            <input
              type='checkbox'
              checked={draft.enabled}
              disabled={(!supported && !original?.enabled) || (webhooksBlocked && !!original && !draft.enabled)}
              onChange={(e) => change({ enabled: e.target.checked })}
            />
            {t('databaseAutomation.enabled')}
          </label>
          {webhooksBlocked && <WebhookPolicyNotice policy={webhookPolicy} />}
        </div>
        {issue === 'name' && (
          <p id={nameErrorId} className='text-xs text-text-error'>
            {t('databaseAutomation.invalidName')}
          </p>
        )}
        {original && changesOwner({ ...original, trigger: draft.trigger }, viewerUid) && (
          <p className='rounded-300 bg-fill-warning-light p-2 text-sm'>
            {t('databaseAutomation.ownerChange')}{' '}
            {original.trigger.type === 'scheduled' &&
              draft.trigger.type === 'scheduled' &&
              t('databaseAutomation.ownerChangeSchedule')}
          </p>
        )}
        {original?.disabled_reason && original.disabled_reason !== 'user' && !original.enabled && (
          <p className='rounded-300 bg-fill-warning-light p-2 text-sm'>
            {t('databaseAutomation.pausedReason', {
              reason: reasonText(original.disabled_reason, t),
              ...RAW_INTERPOLATION,
            })}
          </p>
        )}
        {supported ? (
          <>
            <RuleSection
              label={t('databaseAutomation.trigger')}
              summary={[
                buttonScope
                  ? t('databaseAutomation.buttonRuleScope', {
                      field:
                        fields.find((f) => f.id === buttonScope.field)?.name || t('databaseAutomation.buttonProperty'),
                      ...RAW_INTERPOLATION,
                    })
                  : summary.trigger(draft.trigger),
                draft.timezone,
              ]
                .filter(Boolean)
                .join(' · ')}
              open={showTrigger}
              toggle={() => setShowTrigger(!showTrigger)}
              invalid={triggerIssue}
            >
              {!buttonScope && (
                <ActionDrafts step='trigger' update={setPendingFields}>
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
                </ActionDrafts>
              )}
              {draft.trigger.type === 'scheduled' && (
                <p className='text-xs text-text-secondary'>{t('databaseAutomation.scheduleHelp')}</p>
              )}
              <TimezoneInput
                value={draft.timezone}
                change={(timezone) =>
                  change({
                    timezone,
                    ...(timezone !== zone && validTimezone(timezone) && moveDays(draft, zone, timezone)),
                  })
                }
              />
            </RuleSection>
            {(!includesDeletion(draft.trigger) || !!draft.conditions.length) && (
              <RuleSection
                label={t('databaseAutomation.conditions')}
                summary={String(draft.conditions.length)}
                open={editingConditions}
                toggle={() => setEditingConditions((open) => !open)}
                invalid={issue === 'conditions' || (includesDeletion(draft.trigger) && !!draft.conditions.length)}
              >
                <div className='flex flex-wrap items-center gap-2'>
                  {!buttonScope && !includesDeletion(draft.trigger) && (
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      onClick={() =>
                        change({ conditions: copyFilters().map((condition) => storedDays(condition, zone)) })
                      }
                    >
                      {t('databaseAutomation.useFilters')}
                    </Button>
                  )}
                  {draft.conditions.length > 0 && (
                    <Button type='button' variant='ghost' size='sm' onClick={() => change({ conditions: [] })}>
                      {t('databaseAutomation.clearFilters')}
                    </Button>
                  )}
                </div>
                {editingConditions && !includesDeletion(draft.trigger) && (
                  <ConditionFields
                    source
                    fields={fields}
                    conditions={draft.conditions}
                    change={(edit) => setDraft((prev) => ({ ...prev, conditions: edit(prev.conditions) }))}
                  />
                )}
              </RuleSection>
            )}
            <div className='flex flex-col gap-2'>
              <h3 className='font-medium'>{t('databaseAutomation.do')}</h3>
              <BulkTargets.Provider value={setTargets}>
                {draft.actions.map((action, index) => (
                  <fieldset
                    data-action-key={stepKeys[index]}
                    aria-label={t('databaseAutomation.step', { n: index + 1 })}
                    key={stepKeys[index]}
                  >
                    <RuleSection
                      label={t('databaseAutomation.step', { n: index + 1 })}
                      summary={summary.action(action)}
                      open={expanded === stepKeys[index]}
                      toggle={() => setExpanded(expanded === stepKeys[index] ? undefined : stepKeys[index])}
                      invalid={issue === index}
                    >
                      <ActionDrafts step={stepKeys[index]} update={setPendingFields}>
                        <ActionFields
                          workspace={workspace}
                          sourceDatabase={database}
                          previous={draft.actions.slice(0, index)}
                          action={action}
                          fields={fields}
                          caps={caps}
                          webhookPolicy={webhookPolicy}
                          expressionRow={hasSourceRow(draft.trigger, boundRow)}
                          scheduled={draft.trigger.type === 'scheduled'}
                          deleted={includesDeletion(draft.trigger)}
                          change={(a) => updateActions(index, a)}
                        />
                      </ActionDrafts>
                      {draft.actions.length > 1 && (
                        <div
                          className='flex flex-wrap gap-2'
                          onClick={({ currentTarget, target }) => {
                            const form = currentTarget.closest('form');

                            // Without the button that was pressed, go on at the header of the action that is open now.
                            requestAnimationFrame(() => {
                              if (!(target as Element).isConnected)
                                form
                                  ?.querySelector<HTMLElement>(
                                    '[data-action-key] > section > button[aria-expanded=true]'
                                  )
                                  ?.focus();
                            });
                          }}
                        >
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
                            onClick={() => {
                              const remaining = stepKeys.filter((_, i) => i !== index);

                              setStepKeys(remaining);
                              setExpanded(remaining[index] ?? remaining[index - 1]);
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
                      )}
                    </RuleSection>
                  </fieldset>
                ))}
              </BulkTargets.Provider>
              {draft.actions.length < 5 && actionChoices.length > 0 && (
                <Button
                  variant='outline'
                  type='button'
                  onClick={() => {
                    const key = uuid();

                    setStepKeys([...stepKeys, key]);
                    setExpanded(key);
                    setShowTrigger(false);
                    change({
                      actions: [...draft.actions, newAction(actionChoices[0], draft.trigger.type === 'scheduled')],
                    });
                  }}
                >
                  {t('databaseAutomation.addAction')}
                </Button>
              )}
            </div>
          </>
        ) : (
          <p role='status'>{t('databaseAutomation.unsupported')}</p>
        )}
      </fieldset>
      <div className='sticky -bottom-4 z-10 -mb-4 flex flex-col gap-2 border-t border-border-primary bg-surface-primary pb-4 pt-3'>
        {issue !== undefined && issue !== 'name' && !deleting && (
          <button
            type='button'
            disabled={busy}
            className='text-left text-xs text-text-error hover:underline'
            onClick={(event) => {
              const form = event.currentTarget.form;

              if (typeof issue === 'number') setExpanded(stepKeys[issue]);
              else if (issue === 'conditions') setEditingConditions(true);
              else setShowTrigger(true);
              requestAnimationFrame(() => {
                const panel =
                  typeof issue === 'number'
                    ? form?.querySelectorAll('[data-action-key]')[issue]
                    : form?.querySelectorAll('section')[issue === 'conditions' ? 1 : 0];

                const find = (selector: string) => panel?.querySelector<HTMLElement>(selector);
                // What is marked comes first: a saved choice can be all right, and an empty list optional.
                const control =
                  (issue === pendingIndex && find('[data-unfinished]')) ||
                  find('[aria-invalid=true]') ||
                  find('select[data-saved-choice]') ||
                  find(
                    ':invalid:not(fieldset), select:has(option:checked[value=""]), input[required]:placeholder-shown'
                  ) ||
                  find('select, input, textarea');

                control?.focus();
                control?.scrollIntoView?.({ block: 'center' });
              });
            }}
          >
            {issue === 'timezone'
              ? t('databaseAutomation.invalidTimezone')
              : triggerIssue || issue === 'conditions'
              ? t('databaseAutomation.checkTrigger')
              : t(
                  pendingIndex >= 0
                    ? 'databaseAutomation.pendingAction'
                    : needsRecipient
                    ? 'databaseAutomation.checkRecipient'
                    : 'databaseAutomation.checkAction',
                  {
                    n: typeof issue === 'number' ? issue + 1 : 1,
                  }
                )}
          </button>
        )}
        {error && (
          <div role='alert' className='text-text-error'>
            {t(`databaseAutomation.${error}`)} {reason}
            {error === 'conflict' && (
              <Button type='button' disabled={busy} variant='ghost' onClick={() => void reload()}>
                {t('databaseAutomation.reload')}
              </Button>
            )}
          </div>
        )}
        {missingCreateStep && (
          <p role='alert' className='text-text-error'>
            {t('databaseAutomation.missingCreateStep', { step: missingCreateStep })}
          </p>
        )}
        {createdRowMoved && (
          <p role='status' className='rounded-300 bg-fill-warning-light p-2'>
            {t('databaseAutomation.createdRowMoved', { n: openedStep })}
          </p>
        )}
        {scheduleNeedsRow && (
          <p role='alert' className='text-text-error'>
            {t('databaseAutomation.scheduleNeedsRow')}
          </p>
        )}
        {needsConfirmation && !unverified && !deleting && (
          <label className='flex items-start gap-2 rounded-300 bg-fill-warning-light p-2'>
            <input
              type='checkbox'
              disabled={busy}
              checked={consent}
              onChange={(e) => confirmAllRows(e.target.checked ? { draft, targets } : undefined)}
            />
            {t('databaseAutomation.confirmAllRows', {
              steps: allRowSteps
                .map((step) =>
                  [t('databaseAutomation.step', { n: step }), targets.get(draft.actions[step - 1])].join(' · ')
                )
                .join(', '),
              ...RAW_INTERPOLATION,
            })}
          </label>
        )}
        {deleting && original ? (
          <DeleteConfirmation
            rule={original}
            busy={busy}
            stale={stale}
            cancel={() => setDeleting(false)}
            confirm={() => void submit(true)}
          />
        ) : (
          <div className='flex flex-wrap items-center justify-end gap-2'>
            {original && (
              <Button
                type='button'
                className='mr-auto'
                variant='destructive-outline'
                disabled={busy || stale}
                onClick={() => setDeleting(true)}
              >
                {t('databaseAutomation.delete')}
              </Button>
            )}
            <Button variant='outline' type='button' disabled={busy} onClick={() => back(unsure.current)}>
              {t('databaseAutomation.cancel')}
            </Button>
            <Button type='submit' loading={busy} disabled={!canSave}>
              {t('databaseAutomation.save')}
            </Button>
          </div>
        )}
      </div>
    </form>
  );

  return <RuleZone.Provider value={zone}>{editor}</RuleZone.Provider>;
}
