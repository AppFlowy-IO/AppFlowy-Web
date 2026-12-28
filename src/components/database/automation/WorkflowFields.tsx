import { useContext, useEffect, useId, useLayoutEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType } from '@/application/database-yjs';
import type { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { parseNumberInput } from '@/application/database-yjs/fields/number/parse';
import { connectionName } from '@/application/integrations/types';
import { getDatabasePrimaryView } from '@/application/services/domains/view';
import { getObjectPermission } from '@/application/services/js-services/http/access-api';
import { PropertyValue, RuleAction, recipientText } from '@/application/services/js-services/http/automation-api';
import { listConnections, queryIntegration } from '@/application/services/js-services/http/integration-api';
import { Types } from '@/application/types';
import { isQueryableDatabaseView } from '@/application/view-utils';
import { AppOutlineReaderContext } from '@/components/app/contexts/AppOutlineContext';
import { isWidgetViewInOutline } from '@/components/app/hooks/resolveSidebarSelectedViewId';
import { useMentionableUsers } from '@/components/database/components/cell/person/useMentionableUsers';
import { RAW_INTERPOLATION } from '@/components/mcp/rawInterpolation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';

import { ConditionFields } from './ConditionFields';
import { DateTimeField } from './DateTimeField';
import { collectDestinations, ownWebhooks } from './destinations';
import { databaseName, DatabasePicker, useDestinationSchema, VariableSelectOptions } from './DestinationSchema';
import { EndpointControls, ConnectAccount } from './DestinationSettings';
import { ExpressionFields } from './ExpressionFields';
import { MemberEmailFields } from './MemberEmailFields';
import {
  arithmetic,
  compatibleCreateSteps,
  fitsLength,
  fitsTarget,
  formula,
  hasStoredValue,
  initialValue,
  linkedDatabase,
  maxAssignments,
  recipientFits,
  relationVariables,
  resultKinds,
  RuleField,
  sameDatabase,
  takesOne,
  validIdentityIds,
  validVariableName,
  valueKinds,
  workflowVariableChoices,
} from './model';
import { BulkTargets, usePendingRuleField } from './pending-rule-fields';
import { RichActionContext } from './RichActionText';
import { RowPicker } from './RowPicker';
import { Item, ListError, Select } from './Select';
import { TextFields } from './TextFields';
import { useSharedList } from './useSharedList';

/** Reads what is typed like a Number cell: "2,5" is 2.5, and in a property in percent "50%" is 0.5. */
function NumberValue({
  value,
  format,
  whole,
  change,
}: {
  value: PropertyValue;
  format?: NumberFormat;
  whole?: boolean;
  change: (v: PropertyValue) => void;
}) {
  const { t } = useTranslation();
  // What is typed. The stored number cannot hold it: "1." would become "1" while 1.05 is typed.
  const [draft, setDraft] = useState<{ text: string; value: PropertyValue }>();
  const typed = draft?.value === value ? draft.text : undefined;
  const invalid = value.value === undefined ? !!typed?.trim() : !!whole && !Number.isInteger(value.value);
  const errorId = useId();

  return (
    <>
      <label>
        {t('databaseAutomation.value')}
        {/* No decimal keypad: on a phone it can lack the minus and the percent sign. */}
        <Input
          value={typed ?? String(value.value ?? '')}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          variant={invalid ? 'destructive' : 'default'}
          onChange={({ target: { value: text } }) => {
            const number = parseNumberInput(text, format);
            const next = { ...value, value: number === null ? undefined : Number(number) };

            setDraft({ text, value: next });
            change(next);
          }}
          onBlur={() => {
            if (!invalid) setDraft(undefined);
          }}
        />
      </label>
      {invalid && (
        <p className='text-xs text-text-error' id={errorId}>
          {t(whole ? 'databaseAutomation.wholeNumber' : 'board.numberGrouping.invalidNumber')}
        </p>
      )}
    </>
  );
}

export function SourceValue({
  value,
  change,
  fields,
  previous,
  literals,
  options = [],
  name,
  linked,
  single,
  format,
  whole,
  extended = true,
  definition = false,
  optionContext,
  expressionFields,
}: {
  expressionFields?: RuleField[];
  value: PropertyValue;
  change: (v: PropertyValue) => void;
  fields: RuleField[];
  previous: RuleAction[];
  literals: string[];
  options?: Item[];
  /** The property that the value is written to. */
  name?: string;
  /** The database whose rows the property links to. */
  linked?: string;
  /** Whether the property takes one person or linked row at most. */
  single?: boolean;
  /** The format of the property that the number is written to. */
  format?: NumberFormat;
  /** Whether a typed number may have no decimals. */
  whole?: boolean;
  extended?: boolean;
  definition?: boolean;
  optionContext?: { workspace: string; source: string; fields: RuleField[] };
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const tooLong = value.kind === 'text' && !fitsLength(String(value.value ?? ''));
  const multiSelect = value.kind === 'multi_select' || value.kind === 'multi_select_delta';
  const shown = multiSelect ? 'multi_select' : value.kind;
  // The list stays after a choice in it, or the focus would be lost.
  const [first] = useState(shown);
  const readable = expressionFields ?? fields;
  const sourceFields = readable.filter(
    (field) =>
      valueKinds(field.type).some((kind) => definition || literals.includes(kind)) &&
      sameDatabase(linked, field.database_id)
  );
  const operators = arithmetic.filter((op) => literals.includes(op === 'add_days' ? 'date_time' : 'number'));
  const names = workflowVariableChoices(
    previous,
    fields,
    definition ? undefined : literals,
    definition ? undefined : options
  ).filter(({ name }) => sameDatabase(linked, linkedDatabase({ kind: 'variable', name }, previous, fields)));
  const sources = extended
    ? [
        ...literals,
        ...(sourceFields.length ? ['field'] : []),
        ...(names.length ? ['variable'] : []),
        ...(literals.includes('text') ? ['template'] : []),
        ...(literals.some((k) => k === 'number' || k === 'date_time') ? ['formula'] : []),
      ]
    : literals;
  const kinds =
    expressionFields && literals.some((kind) => ['text', 'number', 'checkbox', 'date_time'].includes(kind))
      ? [...sources, 'expression']
      : sources;
  const elsewhere = value.kind === 'field' || value.kind === 'variable';
  const source = value.field_id || value.name || '';
  const offered: Item[] = value.kind === 'field' ? sourceFields : names;
  // Not known for a property or variable that is gone. That is a saved choice, without a word.
  const results = definition ? undefined : resultKinds(value, previous, readable);
  const misfit = !results
    ? undefined
    : elsewhere
    ? offered.some(({ id }) => id === source)
      ? undefined
      : // A calculation writes to no property.
        t(`databaseAutomation.reasons.${name ? 'target_value_invalid' : 'definition_invalid'}`)
    : name && !results.some((kind) => literals.includes(kind))
    ? t('databaseAutomation.propertyTypeChanged', { name, ...RAW_INTERPOLATION })
    : undefined;
  // Another property or variable would fit, so the mark is at their list.
  const others = elsewhere && offered.length > 0;

  return (
    <>
      {kinds.some((kind) => kind !== shown || kind !== first) && (
        <Select
          label={t(
            extended || expressionFields || !literals.includes('date_time')
              ? 'databaseAutomation.source'
              : 'databaseAutomation.dateSource'
          )}
          allowClear={false}
          value={shown}
          error={others ? undefined : misfit}
          options={kinds.map((id) => ({ id, name: t(`databaseAutomation.kinds.${id}`, { defaultValue: id }) }))}
          change={([kind]) => {
            if (kind === 'expression') change({ kind, expression: '' });
            else if (kind === 'field') change({ kind, field_id: sourceFields[0]?.id || '' });
            else if (kind === 'variable') change({ kind, name: names[0]?.id || '' });
            else if (kind === 'formula')
              change({
                kind,
                value: {
                  operator: literals.includes('number') ? 'add' : 'add_days',
                  left: literals.includes('number') ? { kind: 'number', value: 0 } : { kind: 'event_time' },
                  right: { kind: 'number', value: 1 },
                },
              });
            else if (kind === 'template') change({ kind, parts: [{ type: 'text', value: '' }] });
            else change(initialValue(kind));
          }}
        />
      )}
      {value.kind === 'expression' && expressionFields ? (
        <ExpressionFields
          source={value.expression || ''}
          fields={expressionFields}
          change={(expression) => change({ kind: 'expression', expression })}
        />
      ) : value.kind === 'formula' && formula(value) ? (
        <FormulaFields
          operators={operators}
          expressionFields={expressionFields}
          value={formula(value)!}
          fields={fields}
          previous={previous}
          change={(v) => change({ kind: 'formula', value: v })}
        />
      ) : value.kind === 'template' ? (
        <TextFields
          label={t('databaseAutomation.value')}
          multiline
          minRows={1}
          value={{ parts: value.parts || [] }}
          fields={expressionFields ?? fields}
          previous={previous}
          change={(v) =>
            change(typeof v === 'string' ? { kind: 'text', value: v } : { kind: 'template', parts: v.parts })
          }
        />
      ) : elsewhere ? (
        <Select
          label={t('databaseAutomation.value')}
          value={source}
          options={offered}
          error={others ? misfit : undefined}
          change={([id]) =>
            change(value.kind === 'field' ? { kind: 'field', field_id: id } : { kind: 'variable', name: id })
          }
        />
      ) : ['person', 'relation'].includes(value.kind) ? (
        <IdentityValue
          key={value.kind}
          value={value}
          change={change}
          definition={definition}
          linked={linked}
          single={single}
        />
      ) : definition && optionContext && (value.kind === 'single_select' || multiSelect) ? (
        <VariableSelectOptions key={value.kind} {...optionContext} value={value} change={change} />
      ) : value.kind === 'single_select' || multiSelect ? (
        <>
          {multiSelect && extended && (
            <Select
              label={t('databaseAutomation.operator')}
              value={value.operation || 'replace'}
              options={(['replace', 'add', 'remove'] as const).map((id) => ({
                id,
                name: t(id === 'add' ? 'databaseAutomation.addToList' : `databaseAutomation.kinds.${id}`),
              }))}
              change={([operation]) => {
                const ids = Array.isArray(value.value) ? value.value : [];

                change(
                  operation === 'add' || operation === 'remove'
                    ? { kind: 'multi_select_delta', operation, value: ids }
                    : { kind: 'multi_select', value: ids }
                );
              }}
            />
          )}
          <Select
            label={t('databaseAutomation.option')}
            value={(value.value as string | string[]) || (multiSelect ? [] : '')}
            options={options}
            multiple={multiSelect}
            change={(ids) => change({ ...value, value: multiSelect ? ids : ids[0] })}
          />
        </>
      ) : value.kind === 'date_time' ? (
        <DateTimeField value={value} change={change} />
      ) : value.kind === 'checkbox' ? (
        <label className='flex items-center gap-2'>
          <input
            type='checkbox'
            checked={value.value === true}
            onChange={(e) => change({ ...value, value: e.target.checked })}
          />
          {t('databaseAutomation.checked')}
        </label>
      ) : value.kind === 'number' ? (
        <NumberValue value={value} format={format} whole={whole} change={change} />
      ) : value.kind === 'text' ? (
        <>
          <label>
            {t('databaseAutomation.value')}
            <TextareaAutosize
              aria-label={t('databaseAutomation.value')}
              aria-invalid={tooLong}
              aria-describedby={tooLong ? errorId : undefined}
              variant={tooLong ? 'destructive' : 'default'}
              className='w-full py-1.5'
              maxRows={12}
              value={String(value.value ?? '')}
              onChange={(e) => change({ ...value, value: e.target.value })}
            />
          </label>
          {tooLong && (
            <p className='text-xs text-text-error' id={errorId}>
              {t('userError.TEXT_TOO_LONG')}
            </p>
          )}
        </>
      ) : (
        value.kind !== 'event_time' && (
          <label>
            {t('databaseAutomation.value')}
            <Input value={String(value.value ?? '')} onChange={(e) => change({ ...value, value: e.target.value })} />
          </label>
        )
      )}
    </>
  );
}

export function IdentityValue({
  value,
  change,
  definition,
  linked,
  single,
}: {
  value: PropertyValue;
  change: (v: PropertyValue) => void;
  definition: boolean;
  linked?: string;
  single?: boolean;
}) {
  const { t } = useTranslation();
  const { workspace } = useContext(RichActionContext);
  const { users, fetchUsers } = useMentionableUsers();
  const [entry, setEntry] = useState('');
  const ids = Array.isArray(value.value) ? value.value : [];
  // Only "Remove" can name several where the property takes one.
  const limit = single && value.operation !== 'remove' ? 1 : 128;
  const rows = limit === 1 ? [entry] : [...ids, entry];
  const canAdd = !!entry && validIdentityIds(rows);
  const invalidEntry = !!entry && !canAdd;
  const entryErrorId = useId();

  usePendingRuleField(!!entry);
  function addRelation() {
    if (!canAdd) return;
    change({ ...value, value: rows });
    setEntry('');
  }

  const missing = value.kind === 'person' ? ids.filter((id) => !users.some((user) => user.person_id === id)) : [];

  useEffect(() => {
    if (value.kind === 'person') void fetchUsers();
  }, [value.kind, fetchUsers]);
  return (
    <>
      {!definition && (
        <Select
          label={t('databaseAutomation.operator')}
          allowClear={false}
          value={value.operation || 'replace'}
          options={(['replace', 'add', 'remove'] as const).map((id) => ({
            id,
            name: t(id === 'add' ? 'databaseAutomation.addToList' : `databaseAutomation.kinds.${id}`),
          }))}
          change={([op]) => change({ ...value, operation: op as PropertyValue['operation'] })}
        />
      )}
      {limit === 1 && ids.length > 1 && (
        <p tabIndex={-1} aria-invalid role='alert' className='text-xs text-text-error'>
          {t('databaseAutomation.takesOne')}
        </p>
      )}
      {value.kind === 'person' ? (
        <>
          {missing.map((id) => (
            <div key={id}>
              {id}
              <Button
                type='button'
                variant='ghost'
                onClick={() => change({ ...value, value: ids.filter((person) => person !== id) })}
              >
                {t('databaseAutomation.removePerson')}
              </Button>
            </div>
          ))}
          <Select
            label={t('databaseAutomation.people')}
            multiple
            value={ids.filter((id) => !missing.includes(id))}
            options={users.map((u) => ({ id: u.person_id, name: u.name || u.email }))}
            change={(selected) => {
              const added = selected.filter((id) => !ids.includes(id));

              change({ ...value, value: limit === 1 && added.length ? added : [...missing, ...selected] });
            }}
          />
        </>
      ) : linked ? (
        // The empty field at the end adds a row.
        (ids.length < limit ? [...ids, ''] : ids).map((id, i) => (
          <div key={i}>
            <RowPicker
              workspace={workspace}
              database={linked}
              required={!!id}
              value={id}
              change={(row) => {
                const rows = [...ids.slice(0, i), row, ...ids.slice(i + 1)];

                if (validIdentityIds(rows)) change({ ...value, value: rows });
              }}
            />
            {id && (
              <Button
                variant='ghost'
                type='button'
                onClick={() => change({ ...value, value: ids.filter((v) => v !== id) })}
              >
                {t('databaseAutomation.removeRelation')}
              </Button>
            )}
          </div>
        ))
      ) : (
        <>
          <ul>
            {ids.map((id) => (
              <li key={id}>
                {id}
                <Button
                  variant='ghost'
                  type='button'
                  onClick={() => change({ ...value, value: ids.filter((v) => v !== id) })}
                >
                  {t('databaseAutomation.removeRelation')}
                </Button>
              </li>
            ))}
          </ul>
          <label>
            {t('databaseAutomation.rowId')}
            <Input
              value={entry}
              data-unfinished={!!entry || undefined}
              aria-invalid={invalidEntry}
              aria-describedby={invalidEntry ? entryErrorId : undefined}
              variant={invalidEntry ? 'destructive' : 'default'}
              onChange={(e) => setEntry(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                e.preventDefault();
                addRelation();
              }}
            />
          </label>
          {invalidEntry && (
            <p className='text-xs text-text-error' id={entryErrorId}>
              {t('databaseAutomation.invalidRelationRow')}
            </p>
          )}
          <Button variant='outline' type='button' disabled={!canAdd} onClick={addRelation}>
            {t('databaseAutomation.addRelation')}
          </Button>
        </>
      )}
    </>
  );
}

function FormulaFields({
  operators,
  expressionFields,
  value,
  fields,
  previous,
  change,
}: {
  expressionFields?: RuleField[];
  value: NonNullable<ReturnType<typeof formula>>;
  fields: RuleField[];
  previous: RuleAction[];
  change: (f: NonNullable<ReturnType<typeof formula>>) => void;
  operators: (typeof arithmetic)[number][];
}) {
  const { t } = useTranslation();

  return (
    <fieldset className='flex flex-col gap-2 border-l border-border-primary pl-2'>
      <Select
        label={t('databaseAutomation.operator')}
        value={value.operator}
        options={operators.map((id) => ({ id, name: t(`databaseAutomation.kinds.${id}`, { defaultValue: id }) }))}
        change={([op]) => {
          if (!operators.includes(op as typeof value.operator)) return;
          // Switching between date math and arithmetic needs a different left operand.
          const changedLeftType =
            ['number', 'date_time', 'event_time'].includes(value.left.kind) &&
            (value.operator === 'add_days') !== (op === 'add_days');

          change({
            ...value,
            operator: op as typeof value.operator,
            ...(changedLeftType && { left: op === 'add_days' ? { kind: 'event_time' } : { kind: 'number', value: 0 } }),
          });
        }}
      />
      {(['left', 'right'] as const).map((side) => (
        <fieldset key={side}>
          <legend>{t(side === 'left' ? 'databaseAutomation.firstOperand' : 'databaseAutomation.secondOperand')}</legend>
          <SourceValue
            expressionFields={expressionFields}
            value={value[side]}
            literals={side === 'left' && value.operator === 'add_days' ? ['date_time', 'event_time'] : ['number']}
            whole={side === 'right' && value.operator === 'add_days'}
            fields={fields}
            previous={previous}
            change={(v) => change({ ...value, [side]: v })}
          />
        </fieldset>
      ))}
    </fieldset>
  );
}

function TargetFields({
  sourceDatabase,
  hasRow,
  expressionFields,
  workspace,
  action,
  change,
  fields,
  previous,
  extended,
}: {
  workspace: string;
  action: RuleAction;
  change: (a: RuleAction) => void;
  fields: RuleField[];
  previous: RuleAction[];
  sourceDatabase: string;
  hasRow: boolean;
  extended: boolean;
  expressionFields?: RuleField[];
}) {
  const { t } = useTranslation();
  const relationNames = extended ? relationVariables(previous, fields, action.database_id) : [];
  const schema = useDestinationSchema(workspace, action.database_id);
  const { dbs, fields: target } = schema;
  const steps = compatibleCreateSteps(previous, action.database_id);
  const access = useSharedList(
    action.database_id ? ['access', workspace, action.database_id] : undefined,
    async () => ({ items: [await getObjectPermission(workspace, action.database_id!, Types.Database)] }),
    true
  );
  const readOutline = useContext(AppOutlineReaderContext);
  const isWidgetView = (id: string) => isWidgetViewInOutline(readOutline?.(), id);

  function selectDatabase(id: string) {
    if (id === action.database_id) return;
    if (action.type === 'create_row') {
      const database = dbs.find((db) => db.database_id === id);

      change({
        ...action,
        database_id: id,
        view_id: (database && getDatabasePrimaryView(database, isWidgetView)?.view_id) || '',
        properties: [],
      });
      return;
    }

    // Row IDs and filters refer to the old database. Choosing a different database must not reuse them.
    const trigger = hasRow && id === sourceDatabase;
    const [created] = compatibleCreateSteps(previous, id);

    change({
      ...action,
      database_id: id,
      properties: [],
      row: trigger
        ? { type: 'trigger' }
        : created !== undefined
        ? { type: 'step', action_index: created }
        : { type: 'id', row_id: '' },
    });
  }

  const chosen = dbs.find((d) => d.database_id === action.database_id);
  // The view of a dashboard widget goes away with the widget.
  const views = (chosen?.views ?? []).filter(
    (v) =>
      isQueryableDatabaseView(v) && (v.view_id === action.view_id || !(v.dashboard_owner || isWidgetView(v.view_id)))
  );
  const properties = target.map((f) => ({
    id: f.id,
    name: f.name,
    type: f.field_type_id as FieldType,
    options: f.type_option?.content?.options,
    database_id: f.type_option?.database_id,
    single: takesOne(f.field_type_id, f.type_option),
  }));
  const props = action.properties || [];
  // What is typed in the block of a property stays there when a block above is removed.
  const [blocks, setBlocks] = useState(() => Array.from({ length: maxAssignments }, (_, i) => i));
  const assigned = new Set(props.map((p) => p.field_id));
  const writable = target.filter((field) => valueKinds(field.field_type_id).length);

  const report = useContext(BulkTargets);
  const matching = action.row?.type === 'matching' ? action.row.conditions : undefined;
  const everyRow = matching?.length === 0;
  const name = chosen
    ? databaseName(chosen) || t('untitled')
    : sourceDatabase === action.database_id
    ? t('grid.relation.thisDatabase')
    : '';
  const labels = everyRow ? props.map((prop) => target.find((f) => f.id === prop.field_id)?.name) : [];
  const impact = name && labels.length && labels.every(Boolean) ? [name, ...labels].join(' · ') : '';
  // The list holds every property of the database, so what is missing in it was deleted.
  const misfit = target.length > 0 && !fitsTarget(action, properties, previous, fields);

  useLayoutEffect(() => {
    if (!report || !(impact || misfit)) return;
    report((prev) => new Map(prev).set(action, misfit ? '' : impact));
    return () =>
      report((prev) => {
        const next = new Map(prev);

        next.delete(action);
        return next;
      });
  }, [action, impact, misfit, report]);

  return (
    <>
      <DatabasePicker
        schema={schema}
        value={action.database_id || ''}
        change={selectDatabase}
        error={access.items?.[0]?.can_write === false ? t('databaseAutomation.targetReadOnly') : undefined}
      />
      {action.type === 'create_row' ? (
        <Select
          label={t('databaseAutomation.view')}
          value={action.view_id || ''}
          options={views.map((v) => ({ id: v.view_id, name: v.name || t('untitled') }))}
          loading={schema.loading}
          change={([view_id]) => change({ ...action, view_id })}
        />
      ) : (
        <>
          <Select
            label={t('databaseAutomation.targetRow')}
            value={(action.database_id && action.row?.type) || ''}
            options={[
              ...(hasRow && action.database_id === sourceDatabase ? ['trigger'] : []),
              'id',
              'matching',
              ...(relationNames.length ? ['variable'] : []),
              ...(steps.length ? ['step'] : []),
            ].map((id) => ({
              id,
              name: t(`databaseAutomation.kinds.${id}`, { defaultValue: id }),
            }))}
            change={([type]) =>
              change({
                ...action,
                row:
                  type === 'variable'
                    ? { type, name: relationNames[0] }
                    : type === 'matching'
                    ? { type, conditions: [] }
                    : type === 'trigger'
                    ? { type }
                    : type === 'step'
                    ? { type, action_index: steps[0] }
                    : { type: 'id', row_id: '' },
              })
            }
          />
          {action.row?.type === 'variable' && (
            <Select
              label={t('databaseAutomation.variableName')}
              value={action.row.name}
              options={relationNames.map((name) => ({ id: name, name }))}
              change={([name]) => change({ ...action, row: { type: 'variable', name } })}
            />
          )}
          {matching && (
            <ConditionFields
              source={false}
              fields={properties}
              conditions={matching}
              change={(edit) => change({ ...action, row: { type: 'matching', conditions: edit(matching) } })}
            />
          )}
          {everyRow && (
            <p className='break-words rounded-300 bg-fill-warning-light px-2 py-1.5 text-sm text-text-warning-on-fill'>
              {[t('databaseAutomation.everyRow'), impact].filter(Boolean).join(' · ')}
            </p>
          )}
          {action.row?.type === 'id' && (
            <RowPicker
              key={action.database_id}
              workspace={workspace}
              database={action.database_id || ''}
              required
              value={action.row.row_id}
              change={(row_id) => change({ ...action, row: { type: 'id', row_id } })}
            />
          )}
          {action.row?.type === 'step' && (
            <Select
              label={t('databaseAutomation.stepResult')}
              allowClear={false}
              value={steps.includes(action.row.action_index) ? String(action.row.action_index) : ''}
              options={steps.map((i) => ({ id: String(i), name: t('databaseAutomation.step', { n: i + 1 }) }))}
              change={([i]) => change({ ...action, row: { type: 'step', action_index: Number(i) } })}
            />
          )}
        </>
      )}
      {schema.fieldsErr && <ListError retry={schema.retryFields} />}
      {props.map((p, i) => {
        const f = target.find((f) => f.id === p.field_id);
        const write = (field_id: string, value: PropertyValue) =>
          change({ ...action, properties: props.map((q, n) => (n === i ? { field_id, value } : q)) });

        return (
          <fieldset className='flex flex-col gap-2' key={blocks[i]}>
            <Select
              label={t('databaseAutomation.property')}
              value={p.field_id}
              options={writable.filter((field) => field.id === p.field_id || !assigned.has(field.id))}
              loading={schema.fieldsLoading}
              change={([id]) =>
                write(id, initialValue(valueKinds(target.find((f) => f.id === id)?.field_type_id)[0] || 'text'))
              }
            />
            {f && (
              <SourceValue
                key={f.id}
                extended={extended}
                expressionFields={expressionFields}
                fields={fields}
                previous={previous}
                value={p.value}
                literals={valueKinds(f.field_type_id as FieldType)}
                options={f.type_option?.content?.options}
                name={f.name}
                linked={f.type_option?.database_id}
                single={takesOne(f.field_type_id, f.type_option)}
                format={Number(f.type_option?.format)}
                change={(v) => write(p.field_id, v)}
              />
            )}
            <Button
              variant='ghost'
              type='button'
              onClick={() => {
                setBlocks([...blocks.filter((_, n) => n !== i), Math.max(...blocks) + 1]);
                change({ ...action, properties: props.filter((_, n) => n !== i) });
              }}
            >
              {t('databaseAutomation.removeProperty')}
            </Button>
          </fieldset>
        );
      })}
      <Button
        variant='outline'
        type='button'
        disabled={!action.database_id || props.length >= maxAssignments}
        onClick={() =>
          change({ ...action, properties: [...props, { field_id: '', value: { kind: 'text', value: '' } }] })
        }
      >
        {t('databaseAutomation.addProperty')}
      </Button>
    </>
  );
}

function VariableName({
  name,
  previous,
  change,
}: {
  name: string;
  previous: RuleAction[];
  change: (name: string) => void;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const error = !name
    ? undefined
    : !validVariableName(name)
    ? t('databaseAutomation.invalidVariableName')
    : previous.some((a) => a.type === 'define_variable' && a.name === name)
    ? t('databaseAutomation.repeatedVariableName')
    : undefined;

  return (
    <>
      <label>
        {t('databaseAutomation.variableName')}
        <Input
          required
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          variant={error ? 'destructive' : 'default'}
          value={name}
          onChange={(e) => change(e.target.value)}
        />
      </label>
      {error && (
        <p id={errorId} className='text-xs text-text-error'>
          {error}
        </p>
      )}
    </>
  );
}

export function WorkflowFields({
  schemaFields,
  sourceDatabase,
  workspace,
  action,
  change,
  fields,
  previous,
  extended,
  webhookHeaders,
  webhookReceipts,
  scheduled,
  hasRow,
  expressionFields,
}: {
  schemaFields: RuleField[];
  sourceDatabase: string;
  workspace: string;
  action: RuleAction;
  change: (a: RuleAction) => void;
  fields: RuleField[];
  previous: RuleAction[];
  extended: boolean;
  webhookHeaders: boolean;
  webhookReceipts: boolean;
  scheduled: boolean;
  hasRow: boolean;
  expressionFields?: RuleField[];
}) {
  const { t } = useTranslation();
  const { users, loading, fetchUsers } = useMentionableUsers();
  const connection = action.connection_id;
  const provider = ['connected_email', 'addressed_email', 'member_addressed_email'].includes(action.type)
    ? 'gmail'
    : action.type;
  const endpoints = useSharedList(
    ['webhook', 'webhook_properties'].includes(action.type) ? ['webhooks', workspace] : undefined,
    async (signal) => ({ items: await ownWebhooks(workspace, signal) })
  );
  const endpoint = endpoints.items?.find((e) => e.id === action.endpoint_id);
  const connections = useSharedList(
    ['slack', 'gmail'].includes(provider) ? ['connections', workspace] : undefined,
    async (signal) => ({ items: await listConnections(workspace, signal) })
  );
  const accounts = {
    options: (connections.items ?? [])
      .filter((c) => c.provider === provider && c.status === 'active')
      .map((c) => ({ id: c.id, name: connectionName(c) || c.id })),
    loading: connections.loading,
  };
  const channels = useSharedList(
    action.type === 'slack' && connection ? ['channels', workspace, connection] : undefined,
    async (signal) => ({
      items: await collectDestinations(signal, async (cursor) => {
        const p = await queryIntegration<{ channels: Item[]; response_metadata?: { next_cursor?: string } }>(
          workspace,
          connection!,
          'conversations.list',
          { limit: '200', exclude_archived: 'true', ...(cursor ? { cursor } : {}) },
          signal
        );

        return { items: p.channels, next_cursor: p.response_metadata?.next_cursor };
      }),
    })
  );

  useEffect(() => {
    if (action.type === 'email') void fetchUsers();
  }, [action.type, fetchUsers]);
  if (action.type === 'create_row' || action.type === 'edit_row')
    return (
      <TargetFields
        {...{ workspace, sourceDatabase, hasRow, action, change, fields, previous, extended, expressionFields }}
      />
    );
  if (action.type === 'define_variable')
    return (
      <>
        <VariableName name={action.name || ''} previous={previous} change={(name) => change({ ...action, name })} />
        <SourceValue
          value={action.value || { kind: 'text', value: '' }}
          fields={fields}
          previous={previous}
          definition
          expressionFields={expressionFields}
          optionContext={{ workspace, source: sourceDatabase, fields: schemaFields }}
          literals={[
            'text',
            'number',
            'checkbox',
            'date_time',
            'event_time',
            'person',
            'single_select',
            'multi_select',
            'relation',
          ]}
          change={(value) => change({ ...action, value })}
        />
      </>
    );
  return (
    <>
      {['webhook', 'webhook_properties'].includes(action.type) && (
        <>
          <Select
            label={t('databaseAutomation.endpoint')}
            value={action.endpoint_id || ''}
            options={(endpoints.items ?? []).filter((e) => !e.disabled || e === endpoint)}
            loading={endpoints.loading}
            error={endpoint?.disabled ? t('databaseAutomation.endpointOff') : undefined}
            change={([endpoint_id]) => change({ ...action, endpoint_id })}
          />
          {endpoints.failed && <ListError retry={endpoints.reload} />}
        </>
      )}
      {['webhook', 'webhook_properties'].includes(action.type) && (
        <EndpointControls
          key={action.type}
          allowHeaders={webhookHeaders}
          receipts={webhookReceipts}
          selectedEndpoint={endpoints.loading || endpoint?.disabled ? undefined : endpoint}
          refresh={endpoints.reload}
          workspace={workspace}
          selected={action.endpoint_id}
          onChange={(endpoint_id) => {
            change({ ...action, endpoint_id });
            endpoints.reload();
          }}
        />
      )}
      {action.type === 'webhook_properties' && (
        <Select
          multiple
          label={t('databaseAutomation.webhookProperties')}
          options={fields
            .filter(
              (f) =>
                (f.type >= 0 && f.type <= FieldType.Formula && hasStoredValue(f)) || action.property_ids?.includes(f.id)
            )
            .map(({ id, name }) => ({ id, name }))}
          error={
            fields.some((f) => !hasStoredValue(f) && action.property_ids?.includes(f.id))
              ? t('databaseAutomation.reasons.definition_invalid')
              : undefined
          }
          value={action.property_ids ?? []}
          change={(property_ids) => change({ ...action, property_ids })}
        />
      )}
      {action.type === 'slack' && (
        <ConnectAccount
          workspace={workspace}
          connected={(connection_id) => {
            const again = connection_id === connection;

            change({ ...action, connection_id, channel_id: again ? action.channel_id : '' });
            connections.reload();
            // The same account can see its channels again.
            if (again) channels.reload();
          }}
        />
      )}
      {action.type === 'slack' && (
        <>
          <Select
            {...accounts}
            label={t('databaseAutomation.connection')}
            value={action.connection_id || ''}
            change={([connection_id]) => change({ ...action, connection_id, channel_id: '' })}
          />
          {connections.failed && <ListError retry={connections.reload} />}
          <Select
            label={t('databaseAutomation.channel')}
            value={action.channel_id || ''}
            options={channels.items ?? []}
            loading={channels.loading}
            change={([channel_id]) => change({ ...action, channel_id })}
          />
          {channels.failed && <ListError retry={channels.reload} />}
        </>
      )}
      {['connected_email', 'addressed_email', 'member_addressed_email'].includes(action.type) && (
        <>
          <Select
            {...accounts}
            label={t('databaseAutomation.gmail')}
            value={action.connection_id || ''}
            change={([connection_id]) => change({ ...action, connection_id })}
          />
          {connections.failed && <ListError retry={connections.reload} />}
          <ConnectAccount
            key={action.type}
            provider='gmail'
            workspace={workspace}
            connected={(connection_id) => {
              change({ ...action, connection_id });
              connections.reload();
            }}
          />
          {action.type === 'member_addressed_email' && (
            <MemberEmailFields {...{ action, change, fields, previous, scheduled, hasRow }} />
          )}
          {action.type !== 'member_addressed_email' &&
            (action.type === 'addressed_email' ? (['to', 'cc', 'bcc'] as const) : (['to'] as const)).map((group) => {
              const values = action[group] ?? [];
              const label =
                action.type === 'addressed_email' ? t(`databaseAutomation.${group}`) : t('databaseAutomation.recipient');

              return (
                <div key={group}>
                  {values.map((value, i) => (
                    <div key={i}>
                      <TextFields
                        allowRich={false}
                        label={label}
                        error={
                          recipientFits(action, group, value)
                            ? undefined
                            : t('databaseAutomation.reasons.invalid_email_recipient')
                        }
                        value={recipientText(value)}
                        fields={fields}
                        previous={previous}
                        change={(next) => change({ ...action, [group]: values.map((v, n) => (i === n ? next : v)) })}
                      />
                      <Button
                        type='button'
                        variant='ghost'
                        onClick={() => change({ ...action, [group]: values.filter((_, n) => i !== n) })}
                      >
                        {t('databaseAutomation.removeRecipient')}
                      </Button>
                    </div>
                  ))}
                  {(action.to?.length ?? 0) + (action.cc?.length ?? 0) + (action.bcc?.length ?? 0) < 10 && (
                    <Button
                      type='button'
                      variant='outline'
                      onClick={() => change({ ...action, [group]: [...values, ''] })}
                    >
                      {action.type === 'addressed_email'
                        ? t('databaseAutomation.addAddress', { group: label })
                        : t('databaseAutomation.addRecipient')}
                    </Button>
                  )}
                </div>
              );
            })}
          {action.type === 'addressed_email' &&
            (['reply_to', 'sender_name'] as const).map((key) => (
              <TextFields
                allowRich={key === 'sender_name'}
                kind={key === 'sender_name' ? key : undefined}
                key={key}
                label={t(`databaseAutomation.${key}`)}
                error={
                  key === 'reply_to' && action.reply_to && !recipientFits(action, key, action.reply_to)
                    ? t('databaseAutomation.reasons.invalid_email_recipient')
                    : undefined
                }
                value={recipientText(action[key])}
                previous={previous}
                fields={fields}
                change={(value) => change({ ...action, [key]: value || undefined })}
              />
            ))}
          <TextFields
            kind='subject'
            label={t('databaseAutomation.subject')}
            value={action.subject}
            fields={fields}
            previous={previous}
            change={(subject) => change({ ...action, subject })}
          />
        </>
      )}
      {action.type === 'email' && (
        <>
          <Select
            label={t('databaseAutomation.people')}
            value={action.recipient_id || ''}
            options={users.map((u) => ({ id: u.person_id, name: u.name || u.email }))}
            loading={loading}
            change={([recipient_id]) => change({ ...action, recipient_id })}
          />
          <TextFields
            kind='subject'
            label={t('databaseAutomation.subject')}
            value={action.subject}
            fields={fields}
            previous={previous}
            change={(subject) => change({ ...action, subject })}
          />
        </>
      )}
      <TextFields
        multiline
        allowRich={action.type.endsWith('email')}
        kind={action.type === 'slack' ? 'slack' : undefined}
        label={t('databaseAutomation.outboundMessage')}
        value={action.message}
        fields={fields}
        previous={previous}
        change={(message) => change({ ...action, message })}
      />
    </>
  );
}
