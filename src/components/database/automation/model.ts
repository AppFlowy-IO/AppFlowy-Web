import { formatInTimeZone } from 'date-fns-tz';
import { NIL, validate as isUuid } from 'uuid';

import { FieldType } from '@/application/database-yjs/database.type';
import { type DetachedFilter, isDetachedFilterCurrent } from '@/application/database-yjs/dispatch/detached-filters';
import { isEndDateCondition } from '@/application/database-yjs/fields/date/relativeDate';
import { formulaReadsSourceRow } from '@/application/database-yjs/fields/formula/ast';
import { parseFormula } from '@/application/database-yjs/fields/formula/parser';
import { findFormulaPropCalls } from '@/application/database-yjs/fields/formula/prop-calls';
import { NumberFilterCondition } from '@/application/database-yjs/fields/number/number.type';
import { parseNumberInput } from '@/application/database-yjs/fields/number/parse';
import type { PersonTypeOption } from '@/application/database-yjs/fields/person/person.type';
import { RelationLimit } from '@/application/database-yjs/fields/relation/relation.type';
import { parseSelectOptionTypeOptions } from '@/application/database-yjs/fields/select-option/parse';
import { SelectOptionFilterCondition } from '@/application/database-yjs/fields/select-option/select_option.type';
import { createVirtualFilters, hasEffectiveFilters, withoutDeletedOptions } from '@/application/database-yjs/filter';
import type { ServerInfo } from '@/application/services/js-services/http/auth-api';
import { isMemberRecipient } from '@/application/services/js-services/http/automation-api';
import type {
  AutomationText,
  DatabaseRule,
  EmailRecipient,
  Formula,
  PropertyValue,
  RuleAction,
  RuleDefinition,
  RuleSchedule,
  RuleTrigger,
  TextPart,
} from '@/application/services/js-services/http/automation-api';
import { type YDatabaseFields, YjsDatabaseKey } from '@/application/types';
import { isSameUserUid } from '@/application/user-uid';

import { propertyOperand, supportsPropertyEvent, validPropertyEvent } from './property-trigger';
import { literalOptionsFit, selectVariableConstants, optionIdsFit } from './select-variable';

export const triggerTypes = [
  'row_created',
  'row_updated',
  'row_deleted',
  'row_created_or_updated',
  'status_set_to',
  'row_events',
  'manual',
  'scheduled',
  'button',
];
export const actionTypes = [
  'notify',
  'set_property',
  'create_row',
  'edit_row',
  'define_variable',
  'email',
  'connected_email',
  'addressed_email',
  'member_addressed_email',
  'slack',
  'webhook',
  'webhook_properties',
];

export function isWebhookAction(type: string) {
  return type === 'webhook' || type === 'webhook_properties';
}

const propertyKinds = ['text', 'number', 'checkbox', 'date_time', 'event_time', 'single_select', 'multi_select'];

export function ruleCapabilities(info?: ServerInfo) {
  const triggers = triggerTypes.filter(
    (type) =>
      info?.database_automation_triggers?.includes(type) &&
      (type !== 'button' || info.database_automation_scope_features?.includes('row_scoped_v1'))
  );
  const actions = actionTypes.filter(
    (type) =>
      info?.database_automation_actions?.includes(type) &&
      (type !== 'webhook_properties' || info?.database_automation_webhook_features?.includes('selected_properties_v1'))
  );

  return {
    enabled: info?.enable_database_automations === true && triggers.length > 0 && actions.length > 0,
    buttonInteractions: info?.database_automation_scope_features?.includes('button_interactions_v1') === true,
    rowScoped: info?.database_automation_scope_features?.includes('row_scoped_v1') === true,
    triggers,
    actions,
    webhookReceipts: info?.database_automation_webhook_features?.includes('endpoint_receipts_v1') === true,
    webhookHeaders: info?.database_automation_webhook_features?.includes('headers_v1') === true,
    workspaceWebhookPolicy: info?.database_automation_webhook_features?.includes('workspace_policy_v1') === true,
    richActionText: info?.database_automation_value_features?.includes('rich_action_text_v1') === true,
    relatedFormulaInputs: info?.database_automation_value_features?.includes('formula_related_inputs_v1') === true,
    formulaExpression: info?.database_automation_value_features?.includes('formula_expression_v1') === true,
    propertyEdited: info?.database_automation_trigger_features?.includes('property_edited_v1') === true,
    customRecurrence: info?.database_automation_schedule_features?.includes('custom_recurrence_v1') === true,
  };
}

export type Capabilities = ReturnType<typeof ruleCapabilities>;
/** `database_id` is the database whose rows a Relation links to, as far as it is known. */
export type RuleField = {
  id: string;
  name: string;
  type: FieldType;
  database_id?: string;
  /** Whether a cell takes one person or linked row at most. */
  single?: boolean;
};

/** Reads `RuleField.single` from the settings of a property as the server does. */
export function takesOne(type?: FieldType, option?: { content?: unknown; source_limit?: unknown }) {
  if (type === FieldType.Relation) return Number(option?.source_limit) === RelationLimit.OneOnly;
  if (type !== FieldType.Person) return false;
  try {
    return (JSON.parse(String(option?.content)) as PersonTypeOption | null)?.is_single_select === true;
  } catch {
    return false;
  }
}

export function valueKinds(type?: FieldType): string[] {
  switch (type) {
    case FieldType.RichText:
      return ['text'];
    case FieldType.Number:
      return ['number'];
    case FieldType.Checkbox:
      return ['checkbox'];
    case FieldType.DateTime:
      return ['event_time', 'date_time'];
    case FieldType.SingleSelect:
      return ['single_select'];
    case FieldType.Person:
      return ['person'];
    case FieldType.Relation:
      return ['relation'];
    case FieldType.MultiSelect:
      return ['multi_select'];
    default:
      return [];
  }
}

/** The kinds that a value can have, or undefined if the form cannot tell. The server checks the exact
 * result of a shared expression against the live schema. */
export function resultKinds(value: PropertyValue, previous: RuleAction[], fields: RuleField[]): string[] | undefined {
  switch (value.kind) {
    case 'field': {
      const field = fields.find((f) => f.id === value.field_id);

      return field && valueKinds(field.type);
    }

    case 'variable': {
      const step = previous.findIndex((a) => a.type === 'define_variable' && a.name === value.name);
      const defined = previous[step]?.value;

      return defined && resultKinds(defined, previous.slice(0, step), fields);
    }

    case 'expression':
      return ['text', 'number', 'checkbox', 'date_time'];
    case 'formula':
      return [formula(value)?.operator === 'add_days' ? 'date_time' : 'number'];
    case 'event_time':
      return ['date_time'];
    case 'template':
      return ['text'];
    case 'multi_select_delta':
      return ['multi_select'];
    default:
      return [value.kind];
  }
}

