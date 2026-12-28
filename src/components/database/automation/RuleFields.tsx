import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  FieldType,
  useFieldSelector,
  useSelectFieldOptions,
  useDatabaseContext,
  useDatabaseViewsSelector,
} from '@/application/database-yjs';
import { parseNumberTypeOptions } from '@/application/database-yjs/fields/number/parse';
import { useLastingViewId } from '@/application/database-yjs/lasting-view';
import type { PropertyValue, RuleAction, RuleTrigger } from '@/application/services/js-services/http/automation-api';
import { YjsDatabaseKey } from '@/application/types';
import { loadDatabaseDisplayView } from '@/application/view-utils';
import { useMentionableUsers } from '@/components/database/components/cell/person/useMentionableUsers';
import { RAW_INTERPOLATION } from '@/components/mcp/rawInterpolation';
import { Button } from '@/components/ui/button';
import { TextareaAutosize } from '@/components/ui/textarea-autosize';

import { WebhookPolicyNotice } from './DestinationSettings';
import {
  canBeWatched,
  Capabilities,
  changeActionType,
  includesDeletion,
  initialValue,
  isWebhookAction,
  maxMessageLength,
  maxRowTriggers,
  maxWatchedFields,
  repeatedEvent,
  RuleField,
  validMessage,
  valueKinds,
} from './model';
import { PropertyEditedFields } from './PropertyEditedFields';
import { RichActionContext } from './RichActionText';
import { Select } from './Select';
import { TextFields } from './TextFields';
import { SourceValue, WorkflowFields } from './WorkflowFields';

import type { WebhookPolicy } from './useAutomationCapabilities';
import type { ReactNode } from 'react';

const selectClass =
  'min-h-8 w-full min-w-0 rounded-300 border border-border-primary bg-surface-primary px-2 py-1 text-sm text-text-primary';
const selected = (element: HTMLSelectElement) => Array.from(element.selectedOptions, (opt) => opt.value);

function Choice({
  label,
  value,
  saved,
  onChange,
  children,
}: {
  label: string;
  value: string;
  /** Whether the value is a saved choice that is not offered any more. */
  saved?: boolean;
  onChange: (values: string[]) => void;
  children: ReactNode;
}) {
  return (
    <label className='flex flex-col gap-1 text-sm text-text-secondary'>
      {label}
      <select
        aria-label={label}
        className={selectClass}
        data-saved-choice={saved || undefined}
        value={value}
        onChange={(e) => onChange(selected(e.currentTarget))}
      >
        {children}
      </select>
    </label>
  );
}

