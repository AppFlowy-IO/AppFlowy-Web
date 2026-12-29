import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType, useDatabaseFields, useSelectFieldOptions } from '@/application/database-yjs';
import { parseSelectOptionTypeOptions } from '@/application/database-yjs/fields/select-option/parse';
import {
  ruleApi,
  type PropertyValue,
  type TargetDatabase,
} from '@/application/services/js-services/http/automation-api';
import { Button } from '@/components/ui/button';

import type { RuleField } from './model';
import { ListError, Select } from './Select';
import { useSharedList } from './useSharedList';

/** A database is called like its page. Its views have names of their own. */
export const databaseName = (database?: TargetDatabase) =>
  (database?.views.find((view) => view.is_container) ?? database?.views[0])?.name;

export function useDestinationSchema(workspace: string, database?: string) {
  const { t } = useTranslation();
  const {
    items: dbs = [],
    more = false,
    loading: pending,
    failed: err,
    next,
  } = useSharedList<TargetDatabase>(['databases', workspace], async (signal, read) => {
    const page = await ruleApi.databases(workspace, read.length, signal);

    return { items: [...read, ...page.databases], more: page.has_more && page.databases.length > 0 };
  });
  const fields = useSharedList(
    database ? ['fields', workspace, database] : undefined,
    async (signal) => ({ items: await ruleApi.fields(workspace, database!, signal) }),
    true
  );
  // The saved database can be on a later page.
  const searching = more && !pending && !err && !!database && !dbs.some((db) => db.database_id === database);

  useEffect(() => {
    if (searching) next();
  }, [searching, next]);

  return {
    dbs,
    fields: (fields.items ?? []).map((field) => ({ ...field, name: field.name || t('untitled') })),
    more,
    loading: pending || searching,
    fieldsLoading: fields.loading,
    err,
    fieldsErr: fields.failed,
    loadMore: () => {
      if (more) next();
    },
    retry: next,
    retryFields: fields.next,
  };
}

export function DatabasePicker({
  schema,
  value,
  change,
  source,
  error,
}: {
  schema: ReturnType<typeof useDestinationSchema>;
  value: string;
  change: (id: string) => void;
  source?: string;
  error?: string;
}) {
  const { t } = useTranslation();
  const options = schema.dbs.map((d) => ({ id: d.database_id, name: databaseName(d) || t('untitled') }));

  if (source && !options.some((d) => d.id === source))
    options.unshift({ id: source, name: t('grid.relation.thisDatabase') });
  return (
    <>
      <Select
        label={t('databaseAutomation.targetDatabase')}
        value={value}
        options={options}
        loading={schema.loading}
        error={error}
        change={([id]) => change(id)}
      />
      {schema.more && (
        <Button type='button' variant='ghost' onClick={schema.loadMore}>
          {t('databaseAutomation.more')}
        </Button>
      )}
      {schema.err && <ListError retry={schema.retry} />}
    </>
  );
}

/** Only stable option IDs are stored. A catalog choice is local to this edit and never rewrites the saved value. */
export function VariableSelectOptions({
  workspace,
  source,
  fields,
  value,
  change,
}: {
  workspace: string;
  source: string;
  fields: RuleField[];
  value: PropertyValue;
  change: (value: PropertyValue) => void;
}) {
  const { t } = useTranslation();
  const [database, chooseDatabase] = useState('');
  const [property, chooseProperty] = useState('');
  const local = database === source;
  const schema = useDestinationSchema(workspace, database && !local ? database : undefined);
  const sourceOptions = useSelectFieldOptions(local ? property : '');
  const type = value.kind === 'single_select' ? FieldType.SingleSelect : FieldType.MultiSelect;
  const properties: { id: string; name: string }[] = local
    ? fields.filter((field) => field.type === type)
    : schema.fields.filter((field) => field.field_type_id === type);
  const selected = properties.find((field) => field.id === property);
  const options = !selected
    ? []
    : local
    ? sourceOptions
    : schema.fields.find((field) => field.id === property)?.type_option?.content?.options ?? [];
  const multi = type === FieldType.MultiSelect;
  const saved = Array.isArray(value.value)
    ? value.value
    : typeof value.value === 'string' && value.value
    ? [value.value]
    : [];
  // The property of the saved options is not stored. Those of this database are found without it.
  const own = useDatabaseFields();
  const named = [
    ...options,
    ...fields.flatMap(({ id }) => {
      const field = own?.get(id);

      return (field && parseSelectOptionTypeOptions(field).options) || [];
    }),
  ];
  const names = saved.map((id) => named.find((o) => o.id === id)?.name || t('databaseAutomation.savedChoice'));

  return (
    <>
      <DatabasePicker
        schema={schema}
        source={source}
        value={database}
        change={(id) => {
          chooseDatabase(id);
          chooseProperty('');
        }}
      />
      {database && (
        <Select
          label={t('databaseAutomation.property')}
          value={selected?.id ?? ''}
          options={properties}
          change={([id]) => chooseProperty(id)}
        />
      )}
      {schema.fieldsErr && <ListError retry={schema.retryFields} />}
      {value.kind === 'multi_select_delta' && (
        <Select
          label={t('databaseAutomation.operator')}
          value={value.operation || 'replace'}
          options={(['replace', 'add', 'remove'] as const).map((id) => ({
            id,
            name: t(id === 'add' ? 'databaseAutomation.addToList' : `databaseAutomation.kinds.${id}`),
          }))}
          change={([operation]) =>
            change(
              operation === 'add' || operation === 'remove'
                ? { ...value, operation }
                : { kind: 'multi_select', value: saved }
            )
          }
        />
      )}
      {saved.length > 0 && (
        <output aria-label={t('databaseAutomation.value')}>{Array.from(new Set(names)).join(', ')}</output>
      )}
      {selected && (
        <Select
          label={t('databaseAutomation.option')}
          value={multi ? saved : saved[0] || ''}
          multiple={multi}
          options={options}
          change={(ids) => change({ ...value, value: multi ? ids : ids[0] || '' })}
        />
      )}
    </>
  );
}