export function workflowVariableChoices(
  actions: RuleAction[],
  fields: RuleField[],
  accepted?: string[],
  destinationOptions?: { id: string }[]
) {
  const outputs = new Map<string, string[]>();
  const selectConstants = selectVariableConstants(actions);

  actions.forEach(({ type, name, value }, step) => {
    if (type === 'define_variable' && name && value)
      outputs.set(name, resultKinds(value, actions.slice(0, step), fields) ?? []);
  });

  return [...outputs]
    .filter(
      ([name, kinds]) =>
        kinds.some((kind) => !accepted || accepted.includes(kind)) &&
        (!destinationOptions || optionIdsFit(selectConstants.get(name), destinationOptions))
    )
    .map(([name]) => ({ id: name, name }));
}

/** The database of the linked rows that a value holds. Rows with fixed IDs do not tell theirs. */
export function linkedDatabase(
  value: PropertyValue | undefined,
  previous: RuleAction[],
  fields: RuleField[]
): string | undefined {
  if (value?.kind === 'field') return fields.find((f) => f.id === value.field_id)?.database_id;
  if (value?.kind !== 'variable') return undefined;
  const step = previous.findIndex((a) => a.type === 'define_variable' && a.name === value.name);

  return step < 0 ? undefined : linkedDatabase(previous[step].value, previous.slice(0, step), fields);
}

/** Rows of an unknown database fit everywhere: only the server can tell. */
export const sameDatabase = (a?: string, b?: string) => !a || !b || a === b;

/** The variables that hold linked rows, only those of `database` if it is given. */
export function relationVariables(actions: RuleAction[], fields: RuleField[], database?: string) {
  const names = new Set<string>();

  for (const { type, name, value } of actions) {
    if (type !== 'define_variable' || !name || !value) continue;
    const relation =
      (value.kind === 'relation' && (value.operation ?? 'replace') === 'replace') ||
      (value.kind === 'field' && fields.some((f) => f.id === value.field_id && f.type === FieldType.Relation)) ||
      (value.kind === 'variable' && !!value.name && names.has(value.name));

    if (relation) names.add(name);
  }

  return [...names].filter((name) =>
    sameDatabase(database, linkedDatabase({ kind: 'variable', name }, actions, fields))
  );
}

export function initialValue(kind: string): PropertyValue {
  if (kind === 'event_time') return { kind };
  if (['multi_select', 'person', 'relation'].includes(kind)) return { kind, value: [] };
  if (kind === 'checkbox') return { kind, value: false };
  if (kind === 'number') return { kind };
  return { kind, value: '' };
}

export function newAction(type: string, scheduled = false): RuleAction {
  switch (type) {
    case 'notify':
      return { type, notify_actor: !scheduled };
    case 'set_property':
      return { type, field_id: '', value: { kind: 'text', value: '' } };
    case 'create_row':
      return { type, database_id: '', view_id: '', properties: [] };
    case 'edit_row':
      return { type, database_id: '', row: { type: 'trigger' }, properties: [] };
    case 'define_variable':
      return { type, name: '', value: { kind: 'text', value: '' } };
    case 'email':
      return { type, recipient_id: '', subject: '', message: '' };
    case 'member_addressed_email':
      return { type, connection_id: '', to: [{ type: 'address', value: '' }], subject: '', message: '' };
    case 'addressed_email':
    case 'connected_email':
      return { type, connection_id: '', to: [''], subject: '', message: '' };
    case 'webhook_properties':
      return { type, endpoint_id: '', property_ids: [], message: '' };
    case 'slack':
      return { type, connection_id: '', channel_id: '', message: '' };
    default:
      return { type, endpoint_id: '', message: '' };
  }
}

const gmailTypes = ['connected_email', 'addressed_email', 'member_addressed_email'];

/** A step of another kind starts empty, but one kind of Gmail step keeps from another all that it can hold. */
export function changeActionType(action: RuleAction, type: string, scheduled: boolean): RuleAction {
  const next = newAction(type, scheduled);

  if (!gmailTypes.includes(action.type) || !gmailTypes.includes(type)) return next;
  // Only one kind can write to members. In the others, an empty field asks for an address instead.
  const convert = (recipient: EmailRecipient): EmailRecipient => {
    if (!isMemberRecipient(recipient))
      return type === 'member_addressed_email' ? { type: 'address', value: recipient } : recipient;
    return recipient.type === 'address' ? recipient.value : '';
  };

  const { connection_id, to, cc, bcc, reply_to, sender_name, subject, message } = action;
  const kept = { ...next, connection_id, to: to?.map(convert), subject, message };

  if (type === 'connected_email') return kept;
  return {
    ...kept,
    cc: cc?.map(convert),
    bcc: bcc?.map(convert),
    reply_to: (reply_to && convert(reply_to)) || undefined,
    sender_name,
  };
}

export function newRule(caps: Capabilities): RuleDefinition {
  return {
    name: '',
    enabled: true,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    conditions: [],
    trigger: { type: caps.triggers[0] },
    actions: [newAction(caps.actions[0], caps.triggers[0] === 'scheduled')],
  };
}

const knownKeys = (obj: object, keys: string[]) => Object.keys(obj).every((key) => keys.includes(key));

function supportedTrigger(trigger: RuleTrigger, caps: Capabilities): boolean {
  if (!caps.triggers.includes(trigger.type)) return false;
  if (trigger.type === 'row_events')
    return (
      knownKeys(trigger, ['type', 'match', 'triggers', 'view_id']) &&
      Array.isArray(trigger.triggers) &&
      trigger.triggers.length > 0 &&
      trigger.triggers.every(
        (child) =>
          !!child &&
          typeof child === 'object' &&
          (child.type === 'property_edited'
            ? caps.propertyEdited &&
              knownKeys(child, ['type', 'field_id', 'ty', 'condition', 'content']) &&
              !!propertyOperand(child.ty, child.condition) &&
              typeof child.content === 'string'
            : !['row_events', 'manual', 'scheduled', 'button'].includes(child.type) && supportedTrigger(child, caps))
      )
    );
  if (trigger.type === 'button') return knownKeys(trigger, ['type', 'field_id']) && typeof trigger.field_id === 'string';
  const keys =
    trigger.type === 'status_set_to'
      ? ['type', 'field_id', 'option_id']
      : ['row_updated', 'row_created_or_updated'].includes(trigger.type)
      ? ['type', 'field_ids']
      : ['type'];

  return knownKeys(trigger, keys);
}