export function TriggerFields({
  trigger,
  fields,
  caps,
  onChange,
}: {
  trigger: RuleTrigger;
  fields: RuleField[];
  caps: Capabilities;
  onChange: (trigger: RuleTrigger) => void;
}) {
  const { t } = useTranslation();
  const options = useSelectFieldOptions(trigger.field_id || '');
  const watched = fields.filter((f) => trigger.field_ids?.includes(f.id));

  return (
    <>
      <Choice
        label={t('databaseAutomation.trigger')}
        value={trigger.type}
        onChange={([type]) =>
          onChange(
            type === 'row_events'
              ? {
                  type,
                  match: 'any',
                  triggers: [
                    {
                      type:
                        caps.triggers.find((t) => !['manual', 'scheduled', 'row_events', 'button'].includes(t)) ||
                        'row_created',
                    },
                  ],
                }
              : { type }
          )
        }
      >
        {caps.triggers.map((type) => (
          <option key={type} value={type}>
            {t(`databaseAutomation.kinds.${type}`, { defaultValue: type })}
          </option>
        ))}
      </Choice>
      {trigger.type === 'button' && (
        <Choice
          label={t('databaseAutomation.buttonProperty')}
          value={trigger.field_id || ''}
          onChange={([field_id]) => onChange({ type: 'button', field_id })}
        >
          <option value=''>{t('databaseAutomation.chooseProperty')}</option>
          {fields
            .filter((f) => f.type === FieldType.Button)
            .map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
        </Choice>
      )}
      {new Set(trigger.field_ids).size > maxWatchedFields && (
        <p role='alert' className='text-text-error'>
          {t('databaseAutomation.tooManyWatched')}
        </p>
      )}
      {caps.triggers.includes('row_events') &&
        !['row_events', 'manual', 'scheduled', 'button'].includes(trigger.type) && (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='self-start'
            onClick={() => {
              const other = caps.triggers.find(
                (type) => ![trigger.type, 'row_events', 'manual', 'scheduled', 'button'].includes(type)
              );

              onChange({ type: 'row_events', match: 'any', triggers: [trigger, { type: other ?? trigger.type }] });
            }}
          >
            {t('databaseAutomation.addTrigger')}
          </Button>
        )}
      {trigger.type === 'row_events' && <EventGroup {...{ trigger, fields, caps, onChange }} />}
      {trigger.type === 'property_edited' && (
        <PropertyEditedFields trigger={trigger} fields={fields} choices={options} change={onChange} />
      )}
      {trigger.type === 'status_set_to' && (
        <>
          <Choice
            label={t('databaseAutomation.property')}
            value={trigger.field_id || ''}
            onChange={([id]) => onChange({ type: trigger.type, field_id: id })}
          >
            <option value=''>{t('databaseAutomation.chooseProperty')}</option>
            {fields
              .filter((f) => f.type === FieldType.SingleSelect)
              .map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
          </Choice>
          <Choice
            label={t('databaseAutomation.option')}
            value={trigger.option_id || ''}
            onChange={([id]) => onChange({ ...trigger, option_id: id })}
          >
            <option value=''>{t('databaseAutomation.chooseOption')}</option>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </Choice>
        </>
      )}
      {['row_updated', 'row_created_or_updated'].includes(trigger.type) && (
        <Select
          multiple
          size={3}
          label={t('databaseAutomation.watchFields')}
          value={trigger.field_ids || []}
          options={fields.filter((f) => canBeWatched(f) || watched.includes(f))}
          error={watched.every(canBeWatched) ? undefined : t('databaseAutomation.reasons.definition_invalid')}
          change={(ids) => onChange({ type: trigger.type, field_ids: ids })}
        />
      )}
    </>
  );
}

/** The names in the sidebar. The database keeps the names that its views were created with. */
function useViewNames(pageId: string) {
  const { loadViewMeta } = useDatabaseContext();
  const [names, setNames] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;

    if (pageId && loadViewMeta)
      void loadDatabaseDisplayView(pageId, loadViewMeta)
        .then((page) => {
          const views = page ? [page, ...(page.children ?? [])] : [];

          if (active) setNames(Object.fromEntries(views.map((view) => [view.view_id, view.name])));
        })
        .catch(() => {
          // Somebody without access to the page sees the names of the database.
        });
    return () => {
      active = false;
    };
  }, [pageId, loadViewMeta]);
  return names;
}

function EventGroup({
  trigger,
  fields,
  caps,
  onChange,
}: {
  trigger: RuleTrigger;
  fields: RuleField[];
  caps: Capabilities;
  onChange: (v: RuleTrigger) => void;
}) {
  const { t } = useTranslation();
  const { databasePageId } = useDatabaseContext();
  // The hidden view of a dashboard widget is deleted together with the widget.
  const pageId = useLastingViewId()(databasePageId || '');
  const { viewIds, childViews } = useDatabaseViewsSelector(pageId);
  const names = useViewNames(pageId);
  const children = trigger.triggers || [];
  const hasDeletion = includesDeletion(trigger);
  const events = [
    ...caps.triggers.filter(
      (id) => !['row_events', 'manual', 'scheduled', 'button'].includes(id) && !(trigger.view_id && id === 'row_deleted')
    ),
    ...(caps.propertyEdited ? ['property_edited'] : []),
  ];

  return (
    <fieldset className='flex flex-col gap-2'>
      {children.length > 1 && (
        <Choice
          label={t('databaseAutomation.group')}
          value={trigger.match || 'any'}
          onChange={([v]) => onChange({ ...trigger, match: v === 'all' ? 'all' : 'any' })}
        >
          <option value='any'>{t('databaseAutomation.any')}</option>
          <option value='all'>{t('databaseAutomation.all')}</option>
        </Choice>
      )}
      <Choice
        label={t('databaseAutomation.view')}
        value={trigger.view_id || ''}
        onChange={([view_id]) => onChange({ ...trigger, view_id: view_id || undefined })}
      >
        <option value=''>{t('databaseAutomation.entireDatabase')}</option>
        {trigger.view_id && !viewIds.includes(trigger.view_id) && (
          <option value={trigger.view_id}>{t('databaseAutomation.savedChoice')}</option>
        )}
        {viewIds.map((id, i) => (
          <option key={id} value={id} disabled={hasDeletion}>
            {names[id] || childViews[i]?.get(YjsDatabaseKey.name) || t('untitled')}
          </option>
        ))}
      </Choice>
      {children.map((child, i) => (
        <div key={i}>
          <TriggerFields
            trigger={child}
            fields={fields}
            caps={{ ...caps, triggers: events }}
            onChange={(v) => onChange({ ...trigger, triggers: children.map((c, n) => (i === n ? v : c)) })}
          />
          <Button
            variant='ghost'
            size='sm'
            type='button'
            disabled={children.length < 2}
            onClick={() => onChange({ ...trigger, triggers: children.filter((_, n) => i !== n) })}
          >
            {t('databaseAutomation.removeTrigger')}
          </Button>
        </div>
      ))}
      {repeatedEvent(children) && (
        <p role='alert' className='text-text-error'>
          {t('databaseAutomation.repeatedTrigger')}
        </p>
      )}
      <Button
        variant='outline'
        type='button'
        disabled={children.length >= maxRowTriggers || !events.length}
        onClick={() => onChange({ ...trigger, triggers: [...children, { type: events[0] }] })}
      >
        {t('databaseAutomation.addTrigger')}
      </Button>
    </fieldset>
  );
}

