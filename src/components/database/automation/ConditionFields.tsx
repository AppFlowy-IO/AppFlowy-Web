import { useContext, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { v4 as uuid } from 'uuid';

import { FieldType, useDatabaseFields } from '@/application/database-yjs';
import {
  createDetachedFilter,
  DetachedFilterStoreContext,
  isDetachedFilterCurrent,
  parseDetachedFilter,
  updateDetachedFilters,
} from '@/application/database-yjs/dispatch/detached-filters';
import { DatabaseConditionsContext } from '@/components/database/components/conditions/context';
import { FilterChip } from '@/components/database/components/filters/Filter';
import {
  checkboxFilterConditions,
  checklistFilterConditions,
  multiSelectFilterConditions,
  numberFilterConditions,
  singleSelectFilterConditions,
  textFilterConditions,
} from '@/components/database/components/filters/filter-conditions';
import { useNumberFilterDraft } from '@/components/database/components/filters/hooks/useNumberFilterDraft';
import { RAW_INTERPOLATION } from '@/components/mcp/rawInterpolation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

import { completeCondition, hasDeletedOption, hasStoredValue, RuleField } from './model';
import { RuleZone, shownDays, storedDays } from './rule-zone';
import { Item, Select } from './Select';

type Condition = Record<string, unknown>;
type Field = RuleField & { options?: Item[] };
type Props = {
  conditions: unknown[];
  fields: Field[];
  source: boolean;
  /** Gets a function, because a typed text comes later than the changes that were made after it. */
  change: (edit: (conditions: unknown[]) => unknown[]) => void;
};
const object = (value: unknown): value is Condition => !!value && typeof value === 'object' && !Array.isArray(value);

function targetOperators(type: FieldType) {
  switch (type) {
    case FieldType.RichText:
    case FieldType.URL:
      return textFilterConditions;
    case FieldType.Number:
      return numberFilterConditions;
    case FieldType.SingleSelect:
      return singleSelectFilterConditions;
    case FieldType.MultiSelect:
      return multiSelectFilterConditions;
    case FieldType.Checkbox:
      return checkboxFilterConditions;
    case FieldType.Checklist:
      return checklistFilterConditions;
    default:
      return undefined;
  }
}

function TargetCondition({ node, field, change }: { node: Condition; field: Field; change: (c: Condition) => void }) {
  const { t } = useTranslation();
  const stale = Number(node.ty) !== field.type;
  const op = Number(node.condition);
  const options = targetOperators(field.type)?.(t) || [];
  const select = field.type === FieldType.SingleSelect || field.type === FieldType.MultiSelect;
  const noValue =
    stale || field.type === FieldType.Checkbox || field.type === FieldType.Checklist || (select ? op >= 4 : op >= 6);
  const content = String(node.content ?? '');
  const write = (content: string) => change({ ...node, content });
  const number = useNumberFilterDraft({ value: content, updateValue: write, percentAsFraction: true });

  return (
    <>
      <Select
        label={field.name}
        value={stale ? '' : String(op)}
        options={options.map((o) => ({ id: String(o.value), name: o.text }))}
        change={([selected]) => change({ ...node, ty: field.type, condition: Number(selected), content: '' })}
      />
      {!noValue &&
        (select ? (
          <Select
            label={t('databaseAutomation.value')}
            multiple
            value={String(node.content || '')
              .split(',')
              .filter(Boolean)}
            options={field.options || []}
            change={(ids) => change({ ...node, content: ids.join(',') })}
          />
        ) : (
          <label>
            {t('databaseAutomation.value')}
            {field.type === FieldType.Number ? (
              <Input {...number} />
            ) : (
              <Input value={content} onChange={(e) => write(e.target.value)} />
            )}
          </label>
        ))}
    </>
  );
}

function SourceCondition({
  node,
  change,
  remove,
}: {
  node: Condition;
  change: (edit: (node: Condition) => unknown) => void;
  remove: () => void;
}) {
  const schema = useDatabaseFields();
  const zone = useContext(RuleZone);
  const [open, setOpen] = useState<string>();
  const { t } = useTranslation();
  const show = (node: Condition) =>
    !schema || isDetachedFilterCurrent(node, schema)
      ? shownDays(node, zone)
      : // The operator and the value of the old type mean nothing for the new one.
        createDetachedFilter(String(node.field_id), schema, String(node.id));
  const shown = show(node);
  const parsed = schema && shown && parseDetachedFilter(shown, schema);

  if (!schema || !shown || !parsed) return <span>{t('databaseAutomation.unavailableCondition')}</span>;
  return (
    <DetachedFilterStoreContext.Provider
      value={{
        addFilter: () => undefined,
        updateFilter: (params) =>
          change((now) => {
            const filter = show(now);

            return filter ? storedDays(updateDetachedFilters([filter], schema, params)[0], zone) : now;
          }),
        removeFilter: remove,
      }}
    >
      <DatabaseConditionsContext.Provider
        value={{
          expanded: true,
          toggleExpanded: () => undefined,
          setExpanded: () => undefined,
          isAdvancedMode: false,
          setAdvancedMode: () => undefined,
          openFilterId: open,
          setOpenFilterId: setOpen,
        }}
      >
        <FilterChip filter={parsed} />
      </DatabaseConditionsContext.Provider>
      {hasDeletedOption(shown, schema) && (
        <span className='text-xs text-text-secondary'>{t('databaseAutomation.savedChoice')}</span>
      )}
    </DetachedFilterStoreContext.Provider>
  );
}

export function ConditionFields({ conditions, fields, source, change }: Props) {
  const { t } = useTranslation();
  const schema = useDatabaseFields();
  const zone = useContext(RuleZone);
  const [choice, setChoice] = useState('');
  const errorId = useId();
  const offered = fields.filter((f) =>
    source ? schema && hasStoredValue(f) && createDetachedFilter(f.id, schema, 'candidate') : targetOperators(f.type)
  );
  const selected = offered.find((f) => f.id === choice);
  const create = () =>
    selected
      ? source && schema
        ? storedDays(createDetachedFilter(selected.id, schema), zone)
        : {
            id: uuid(),
            filter_type: 2,
            ty: selected.type,
            field_id: selected.id,
            condition: targetOperators(selected.type)?.(t)[0]?.value ?? 0,
            content: '',
          }
      : undefined;

  return (
    <div className='flex flex-col gap-2'>
      {conditions.map((node, i) => {
        const id = object(node) && typeof node.id === 'string' ? node.id : undefined;
        const same = (other: unknown, n: number) => (id ? object(other) && other.id === id : n === i);
        const put = (edit: (node: Condition) => unknown) =>
          change((now) => now.map((old, n) => (object(old) && same(old, n) ? edit(old) : old)));
        const remove = () => change((now) => now.filter((other, n) => !same(other, n)));
        const group = object(node) && Array.isArray(node.children) && [0, 1].includes(Number(node.filter_type));
        const filled = group && object(node) && (node.children as unknown[]).length > 0;
        // A group with conditions is not marked itself: the mark is at the condition in it.
        const unfinished = source && !!schema && !filled && !completeCondition(node, schema);
        const field = object(node) ? fields.find((f) => f.id === node.field_id) : undefined;
        const stale = object(node) && field && field.type !== Number(node.ty);

        return (
          <fieldset
            key={id ?? i}
            tabIndex={unfinished ? -1 : undefined}
            aria-invalid={unfinished || undefined}
            aria-label={unfinished ? field?.name : undefined}
            aria-describedby={unfinished || stale ? errorId + i : undefined}
            className={cn(
              'flex flex-col gap-2 rounded-300 border border-border-primary p-2',
              unfinished && 'border-border-error-thick'
            )}
          >
            {stale ? (
              <p id={errorId + i} tabIndex={-1} aria-invalid className='text-xs text-text-error'>
                {t('databaseAutomation.propertyTypeChanged', { name: field.name, ...RAW_INTERPOLATION })}
              </p>
            ) : (
              unfinished && (
                <p id={errorId + i} className='text-xs text-text-error'>
                  {t(`databaseAutomation.${field?.type === FieldType.Time ? 'wholeNumber' : 'unfinishedCondition'}`)}
                </p>
              )
            )}
            {group && object(node) ? (
              <>
                <Select
                  label={t('databaseAutomation.group')}
                  value={String(node.filter_type)}
                  options={[
                    { id: '0', name: t('databaseAutomation.all') },
                    { id: '1', name: t('databaseAutomation.any') },
                  ]}
                  change={([v]) => put((group) => ({ ...group, filter_type: Number(v) }))}
                />
                <ConditionFields
                  conditions={node.children as unknown[]}
                  fields={fields}
                  source={source}
                  change={(edit) => put((group) => ({ ...group, children: edit(group.children as unknown[]) }))}
                />
              </>
            ) : object(node) && source ? (
              <SourceCondition node={node} change={put} remove={remove} />
            ) : object(node) && field && targetOperators(field.type) ? (
              <TargetCondition node={node} field={field} change={(c) => put(() => c)} />
            ) : (
              <span>{t('databaseAutomation.unavailableCondition')}</span>
            )}
            <Button variant='ghost' size='sm' type='button' onClick={remove}>
              {t('databaseAutomation.removeCondition')}
            </Button>
          </fieldset>
        );
      })}
      <Select
        label={t('databaseAutomation.conditionField')}
        value={selected?.id ?? ''}
        options={offered}
        change={([id]) => setChoice(id)}
      />
      <div className='flex gap-2'>
        <Button
          type='button'
          size='sm'
          variant='outline'
          disabled={!selected}
          onClick={() => {
            const node = create();

            if (node) change((now) => [...now, node]);
          }}
        >
          {t('databaseAutomation.addCondition')}
        </Button>
        <Button
          type='button'
          size='sm'
          variant='outline'
          disabled={!selected}
          onClick={() => {
            const node = create();

            if (node) change((now) => [...now, { id: uuid(), filter_type: 1, children: [node] }]);
          }}
        >
          {t('databaseAutomation.addGroup')}
        </Button>
      </div>
    </div>
  );
}