function knownText(text?: AutomationText, rich = false): boolean {
  if (text === undefined || typeof text === 'string') return true;
  return (
    !!text &&
    knownKeys(text, ['parts']) &&
    Array.isArray(text.parts) &&
    text.parts.every((p) => {
      if (!p || typeof p !== 'object') return false;
      switch (p.type) {
        case 'text':
          return knownKeys(p, ['type', 'value']);
        case 'expression':
          return rich && knownKeys(p, ['type', 'expression']) && typeof p.expression === 'string';
        case 'date':
          return rich && knownKeys(p, ['type', 'value']) && (p.value === undefined || typeof p.value === 'string');
        case 'page':
          return rich && knownKeys(p, ['type', 'view_id']) && typeof p.view_id === 'string';
        case 'person':
          return rich && knownKeys(p, ['type', 'user_id']) && typeof p.user_id === 'string';
        case 'group':
          return rich && knownKeys(p, ['type', 'group_id']) && typeof p.group_id === 'string';
        case 'field':
          return knownKeys(p, ['type', 'field_id']);
        case 'variable':
          return knownKeys(p, ['type', 'name']);
        case 'step_row_id':
          return knownKeys(p, ['type', 'action_index']);
        default:
          return false;
      }
    })
  );
}

export const arithmetic = ['add', 'subtract', 'multiply', 'divide', 'add_days'] as const;
export function formula(v?: PropertyValue): Formula | undefined {
  return v?.kind === 'formula' && v.value && typeof v.value === 'object' && 'operator' in v.value ? v.value : undefined;
}

/** The server saves a fixed number like 1.5, but then every run fails. */
function addsWholeDays({ operator, right }: Formula) {
  return operator !== 'add_days' || right.kind !== 'number' || Number.isInteger(right.value);
}

function knownValue(v: PropertyValue | undefined, expressions: boolean, rich = false): boolean {
  if (!v) return false;
  if (v.kind === 'expression')
    return expressions && knownKeys(v, ['kind', 'expression']) && typeof v.expression === 'string';
  if (v.kind === 'formula') {
    const f = formula(v);

    return (
      !!f &&
      knownKeys(v, ['kind', 'value']) &&
      knownKeys(f, ['operator', 'left', 'right']) &&
      arithmetic.includes(f.operator) &&
      knownValue(f.left, expressions, rich) &&
      knownValue(f.right, expressions, rich)
    );
  }

  if (v.kind === 'multi_select_delta')
    return (
      knownKeys(v, ['kind', 'value', 'operation']) &&
      (v.operation === 'add' || v.operation === 'remove') &&
      Array.isArray(v.value)
    );

  if (['person', 'relation'].includes(v.kind))
    return (
      knownKeys(v, ['kind', 'value', 'operation']) && ['replace', 'add', 'remove'].includes(v.operation || 'replace')
    );
  if (v.kind === 'field') return knownKeys(v, ['kind', 'field_id']);
  if (v.kind === 'variable') return knownKeys(v, ['kind', 'name']);
  if (v.kind === 'template') return knownKeys(v, ['kind', 'parts']) && knownText({ parts: v.parts || [] }, rich);
  return propertyKinds.includes(v.kind) && knownKeys(v, v.kind === 'event_time' ? ['kind'] : ['kind', 'value']);
}

function supportedAction(a: RuleAction, caps: Capabilities) {
  if (!caps.actions.includes(a.type)) return false;
  const keys: Record<string, string[]> = {
    notify: ['message', 'message_template', 'user_ids', 'person_field_ids', 'notify_actor'],
    set_property: ['field_id', 'value'],
    define_variable: ['name', 'value'],
    create_row: ['database_id', 'view_id', 'properties'],
    edit_row: ['database_id', 'row', 'properties'],
    email: ['recipient_id', 'subject', 'message'],
    member_addressed_email: ['connection_id', 'to', 'cc', 'bcc', 'reply_to', 'sender_name', 'subject', 'message'],
    addressed_email: ['connection_id', 'to', 'cc', 'bcc', 'reply_to', 'sender_name', 'subject', 'message'],
    connected_email: ['connection_id', 'to', 'subject', 'message'],
    slack: ['connection_id', 'channel_id', 'message'],
    webhook: ['endpoint_id', 'message'],
    webhook_properties: ['endpoint_id', 'message', 'property_ids'],
  };
  const recipient = (v: EmailRecipient) => {
    if (a.type !== 'member_addressed_email') return !isMemberRecipient(v) && knownText(v);
    if (!isMemberRecipient(v)) return false;
    switch (v.type) {
      case 'address':
        return knownKeys(v, ['type', 'value']) && v.value !== undefined && knownText(v.value);
      case 'actor':
        return knownKeys(v, ['type']);
      case 'workspace_user':
        return knownKeys(v, ['type', 'user_id']) && typeof v.user_id === 'string';
      case 'person_field':
        return knownKeys(v, ['type', 'field_id']) && typeof v.field_id === 'string';
      default:
        return false;
    }
  };

  const row = a.row;
  const rowKeys =
    row &&
    {
      id: ['type', 'row_id'],
      step: ['type', 'action_index'],
      trigger: ['type'],
      matching: ['type', 'conditions'],
      variable: ['type', 'name'],
    }[row.type];

  return (
    !!keys[a.type] &&
    knownKeys(a, ['type', ...keys[a.type]]) &&
    (!a.value || knownValue(a.value, caps.formulaExpression, caps.richActionText)) &&
    (!row || (!!rowKeys && knownKeys(row, rowKeys))) &&
    (row?.type !== 'variable' ||
      (caps.actions.includes('define_variable') && typeof row.name === 'string' && !!row.name)) &&
    (a.type !== 'notify' || a.message === undefined || typeof a.message === 'string') &&
    (a.value === undefined ||
      !['template', 'field', 'variable', 'formula', 'person', 'relation', 'multi_select_delta'].includes(a.value.kind) ||
      caps.actions.includes('define_variable')) &&
    (a.message_template === undefined ||
      (caps.actions.includes('define_variable') &&
        a.message === undefined &&
        knownText(a.message_template, caps.richActionText))) &&
    knownText(a.message, caps.richActionText && a.type.endsWith('email')) &&
    knownText(a.subject, caps.richActionText) &&
    [a.to, a.cc, a.bcc].every((group) => group === undefined || (Array.isArray(group) && group.every(recipient))) &&
    (a.reply_to === undefined || recipient(a.reply_to)) &&
    knownText(a.sender_name, caps.richActionText) &&
    (!a.properties ||
      a.properties.every(
        (p) =>
          knownKeys(p, ['field_id', 'value']) &&
          knownValue(p.value, caps.formulaExpression, caps.richActionText) &&
          (p.value.kind !== 'multi_select_delta' || caps.actions.includes('define_variable'))
      ))
  );
}