function NotifyFields({
  action,
  fields,
  hasRow,
  scheduled,
  extended,
  previous,
  change,
}: {
  action: RuleAction;
  fields: RuleField[];
  hasRow: boolean;
  scheduled: boolean;
  extended: boolean;
  previous: RuleAction[];
  change: (a: RuleAction) => void;
}) {
  const { t } = useTranslation();
  const errorId = useId();
  const error = validMessage(action.message_template ?? action.message)
    ? undefined
    : t('databaseAutomation.invalidButtonText', { max: maxMessageLength });
  const { users, fetchUsers, loading } = useMentionableUsers();

  useEffect(() => {
    void fetchUsers();
  }, [fetchUsers]);
  return (
    <>
      {!scheduled && (
        <label className='flex items-center gap-2'>
          <input
            type='checkbox'
            checked={!!action.notify_actor}
            onChange={(e) => change({ ...action, notify_actor: e.target.checked })}
          />
          {t('databaseAutomation.notifyActor')}
        </label>
      )}
      {users.length || action.user_ids?.length ? (
        <Select
          multiple
          size={3}
          label={t('databaseAutomation.people')}
          value={action.user_ids || []}
          options={[
            ...(action.user_ids || [])
              .filter((id) => !users.some((p) => p.person_id === id))
              .map((id) => ({ id, name: id })),
            ...users.map((p) => ({ id: p.person_id, name: p.name || p.email })),
          ]}
          change={(user_ids) => change({ ...action, user_ids })}
        />
      ) : (
        <p className='text-xs text-text-secondary' role='status'>
          {t(loading ? 'databaseAutomation.loading' : 'databaseAutomation.noAvailableMembers')}
        </p>
      )}
      {hasRow ? (
        <Select
          multiple
          size={3}
          label={t('databaseAutomation.peopleFields')}
          value={action.person_field_ids || []}
          options={fields.filter((f) =>
            [FieldType.Person, FieldType.CreatedBy, FieldType.LastEditedBy].includes(f.type)
          )}
          change={(person_field_ids) => change({ ...action, person_field_ids })}
        />
      ) : (
        action.person_field_ids?.map((id) => (
          <div key={id}>
            <span role='alert' className='text-text-error'>
              {t('databaseAutomation.recipientNeedsRow', {
                name: fields.find((field) => field.id === id)?.name ?? id,
                ...RAW_INTERPOLATION,
              })}
            </span>
            <Button
              type='button'
              variant='ghost'
              onClick={() => change({ ...action, person_field_ids: action.person_field_ids?.filter((v) => v !== id) })}
            >
              {t('databaseAutomation.removeProperty')}
            </Button>
          </div>
        ))
      )}
      {extended ? (
        <TextFields
          multiline
          label={t('databaseAutomation.message')}
          fields={hasRow ? fields : []}
          previous={previous}
          error={error}
          value={action.message_template ?? action.message}
          change={(value) => {
            const next = { ...action };

            delete next.message_template;
            delete next.message;
            if (typeof value === 'string') {
              if (value) next.message = value;
            } else {
              next.message_template = value;
            }

            change(next);
          }}
        />
      ) : (
        <label className='flex min-w-0 flex-col gap-1'>
          {t('databaseAutomation.message')}
          <TextareaAutosize
            minRows={4}
            maxRows={12}
            aria-label={t('databaseAutomation.message')}
            aria-invalid={!!error}
            aria-describedby={error ? errorId : undefined}
            variant={error ? 'destructive' : 'default'}
            className='w-full py-2'
            value={typeof action.message === 'string' ? action.message : ''}
            onChange={(e) => change({ ...action, message: e.target.value })}
          />
        </label>
      )}
      {!extended && error && (
        <p id={errorId} className='text-xs text-text-error'>
          {error}
        </p>
      )}
    </>
  );
}