export function canEditRule(rule: RuleDefinition, caps: Capabilities) {
  return supportedTrigger(rule.trigger, caps) && rule.actions.every((action) => supportedAction(action, caps));
}

/** Whether a save makes the viewer the owner. For a Button that changes nothing: it uses the accounts of whoever clicks. */
export function changesOwner(rule: Pick<DatabaseRule, 'owner_uid' | 'trigger'>, viewerUid?: string) {
  const known = !!viewerUid && !!Number(rule.owner_uid);

  return known && rule.trigger.type !== 'button' && !isSameUserUid(rule.owner_uid, viewerUid);
}

export const isRecipientField = (field: RuleField) =>
  [FieldType.Person, FieldType.CreatedBy, FieldType.LastEditedBy].includes(field.type);

/** The app computes a rollup and a formula when it shows them, and a Button has no value. */
export const hasStoredValue = ({ type }: { type: FieldType }) =>
  ![FieldType.Rollup, FieldType.Formula, FieldType.Button].includes(type);

/** Only an edit of a cell starts an automation, not a time or a person that the app records itself. */
export const canBeWatched = (field: RuleField) =>
  hasStoredValue(field) &&
  ![FieldType.CreatedTime, FieldType.LastEditedTime, FieldType.CreatedBy, FieldType.LastEditedBy].includes(field.type);

const isReadable = (field: RuleField) => valueKinds(field.type).length > 0;

/** Older servers omit the scheduled rule's authoritative row requirement. */
export function scheduleRequiresSourceRow(rule: DatabaseRule) {
  if (rule.requires_source_row !== undefined) return rule.requires_source_row;
  return readsSourceRow(rule, true);
}

/** Whether conditions or actions read the row that started a run. In `doubt`, a formula that cannot be parsed here
 * does, too, and so does a notice to the person who started the run. */
export function readsSourceRow(rule: Pick<RuleDefinition, 'conditions' | 'actions'>, doubt = false) {
  if (rule.conditions.length) return true;

  const partReadsRow = (part: TextPart) =>
    part.type === 'field' ||
    (part.type === 'expression' && property({ kind: 'expression', expression: part.expression }));
  const text = (value?: AutomationText) => typeof value === 'object' && value?.parts?.some(partReadsRow);
  const recipient = (value?: EmailRecipient): boolean => {
    if (value === undefined) return false;
    if (!isMemberRecipient(value)) return !!text(value);
    return value.type === 'person_field' || (value.type === 'address' && !!text(value.value));
  };

  function property(value?: PropertyValue): boolean {
    switch (value?.kind) {
      case 'field':
        return true;
      case 'template':
        return !!value.parts?.some(partReadsRow);
      case 'formula': {
        const arithmetic = formula(value);

        return arithmetic ? property(arithmetic.left) || property(arithmetic.right) : doubt;
      }

      case 'expression':
        try {
          return formulaReadsSourceRow(parseFormula(value.expression || ''));
        } catch {
          return doubt;
        }

      default:
        return false;
    }
  }

  return rule.actions.some((action) => {
    switch (action.type) {
      case 'set_property':
      case 'webhook_properties':
        return true;
      case 'notify':
        return (doubt && action.notify_actor) || !!action.person_field_ids?.length || text(action.message_template);
      case 'define_variable':
        return property(action.value);
      case 'edit_row':
      case 'create_row':
        return action.row?.type === 'trigger' || action.properties?.some((assignment) => property(assignment.value));
      case 'member_addressed_email':
      case 'addressed_email':
      case 'connected_email':
        return (
          [...(action.to ?? []), ...(action.cc ?? []), ...(action.bcc ?? []), action.reply_to].some(recipient) ||
          text(action.sender_name) ||
          text(action.subject) ||
          text(action.message)
        );
      case 'email':
        return text(action.subject) || text(action.message);
      case 'slack':
      case 'webhook':
        return text(action.message);
      default:
        return doubt;
    }
  });
}

export function includesDeletion(trigger: RuleTrigger): boolean {
  return trigger.type === 'row_deleted' || !!trigger.triggers?.some((event) => event.type === 'row_deleted');
}

export function hasSourceRow(trigger: RuleTrigger, calendarHasRow: boolean) {
  return (trigger.type !== 'scheduled' || calendarHasRow) && !includesDeletion(trigger);
}

export function validRowId(id?: string) {
  return !!id && id !== NIL && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
}

export function compatibleCreateSteps(previous: RuleAction[], databaseId?: string) {
  return previous.flatMap((step, i) =>
    databaseId && step.type === 'create_row' && step.database_id === databaseId ? [i] : []
  );
}

export const maxRowTriggers = 8;
export const maxWatchedFields = 32;
export const maxAssignments = 64;
export const maxRuleNameLength = 200;
export const maxMessageLength = 500;

/** The server refuses to save a schedule that has no run left before its end. Like the server, count
 * the periods from the start date, begin a week on Monday and leave out a month without that day. */
export function hasEnded({ frequency, interval = 1, weekdays, starts_on, ends_on, local_time, timezone }: RuleSchedule) {
  if (!ends_on) return false;
  const now = formatInTimeZone(Date.now(), timezone, 'yyyy-MM-dd HH:mm:ss');
  const start = new Date(starts_on);
  const weekday = (day: Date) => day.getUTCDay() || 7;
  const chosen = weekdays?.length ? weekdays : [weekday(start)];

  for (const day = new Date(ends_on); day >= start; day.setUTCDate(day.getUTCDate() - 1)) {
    if (day.toISOString().slice(0, 10) + ' ' + local_time <= now) return true;
    const days = (day.getTime() - start.getTime()) / 86_400_000;
    const weeks = Math.floor((days + weekday(start) - 1) / 7);
    const months = (day.getUTCFullYear() - start.getUTCFullYear()) * 12 + day.getUTCMonth() - start.getUTCMonth();
    const sameDay = day.getUTCDate() === start.getUTCDate();
    const runs = {
      daily: days % interval === 0,
      weekly: weeks % interval === 0 && chosen.includes(weekday(day)),
      monthly: sameDay && months % interval === 0,
      yearly: sameDay && months % (12 * interval) === 0,
    };

    if (runs[frequency]) return false;
  }

  return true;
}