function PropertyFields({
  expressionFields,
  extended,
  previous,
  action,
  fields,
  change,
}: {
  action: RuleAction;
  fields: RuleField[];
  change: (a: RuleAction) => void;
  extended: boolean;
  expressionFields?: RuleField[];
  previous: RuleAction[];
}) {
  const { t } = useTranslation();
  const options = useSelectFieldOptions(action.field_id || '');
  const stored = useFieldSelector(action.field_id || '')?.field;
  const field = fields.find((f) => f.id === action.field_id);
  const kinds = valueKinds(field?.type);
  const current = action.value;
  const set = (value: PropertyValue) => change({ ...action, value });
  const choices = fields.filter(
    (f) => valueKinds(f.type).length && (extended || ![FieldType.Person, FieldType.Relation].includes(f.type))
  );
  const saved = !!action.field_id && !choices.some((f) => f.id === action.field_id);

  return (
    <>
      <Choice
        label={t('databaseAutomation.property')}
        value={action.field_id || ''}
        saved={saved}
        onChange={([id]) => {
          const kind = valueKinds(fields.find((f) => f.id === id)?.type)[0];

          change({ type: 'set_property', field_id: id, value: initialValue(kind || 'text') });
        }}
      >
        <option value=''>{t('databaseAutomation.chooseProperty')}</option>
        {saved && <option value={action.field_id}>{t('databaseAutomation.savedChoice')}</option>}
        {choices.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </Choice>
      {field && current && (
        <SourceValue
          key={field.id}
          fields={fields}
          previous={previous}
          literals={kinds}
          options={options}
          name={field.name}
          linked={field.database_id}
          single={field.single}
          format={stored && parseNumberTypeOptions(stored).format}
          value={current}
          change={set}
          expressionFields={expressionFields}
          extended={extended}
        />
      )}
    </>
  );
}

export function ActionFields({
  workspace,
  sourceDatabase,
  previous,
  action,
  fields,
  deleted,
  expressionRow,
  scheduled,
  caps,
  webhookPolicy,
  change,
}: {
  action: RuleAction;
  fields: RuleField[];
  deleted: boolean;
  sourceDatabase: string;
  expressionRow: boolean;
  scheduled: boolean;
  caps: Capabilities;
  webhookPolicy: WebhookPolicy;
  workspace: string;
  previous: RuleAction[];
  change: (a: RuleAction) => void;
}) {
  const { t } = useTranslation();
  const webhooksAllowed = webhookPolicy.state === 'allowed';

  const unavailable = (type: string) =>
    (deleted && type === 'set_property') || (!webhooksAllowed && isWebhookAction(type));

  return (
    <RichActionContext.Provider
      value={{ workspace, rich: caps.richActionText, related: caps.relatedFormulaInputs, deleted }}
    >
      <Choice
        label={t('databaseAutomation.action')}
        value={action.type}
        onChange={([type]) => change(changeActionType(action, type, scheduled))}
      >
        {caps.actions
          .filter((a) => a === action.type || !unavailable(a))
          .map((a) => (
            <option key={a} value={a} disabled={unavailable(a)}>
              {t(`databaseAutomation.kinds.${a}`, { defaultValue: a })}
            </option>
          ))}
      </Choice>
      {action.type === 'notify' ? (
        <NotifyFields
          scheduled={scheduled}
          action={action}
          fields={fields}
          hasRow={expressionRow}
          change={change}
          previous={previous}
          extended={caps.actions.includes('define_variable')}
        />
      ) : action.type === 'set_property' ? (
        <PropertyFields
          expressionFields={caps.formulaExpression ? (expressionRow ? fields : []) : undefined}
          action={action}
          fields={fields}
          change={change}
          previous={previous}
          extended={caps.actions.includes('define_variable')}
        />
      ) : webhooksAllowed || !isWebhookAction(action.type) ? (
        <WorkflowFields
          scheduled={scheduled}
          hasRow={expressionRow}
          schemaFields={fields}
          expressionFields={caps.formulaExpression ? (expressionRow ? fields : []) : undefined}
          webhookHeaders={caps.webhookHeaders}
          webhookReceipts={caps.webhookReceipts}
          {...{ workspace, sourceDatabase, action, previous, change }}
          fields={expressionRow ? fields : []}
          extended={caps.actions.includes('define_variable')}
        />
      ) : webhookPolicy.state === 'loading' ? (
        <p className='text-text-secondary'>{t('databaseAutomation.loading')}</p>
      ) : (
        <WebhookPolicyNotice policy={webhookPolicy} />
      )}
    </RichActionContext.Provider>
  );
}