/** Mirror the server's group identity. The order of watched properties does not distinguish events. */
export function repeatedEvent(events: RuleTrigger[]) {
  const identities = events.map(({ type, field_id, ty, condition, content, option_id, field_ids }) =>
    JSON.stringify([type, field_id, ty, condition, content, option_id, [...new Set(field_ids)].sort()])
  );

  return new Set(identities).size !== events.length;
}

/** What stands between the dots of a mail address. */
const mailAtom = /^[^\s"(),:;<>@[\\\]]+$/;

/** The server reads an address more strictly. What this refuses, the server refuses, too. */
function isMailAddress(text: string) {
  const at = text.lastIndexOf('@');
  const name = text.slice(0, at);
  const domain = text.slice(at + 1);
  const isPlain = (part: string) => part.split('.').every((atom) => mailAtom.test(atom));

  return at > 0 && domain.includes('.') && isPlain(domain) && (name.startsWith('"') || isPlain(name));
}

/** What tells a recipient from others in every row, or undefined for an address from the row. */
function recipientKey(value: EmailRecipient) {
  if (isMemberRecipient(value) && value.type !== 'address') return JSON.stringify(value);
  const text = isMemberRecipient(value) ? value.value : value;

  if (typeof text !== 'string' && text.parts.some((part) => part.type !== 'text')) return undefined;
  return fixedText(text).trim().toLowerCase();
}

const mailGroups = ['to', 'cc', 'bcc'] as const;

/** Whether a mail can have this recipient: one address, and nobody who is in two of To, Cc and Bcc. */
export function recipientFits(
  action: RuleAction,
  group: (typeof mailGroups)[number] | 'reply_to',
  value: EmailRecipient
) {
  const key = recipientKey(value);

  if (!key) return true;
  if ((!isMemberRecipient(value) || value.type === 'address') && !isMailAddress(key)) return false;
  return (
    group === 'reply_to' ||
    !mailGroups.some((other) => other !== group && action[other]?.some((v) => recipientKey(v) === key))
  );
}

/** Whether the server can read what a condition on a number or a duration compares with. */
function hasReadableNumber({ ty, condition, content }: DetachedFilter) {
  const type = Number(ty) as FieldType;
  const text = String(content ?? '');

  if (Number(condition) >= NumberFilterCondition.NumberIsEmpty) return true;
  // It reads a duration without a value as 0, and does the same with 1.5.
  if (type === FieldType.Time) return /^(?:[+-]?\d{1,18})?$/.test(text);
  return type !== FieldType.Number || Number.isFinite(Number(text));
}

/** Whether a condition names an option that was deleted. No row has it, and no filter shows it. */
export function hasDeletedOption({ ty, field_id, condition, content }: DetachedFilter, schema: YDatabaseFields) {
  const field = schema.get(String(field_id));

  return (
    !!field &&
    [FieldType.SingleSelect, FieldType.MultiSelect].includes(Number(ty)) &&
    Number(condition) < SelectOptionFilterCondition.OptionIsEmpty &&
    String(content ?? '')
      .split(',')
      .some((id) => id.trim() && !withoutDeletedOptions(field, id))
  );
}

/** Whether the server accepts a condition on the row: it has its value, and a group is not empty. */
export function completeCondition(node: unknown, schema: YDatabaseFields): boolean {
  if (!node || typeof node !== 'object') return false;
  const filter = node as DetachedFilter;
  const type = Number(filter.ty) as FieldType;

  if (filter.filter_type === 0 || filter.filter_type === 1)
    return (
      Array.isArray(filter.children) &&
      filter.children.length > 0 &&
      filter.children.every((child) => completeCondition(child, schema))
    );
  // These have no end date, and the server refuses to compare one.
  if (
    (type === FieldType.CreatedTime || type === FieldType.LastEditedTime) &&
    isEndDateCondition(Number(filter.condition))
  )
    return false;
  return (
    isDetachedFilterCurrent(filter, schema) &&
    hasStoredValue({ type }) &&
    hasReadableNumber(filter) &&
    // The server takes a duration without a value, and an option that was deleted.
    (type === FieldType.Time || hasEffectiveFilters(createVirtualFilters([filter]), schema))
  );
}

type TargetProperty = RuleField & { options?: { id: string }[] };

/** Whether a value has the type of the property that it is written to, as far as the form can tell. */
function fitsType(value: PropertyValue, type: FieldType, previous: RuleAction[], fields: RuleField[]) {
  const kinds = resultKinds(value, previous, fields);

  return !kinds || kinds.some((kind) => valueKinds(type).includes(kind));
}

/** Whether a property takes a value: its type, the number of its entries and the database of its rows. */
function fitsProperty(value: PropertyValue, property: RuleField, previous: RuleAction[], fields: RuleField[]) {
  return (
    fitsType(value, property.type, previous, fields) &&
    !(property.single && value.operation !== 'remove' && Array.isArray(value.value) && value.value.length > 1) &&
    sameDatabase(property.database_id, linkedDatabase(value, previous, fields))
  );
}

/** An empty top-level selection is explicit only after confirmation. A blank clause or group
 * must never collapse a partial selection into a bulk update. With `properties`, those of the target
 * database, a clause on a property or option that it no longer has is not complete either. */
function completeTargetCondition(node: unknown, properties?: TargetProperty[]): boolean {
  if (!node || typeof node !== 'object') return false;
  const { filter_type, children, field_id, ty, condition, content } = node as Record<string, unknown>;

  if (filter_type === 0 || filter_type === 1)
    return (
      Array.isArray(children) &&
      children.length > 0 &&
      children.every((child) => completeTargetCondition(child, properties))
    );
  if (
    (filter_type ?? 2) !== 2 ||
    !field_id ||
    typeof field_id !== 'string' ||
    typeof ty !== 'number' ||
    typeof condition !== 'number'
  )
    return false;
  const property = properties?.find((p) => p.id === field_id);

  if (properties && property?.type !== ty) return false;
  if (ty === FieldType.Checklist) return condition === 0 || condition === 1;
  // This editor has no fields for other types. Such a condition came through the API, and the server checked it.
  if (!supportsPropertyEvent(ty)) return true;

  const operand = propertyOperand(ty, condition);

  if (operand === 'none') return true;
  if (!operand || typeof content !== 'string' || !content.trim()) return false;
  if (operand === 'number') return Number.isFinite(Number(content));
  if (operand !== 'options') return true;
  const ids = content.split(',').map((id) => id.trim());

  return ids.every(Boolean) && (!property || optionIdsFit({ kind: 'multi_select', value: ids }, property.options ?? []));
}

/** Whether the target database has the properties, options and linked rows that an action names. */
export function fitsTarget(
  action: RuleAction,
  properties: TargetProperty[],
  previous: RuleAction[],
  fields: RuleField[]
) {
  return (
    (action.properties ?? []).every(({ field_id, value }) => {
      const property = properties.find((p) => p.id === field_id);

      return (
        !!property &&
        isReadable(property) &&
        literalOptionsFit(value, property.options ?? []) &&
        fitsProperty(value, property, previous, fields)
      );
    }) &&
    (action.row?.type !== 'matching' || action.row.conditions.every((node) => completeTargetCondition(node, properties)))
  );
}

/** Cloud counts Unicode scalar values after trimming, including in metadata-only changes. */
export function validRuleName(name: string) {
  const trimmed = name.trim();

  return (
    !!trimmed && Array.from(trimmed).length <= maxRuleNameLength && !/[\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(trimmed)
  );
}

export const fixedText = (text: AutomationText) =>
  typeof text === 'string' ? text : text.parts.map((p) => (p.type === 'text' ? p.value : '')).join('');

/** Texts of an action for which the server has a limit of their own. */
export type LimitedText = 'subject' | 'sender_name' | 'slack';

/** Whether the server takes this much fixed text. It counts bytes, and characters in a message to Slack. */
export function fitsLength(text: AutomationText, kind?: LimitedText) {
  const fixed = fixedText(text);
  const bytes = kind === 'subject' ? 256 : kind === 'sender_name' ? 128 : 8192;

  return new Blob([fixed]).size <= bytes && (kind !== 'slack' || Array.from(fixed).length <= 3000);
}

/** The server's rules for the fixed text of a notification. What a row adds to it is checked when it is sent. */
export function validMessage(message: AutomationText = '') {
  const trimmed = fixedText(message).trim();

  return (
    Array.from(trimmed).length <= maxMessageLength &&
    !/[\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(trimmed.replace(/[\n\t]/g, ''))
  );
}

/** Mirror the server's rule for the name of a variable. */
export function validVariableName(name: string) {
  return /^[a-zA-Z0-9_]{1,64}$/.test(name);
}

export function validRule(
  rule: RuleDefinition,
  fields: RuleField[] = [],
  calendarHasRow = false,
  sourceDatabase?: string
) {
  return firstRuleIssue(rule, fields, calendarHasRow, sourceDatabase) === undefined;
}

/** Return the first invalid section or zero-based action index for navigation in the editor. */
export function firstRuleIssue(
  rule: RuleDefinition,
  fields: RuleField[] = [],
  calendarHasRow = false,
  sourceDatabase?: string,
  schema?: YDatabaseFields
) {
  // `fields` are the properties that a view lists. Only the schema tells that one was deleted.
  const usable = (id?: string, fits: (field: RuleField) => boolean = () => true) => {
    if (!id || (schema && !schema.get(id))) return false;
    const field = fields.find((f) => f.id === id);

    return !field || fits(field);
  };

  const hasOptions = (id: string | undefined, value: PropertyValue) => {
    const field = id && schema?.get(id);

    return !field || literalOptionsFit(value, parseSelectOptionTypeOptions(field).options ?? []);
  };

  if (
    rule.trigger.type === 'button' &&
    !fields.some((f) => f.type === FieldType.Button && f.id === rule.trigger.field_id)
  )
    return 'trigger';
  if (!validRuleName(rule.name)) return 'name';
  if (!rule.timezone.trim()) return 'timezone';
  if (rule.actions.length < 1 || rule.actions.length > 5) return 'actions';
  const validEvent = (tr: RuleTrigger) =>
    tr.type === 'row_updated' || tr.type === 'row_created_or_updated'
      ? new Set(tr.field_ids).size <= maxWatchedFields && (tr.field_ids ?? []).every((id) => usable(id, canBeWatched))
      : tr.type === 'property_edited'
      ? validPropertyEvent(tr) &&
        fields.some((f) => f.id === tr.field_id && f.type === tr.ty) &&
        (propertyOperand(tr.ty, tr.condition) !== 'options' ||
          hasOptions(tr.field_id, { kind: 'multi_select', value: tr.content?.split(',') }))
      : tr.type !== 'status_set_to' ||
        (!!tr.option_id &&
          usable(tr.field_id, (f) => f.type === FieldType.SingleSelect) &&
          hasOptions(tr.field_id, { kind: 'single_select', value: tr.option_id }));

  if (
    rule.trigger.type === 'property_edited' ||
    !validEvent(rule.trigger) ||
    (rule.trigger.type === 'row_events' &&
      (!rule.trigger.triggers?.length ||
        rule.trigger.triggers.length > maxRowTriggers ||
        !rule.trigger.triggers.every(validEvent) ||
        repeatedEvent(rule.trigger.triggers)))
  )
    return 'trigger';
  const deletesRow = includesDeletion(rule.trigger);

  if (
    deletesRow &&
    (rule.trigger.view_id || rule.conditions.length || rule.actions.some((a) => a.type === 'set_property'))
  )
    return 'trigger';
  // The server refuses a condition that was made for an earlier type of its property.
  const outdated = (node: unknown): boolean => {
    const { children, field_id, ty } = (node ?? {}) as Record<string, unknown>;

    return Array.isArray(children)
      ? children.some(outdated)
      : fields.some((f) => f.id === field_id && f.type !== Number(ty));
  };

  if (rule.conditions.some(outdated)) return 'conditions';

  const validAction = (a: RuleAction, index: number) => {
    const previous = rule.actions.slice(0, index);
    const created = (i: number) => previous[i]?.type === 'create_row';
    const named = (name?: string) => !!name && previous.some((p) => p.type === 'define_variable' && p.name === name);
    const parts = (v?: TextPart[]) =>
      !!v &&
      v.length <= 128 &&
      v.every((p) => {
        switch (p.type) {
          case 'expression':
            return resolved({ kind: 'expression', expression: p.expression });
          case 'date': {
            if (p.value === undefined) return true;
            if (!/^\d{4}-\d{2}-\d{2}$/.test(p.value)) return false;
            const parsed = new Date(p.value + 'T00:00:00Z');

            return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === p.value;
          }

          case 'page':
            return isUuid(p.view_id) && p.view_id !== NIL;
          case 'group':
            return isUuid(p.group_id) && p.group_id !== NIL;
          case 'person':
            return isUuid(p.user_id) && p.user_id !== NIL;
          case 'field':
            return usable(p.field_id, isReadable);
          case 'variable':
            return named(p.name);
          case 'step_row_id':
            return created(p.action_index);
          case 'text':
            return !p.value.includes('\0');
        }
      });
    const resolved = (v?: PropertyValue): boolean => {
      if (v?.kind === 'formula') {
        const f = formula(v);

        return (
          !!f &&
          arithmetic.includes(f.operator) &&
          addsWholeDays(f) &&
          resolved(f.left) &&
          resolved(f.right) &&
          fitsType(f.left, f.operator === 'add_days' ? FieldType.DateTime : FieldType.Number, previous, fields) &&
          fitsType(f.right, FieldType.Number, previous, fields)
        );
      }

      return (
        !!v &&
        validValue(v) &&
        (v.kind !== 'variable' || named(v.name)) &&
        (v.kind !== 'field' || usable(v.field_id, isReadable)) &&
        (v.kind !== 'expression' ||
          findFormulaPropCalls(v.expression ?? '').every(({ ref }) => usable(ref, hasStoredValue))) &&
        (v.kind !== 'template' || parts(v.parts))
      );
    };

    // A deleted row has no values.
    if (deletesRow && readsSourceRow({ conditions: [], actions: [a] })) return false;
    if (a.row?.type === 'matching' && !a.row.conditions.every((node) => completeTargetCondition(node))) return false;
    if (a.row?.type === 'variable' && !relationVariables(previous, fields, a.database_id).includes(a.row.name))
      return false;
    if (a.row?.type === 'step' && !compatibleCreateSteps(previous, a.database_id).includes(a.row.action_index))
      return false;
    if (a.row?.type === 'trigger' && (!hasSourceRow(rule.trigger, calendarHasRow) || a.database_id !== sourceDatabase))
      return false;
    if (a.row?.type === 'matching' && a.database_id === sourceDatabase && a.row.conditions.some(outdated)) return false;
    const text = (v?: AutomationText, rich = true, kind?: LimitedText) =>
      knownText(v, rich) &&
      fitsLength(v ?? '', kind) &&
      (typeof v === 'string'
        ? !!v.trim()
        : !!v?.parts.some((p) => p.type !== 'text' || p.value.trim()) && parts(v.parts));

    switch (a.type) {
      case 'notify':
        return (
          Boolean(
            (rule.trigger.type !== 'scheduled' && a.notify_actor) || a.user_ids?.length || a.person_field_ids?.length
          ) &&
          new Set(a.user_ids).size <= 50 &&
          new Set(a.person_field_ids).size <= 5 &&
          (!a.person_field_ids?.length || hasSourceRow(rule.trigger, calendarHasRow)) &&
          (a.person_field_ids ?? []).every((id) => usable(id, isRecipientField)) &&
          (a.message_template === undefined || text(a.message_template)) &&
          validMessage(a.message_template ?? a.message)
        );
      case 'member_addressed_email':
      case 'addressed_email': {
        const groups = [a.to ?? [], a.cc ?? [], a.bcc ?? []];
        const addresses = groups.flat();
        const recipient = (v: EmailRecipient) => {
          if (a.type !== 'member_addressed_email') return !isMemberRecipient(v) && text(v, false);
          if (!isMemberRecipient(v)) return false;
          switch (v.type) {
            case 'address':
              return text(v.value, false);
            case 'actor':
              return rule.trigger.type !== 'scheduled';
            case 'workspace_user':
              return isUuid(v.user_id);
            case 'person_field':
              return (
                !deletesRow &&
                (rule.trigger.type !== 'scheduled' || calendarHasRow) &&
                fields.some((f) => f.id === v.field_id && isRecipientField(f))
              );
            default:
              return false;
          }
        };

        return (
          !!a.connection_id &&
          addresses.length > 0 &&
          addresses.length <= 10 &&
          addresses.every(recipient) &&
          mailGroups.every((group) => (a[group] ?? []).every((v) => recipientFits(a, group, v))) &&
          (a.sender_name === undefined || text(a.sender_name, true, 'sender_name')) &&
          (a.reply_to === undefined || (recipient(a.reply_to) && recipientFits(a, 'reply_to', a.reply_to))) &&
          text(a.subject, true, 'subject') &&
          text(a.message)
        );
      }

      case 'connected_email':
        return (
          !!a.connection_id &&
          !!a.to?.length &&
          a.to.length <= 10 &&
          a.to.every((v) => !isMemberRecipient(v) && text(v, false) && recipientFits(a, 'to', v)) &&
          text(a.subject, true, 'subject') &&
          text(a.message)
        );
      case 'email':
        return !!a.recipient_id && text(a.subject, true, 'subject') && text(a.message);
      case 'webhook_properties':
        return (
          !deletesRow &&
          !!a.endpoint_id &&
          text(a.message, false) &&
          !!a.property_ids?.length &&
          a.property_ids.length <= 32 &&
          a.property_ids.every((id) => usable(id, hasStoredValue)) &&
          new Set(a.property_ids).size === a.property_ids.length
        );
      case 'webhook':
        return !!a.endpoint_id && text(a.message, false);
      case 'slack':
        return !!a.connection_id && !!a.channel_id && text(a.message, false, 'slack');
      case 'define_variable':
        return !!a.name && validVariableName(a.name) && !named(a.name) && resolved(a.value);
      case 'create_row':
      case 'edit_row':
        return (
          !!a.database_id &&
          (a.type === 'create_row' ? !!a.view_id : !!a.row && (a.row.type !== 'id' || validRowId(a.row.row_id))) &&
          !!a.properties &&
          a.properties.length <= maxAssignments &&
          new Set(a.properties.map((p) => p.field_id)).size === a.properties.length &&
          a.properties.every((p) => !!p.field_id && resolved(p.value)) &&
          (a.type !== 'edit_row' || a.properties.length > 0)
        );
      default: {
        const property = fields.find((f) => f.id === a.field_id);

        return (
          !!a.value &&
          usable(a.field_id, isReadable) &&
          resolved(a.value) &&
          hasOptions(a.field_id, a.value) &&
          (!property || fitsProperty(a.value, property, previous, fields))
        );
      }
    }
  };

  if (schema && !rule.conditions.every((node) => completeCondition(node, schema))) return 'conditions';
  const invalid = rule.actions.findIndex((action, index) => !validAction(action, index));

  return invalid < 0 ? undefined : invalid;
}

export function validIdentityIds(ids: string[]) {
  return (
    ids.length <= 128 &&
    ids.every((id) => typeof id === 'string' && validRowId(id)) &&
    new Set(ids.map((id) => id.toLowerCase())).size === ids.length
  );
}

export function validValue(v?: PropertyValue): boolean {
  if (!v) return false;
  switch (v.kind) {
    case 'expression':
      return (
        typeof v.expression === 'string' &&
        !!v.expression.trim() &&
        !v.expression.includes('\0') &&
        new Blob([v.expression]).size <= 4096
      );
    case 'formula': {
      const f = formula(v);

      return !!f && arithmetic.includes(f.operator) && validValue(f.left) && validValue(f.right);
    }

    case 'event_time':
      return true;
    case 'date_time':
      return (
        typeof v.value === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(v.value) &&
        Number.isFinite(Date.parse(v.value)) &&
        new Date(v.value.slice(0, 10)).toISOString().slice(0, 10) === v.value.slice(0, 10)
      );
    case 'multi_select_delta':
      return (
        (v.operation === 'add' || v.operation === 'remove') &&
        Array.isArray(v.value) &&
        v.value.length > 0 &&
        v.value.length <= 128 &&
        new Set(v.value).size === v.value.length &&
        v.value.every((id) => typeof id === 'string' && !!id)
      );
    case 'person':
    case 'relation':
      return (
        Array.isArray(v.value) &&
        validIdentityIds(v.value) &&
        (v.operation === undefined || ['replace', 'remove', 'add'].includes(v.operation))
      );
    case 'single_select':
      return !!v.value;
    case 'number':
      return typeof v.value === 'number' && Number.isFinite(v.value);
    case 'field':
      return !!v.field_id;
    case 'variable':
      return !!v.name;
    case 'template':
      return !!v.parts?.length && fitsLength({ parts: v.parts });
    case 'checkbox':
      return typeof v.value === 'boolean';
    case 'text':
      return typeof v.value === 'string' && fitsLength(v.value);
    case 'multi_select':
      return Array.isArray(v.value);
    default:
      return false;
  }
}

/** Keep references attached to the same create action when the author moves or removes a step. */
export function reorderActions(original: RuleAction[], ordered: RuleAction[]): RuleAction[] {
  const index = (old: number) => ordered.indexOf(original[old]);
  const parts = (value: TextPart[]) =>
    value.map((p) => (p.type === 'step_row_id' ? { ...p, action_index: index(p.action_index) } : p));
  const text = (value: AutomationText) => (typeof value === 'string' ? value : { parts: parts(value.parts) });
  const recipient = (v: EmailRecipient): EmailRecipient =>
    isMemberRecipient(v) ? (v.type === 'address' ? { ...v, value: text(v.value) } : v) : text(v);
  const property = (value: PropertyValue): PropertyValue =>
    formula(value)
      ? {
          ...value,
          value: { ...formula(value)!, left: property(formula(value)!.left), right: property(formula(value)!.right) },
        }
      : value.kind === 'template' && value.parts
      ? { ...value, parts: parts(value.parts) }
      : value;

  return ordered.map((action) => ({
    ...action,
    ...(action.row?.type === 'step'
      ? { row: { type: 'step' as const, action_index: index(action.row.action_index) } }
      : {}),
    ...(action.value ? { value: property(action.value) } : {}),
    ...(action.properties ? { properties: action.properties.map((p) => ({ ...p, value: property(p.value) })) } : {}),
    ...(action.subject ? { subject: text(action.subject) } : {}),
    ...(action.to ? { to: action.to.map(recipient) } : {}),
    ...(action.cc ? { cc: action.cc.map(recipient) } : {}),
    ...(action.bcc ? { bcc: action.bcc.map(recipient) } : {}),
    ...(action.reply_to ? { reply_to: recipient(action.reply_to) } : {}),
    ...(action.sender_name ? { sender_name: text(action.sender_name) } : {}),
    ...(action.message ? { message: text(action.message) } : {}),
    ...(action.message_template ? { message_template: text(action.message_template) } : {}),
  }));
}

const filterNumbers = new Set(['filter_type', 'ty', 'condition']);

/**
 * A copy of a view's filters for a rule, which takes only plain numbers. Native clients store bigints, and
 * regrouping such a filter in this app turned them into text. A view leaves out options that were deleted,
 * but a rule would wait for them.
 */
export function copyViewFilters(filters?: { toJSON: () => unknown }, schema?: YDatabaseFields): unknown[] {
  return JSON.parse(
    JSON.stringify(filters?.toJSON() ?? [], (key, member: unknown) => {
      if (typeof member === 'bigint' || (typeof member === 'string' && filterNumbers.has(key))) return Number(member);
      const { ty, field_id, content } = Object(member) as DetachedFilter;
      const field = schema?.get(String(field_id));
      const type = Number(ty) as FieldType;

      if (typeof content !== 'string') return member;
      // Older versions could store a text such as 2,500, which only this app reads as a number.
      if (type === FieldType.Number) return { ...Object(member), content: parseNumberInput(content) ?? content };
      return field &&
        [FieldType.SingleSelect, FieldType.MultiSelect].includes(type) &&
        Number(field.get(YjsDatabaseKey.type)) === type
        ? { ...Object(member), content: withoutDeletedOptions(field, content) }
        : member;
    })
  );
}

/** Preserve every untouched server field, including filters and values from newer clients. */
export function ruleChanges(base: RuleDefinition, draft: RuleDefinition): Partial<RuleDefinition> {
  const changes: Partial<RuleDefinition> = {};
  const keys = ['name', 'enabled', 'timezone', 'conditions', 'trigger', 'actions'] as const;

  for (const key of keys) {
    if (JSON.stringify(base[key]) !== JSON.stringify(draft[key])) Object.assign(changes, { [key]: draft[key] });
  }

  return changes;
}
