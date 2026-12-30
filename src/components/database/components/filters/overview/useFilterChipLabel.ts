import dayjs from 'dayjs';
import { useCallback, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType, Filter } from '@/application/database-yjs/database.type';
import { CheckboxFilterCondition } from '@/application/database-yjs/fields/checkbox/checkbox.type';
import { ChecklistFilterCondition } from '@/application/database-yjs/fields/checklist/checklist.type';
import { DateFilter, DateFilterCondition } from '@/application/database-yjs/fields/date/date.type';
import {
  isParameterizedRelativeCondition,
  parseRelativeDateSpec,
  relativeDateSummary,
  relativeDateForFilter,
  toStartDateCondition,
} from '@/application/database-yjs/fields/date/relativeDate';
import { NumberFilterCondition } from '@/application/database-yjs/fields/number/number.type';
import { PersonFilter, PersonFilterCondition } from '@/application/database-yjs/fields/person/person.type';
import { RelationFilterCondition } from '@/application/database-yjs/fields/relation/relation.type';
import { RollupFilterMode } from '@/application/database-yjs/fields/rollup/rollup.type';
import { parseSelectOptionTypeOptions } from '@/application/database-yjs/fields/select-option/parse';
import {
  SelectOptionFilter,
  SelectOptionFilterCondition,
} from '@/application/database-yjs/fields/select-option/select_option.type';
import { TextFilterCondition } from '@/application/database-yjs/fields/text/text.type';
import {
  parseVerificationFilter,
  VerificationFilterCondition,
  VerificationFilterStatus,
  VerificationPredicate,
} from '@/application/database-yjs/fields/verification';
import { predicateFieldTypeForResult } from '@/application/database-yjs/formula/filter';
import {
  resolvedRollupTarget,
  rollupPredicateType,
  rollupListMode,
  subscribeRollupTarget,
  rollupTargetSnapshot,
} from '@/application/database-yjs/rollup/filter';
import { useFieldSelector, useFormulaResultType } from '@/application/database-yjs/selector';
import { DateFormat, YDatabaseField, YjsDatabaseKey } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { Translate, verificationFilterConditions } from '@/components/database/components/filters/filter-conditions';
import { useCurrentUser } from '@/components/main/app.hooks';
import { useAppLocale } from '@/i18n/useAppLocale';
import { formatDay, getDateFormat } from '@/utils/time';

export interface FilterChipLabel {
  /** Human description shown after "FieldName: " — mirrors desktop `getContentDescription`. */
  description: string;
  /**
   * Whether the filter carries a value — mirrors desktop `getContent().isNotEmpty`.
   * Drives the highlighted (blue) chip state, and whether the description is shown at all.
   */
  hasContent: boolean;
}

// The label helpers below are exported for the dashboard's global filter chips,
// which describe a `{condition, content}` pair exactly like a view filter chip.

// Desktop: TextFilterConditionPBExtension.choicechipPrefix (Morn branch — Contains has a prefix).
export function textChipPrefix(condition: TextFilterCondition, t: Translate): string {
  switch (condition) {
    case TextFilterCondition.TextDoesNotContain:
    case TextFilterCondition.TextIsNot:
      return t('grid.textFilter.choicechipPrefix.isNot');
    case TextFilterCondition.TextEndsWith:
      return t('grid.textFilter.choicechipPrefix.endWith');
    case TextFilterCondition.TextStartsWith:
      return t('grid.textFilter.choicechipPrefix.startWith');
    case TextFilterCondition.TextIsEmpty:
      return t('grid.textFilter.choicechipPrefix.isEmpty');
    case TextFilterCondition.TextIsNotEmpty:
      return t('grid.textFilter.choicechipPrefix.isNotEmpty');
    case TextFilterCondition.TextContains:
      return t('grid.textFilter.contains');
    default:
      return '';
  }
}

function textChipLabel(condition: TextFilterCondition, content: string, t: Translate): FilterChipLabel {
  const prefix = textChipPrefix(condition, t);

  if (condition === TextFilterCondition.TextIsEmpty || condition === TextFilterCondition.TextIsNotEmpty) {
    // Desktop forces content to '' for these conditions, so the chip stays plain.
    return { description: prefix, hasContent: false };
  }

  return {
    description: content ? `${prefix} ${content}`.trim() : prefix,
    hasContent: content.length > 0,
  };
}

// Desktop: NumberFilterConditionPBExtension.shortName — symbols, not words.
export function numberConditionShortName(condition: NumberFilterCondition, t: Translate): string {
  switch (condition) {
    case NumberFilterCondition.Equal:
      return '=';
    case NumberFilterCondition.NotEqual:
      return '≠';
    case NumberFilterCondition.LessThan:
      return '<';
    case NumberFilterCondition.LessThanOrEqualTo:
      return '≤';
    case NumberFilterCondition.GreaterThan:
      return '>';
    case NumberFilterCondition.GreaterThanOrEqualTo:
      return '≥';
    case NumberFilterCondition.NumberIsEmpty:
      return t('grid.numberFilter.isEmpty');
    case NumberFilterCondition.NumberIsNotEmpty:
      return t('grid.numberFilter.isNotEmpty');
    default:
      return '';
  }
}

function numberChipLabel(condition: NumberFilterCondition, content: string, t: Translate): FilterChipLabel {
  const shortName = numberConditionShortName(condition, t);

  if (condition === NumberFilterCondition.NumberIsEmpty || condition === NumberFilterCondition.NumberIsNotEmpty) {
    return { description: shortName, hasContent: false };
  }

  return {
    description: content ? `${shortName} ${content}` : shortName,
    hasContent: content.length > 0,
  };
}

export function selectOptionConditionName(condition: SelectOptionFilterCondition, t: Translate): string {
  switch (condition) {
    case SelectOptionFilterCondition.OptionIs:
      return t('grid.selectOptionFilter.is');
    case SelectOptionFilterCondition.OptionIsNot:
      return t('grid.selectOptionFilter.isNot');
    case SelectOptionFilterCondition.OptionContains:
      return t('grid.selectOptionFilter.contains');
    case SelectOptionFilterCondition.OptionDoesNotContain:
      return t('grid.selectOptionFilter.doesNotContain');
    case SelectOptionFilterCondition.OptionIsEmpty:
      return t('grid.selectOptionFilter.isEmpty');
    case SelectOptionFilterCondition.OptionIsNotEmpty:
      return t('grid.selectOptionFilter.isNotEmpty');
    default:
      return '';
  }
}

function selectChipLabel(filter: SelectOptionFilter, field: YDatabaseField, t: Translate): FilterChipLabel {
  const conditionName = selectOptionConditionName(filter.condition, t);
  const canAttachContent =
    filter.condition !== SelectOptionFilterCondition.OptionIsEmpty &&
    filter.condition !== SelectOptionFilterCondition.OptionIsNotEmpty;
  const optionIds = (filter.optionIds ?? []).filter(Boolean);

  if (!canAttachContent || optionIds.length === 0) {
    return { description: conditionName, hasContent: false };
  }

  // A rollup's own options describe its configuration. Until the related
  // select field resolves, keep the saved selection visible as a count.
  if (Number(field.get(YjsDatabaseKey.type)) === FieldType.Rollup) {
    return { description: `${conditionName} (${optionIds.length})`, hasContent: true };
  }

  // Selected option names in field option order, matching desktop.
  const typeOption = parseSelectOptionTypeOptions(field);
  const optionIdSet = new Set(optionIds);
  const optionNames = (typeOption?.options ?? [])
    .filter((option) => option && optionIdSet.has(option.id))
    .map((option) => option.name)
    .join(', ');

  return {
    description: optionNames ? `${conditionName} ${optionNames}` : conditionName,
    hasContent: optionNames.length > 0,
  };
}

/**
 * The description of a date filter chip. `value` holds unix seconds; a bound
 * that is not a number reads as unset.
 */
export function dateChipDescription(
  condition: DateFilterCondition,
  value: { timestamp?: unknown; start?: unknown; end?: unknown; relative_date?: DateFilter['relative_date'] },
  dateFormat: string,
  t: Translate
): string {
  const base = toStartDateCondition(condition);
  const format = (unix: number) => dayjs.unix(unix).format(dateFormat);
  const { timestamp, start, end } = value;
  const relative = relativeDateForFilter({ condition, relative_date: value.relative_date });
  const operand = relative
    ? t(`relativeDates.${relative.toLowerCase()}`)
    : typeof timestamp === 'number' ? format(timestamp) : '';

  switch (base) {
    case DateFilterCondition.DateStartsToday:
      return t('relativeDates.today');
    case DateFilterCondition.DateStartsYesterday:
      return t('relativeDates.yesterday');
    case DateFilterCondition.DateStartsTomorrow:
      return t('relativeDates.tomorrow');
    case DateFilterCondition.DateStartsThisWeek:
      return t('relativeDates.thisWeek');
    case DateFilterCondition.DateStartsLastWeek:
      return t('relativeDates.lastWeek');
    case DateFilterCondition.DateStartsNextWeek:
      return t('relativeDates.nextWeek');
    case DateFilterCondition.DateStartIsEmpty:
      return t('grid.dateFilter.choicechipPrefix.isEmpty');
    case DateFilterCondition.DateStartIsNotEmpty:
      return t('grid.dateFilter.choicechipPrefix.isNotEmpty');
    case DateFilterCondition.DateStartsBetween: {
      const prefix = t('grid.dateFilter.choicechipPrefix.between');

      return typeof start === 'number' && typeof end === 'number' ? `${prefix} ${format(start)} - ${format(end)}` : prefix;
    }

    case DateFilterCondition.DateStartsOn:
      return operand;
    default: {
      // before / after / onOrBefore / onOrAfter
      const prefix =
        base === DateFilterCondition.DateStartsBefore
          ? t('grid.dateFilter.choicechipPrefix.before')
          : base === DateFilterCondition.DateStartsAfter
          ? t('grid.dateFilter.choicechipPrefix.after')
          : base === DateFilterCondition.DateStartsOnOrBefore
          ? t('grid.dateFilter.choicechipPrefix.onOrBefore')
          : t('grid.dateFilter.choicechipPrefix.onOrAfter');

      return operand ? `${prefix} ${operand}` : prefix;
    }
  }
}

function dateChipLabel(filter: DateFilter, dateFormat: string, t: Translate): FilterChipLabel {
  // "Is relative to today": Past 7 days, This month, Next week.
  const description = isParameterizedRelativeCondition(filter.condition)
    ? relativeDateSummary(parseRelativeDateSpec(filter), t)
    : dateChipDescription(filter.condition, filter, dateFormat, t);

  // Desktop DateTimeFilter inherits getContent = getContentDescription, so any
  // non-empty description highlights the chip.
  return { description, hasContent: description.length > 0 };
}

function personChipLabel(filter: PersonFilter, t: Translate): FilterChipLabel {
  const conditionName = personConditionName(filter.condition, t);
  const canAttachContent =
    filter.condition !== PersonFilterCondition.PersonIsEmpty &&
    filter.condition !== PersonFilterCondition.PersonIsNotEmpty;
  const userIds = filter.userIds ?? [];

  if (!canAttachContent || userIds.length === 0) {
    return { description: conditionName, hasContent: false };
  }

  return {
    description: `${conditionName}: ${t('grid.person.count', { count: userIds.length })}`,
    hasContent: true,
  };
}

export function personConditionName(condition: PersonFilterCondition, t: Translate): string {
  switch (condition) {
    case PersonFilterCondition.PersonContains:
      return t('grid.personFilter.contains');
    case PersonFilterCondition.PersonDoesNotContain:
      return t('grid.personFilter.doesNotContain');
    case PersonFilterCondition.PersonIsEmpty:
      return t('grid.personFilter.isEmpty');
    case PersonFilterCondition.PersonIsNotEmpty:
      return t('grid.personFilter.isNotEmpty');
    default:
      return '';
  }
}

function parseRelationRowIds(content: string | undefined): string[] {
  if (!content) return [];

  try {
    const parsed = JSON.parse(content);

    return Array.isArray(parsed) ? parsed.map((id) => String(id)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function relationChipLabel(filter: Filter, t: Translate): FilterChipLabel {
  // Legacy conditions 6/7 normalize to isEmpty/isNotEmpty, matching desktop.
  const condition =
    filter.condition === RelationFilterCondition.RelationLegacyTextIsEmpty
      ? RelationFilterCondition.RelationIsEmpty
      : filter.condition === RelationFilterCondition.RelationLegacyTextIsNotEmpty
      ? RelationFilterCondition.RelationIsNotEmpty
      : filter.condition;

  // Desktop relation conditions reuse the text filter strings.
  const conditionName =
    condition === RelationFilterCondition.RelationContains
      ? t('grid.textFilter.contains')
      : condition === RelationFilterCondition.RelationDoesNotContain
      ? t('grid.textFilter.doesNotContain')
      : condition === RelationFilterCondition.RelationIsEmpty
      ? t('grid.textFilter.isEmpty')
      : t('grid.textFilter.isNotEmpty');

  const canAttachContent =
    condition === RelationFilterCondition.RelationContains ||
    condition === RelationFilterCondition.RelationDoesNotContain;
  const rowIds = parseRelationRowIds(filter.content);

  if (!canAttachContent || rowIds.length === 0) {
    return { description: conditionName, hasContent: false };
  }

  return { description: `${conditionName} (${rowIds.length})`, hasContent: true };
}

/** Undefined for a limit that no Date can hold. */
export function verificationLimitDate(micros: bigint): Date | undefined {
  const date = new Date(Number(micros / 1000n));

  return Number.isNaN(date.getTime()) ? undefined : date;
}

type DayFormat = (date: Date) => string;

export function verificationLimitLabel(micros: bigint, t: Translate, writeDay: DayFormat): string {
  const date = verificationLimitDate(micros);

  return date ? writeDay(date) : t('grid.verification.unsupportedDate');
}

// Desktop: VerificationFilter.getContent.
export function verificationFilterContent(value: VerificationPredicate, t: Translate, writeDay: DayFormat): string {
  const { condition, status, expiresAfterMicros, expiresBeforeMicros } = value;
  const hasStatus = condition === VerificationFilterCondition.Is || condition === VerificationFilterCondition.IsNot;
  const limit = (label: string, micros: bigint | null) =>
    micros !== null && `${t(label)}: ${verificationLimitLabel(micros, t, writeDay)}`;

  return [
    hasStatus && t(`grid.verification.status${VerificationFilterStatus[status]}`),
    limit('grid.verification.expiresOnOrAfter', expiresAfterMicros),
    limit('grid.verification.expiresOnOrBefore', expiresBeforeMicros),
  ]
    .filter(Boolean)
    .join(', ');
}

function verificationChipLabel(filter: Filter, t: Translate, writeDay: DayFormat): FilterChipLabel {
  const value = parseVerificationFilter(filter.condition, filter.content ?? '');
  const condition = verificationFilterConditions(t)[value.condition].text;
  const content = verificationFilterContent(value, t, writeDay);
  const separator = value.condition === VerificationFilterCondition.IsNotEmpty ? ', ' : ' ';

  return { description: content ? `${condition}${separator}${content}` : condition, hasContent: true };
}

/**
 * Chip label for a filter, matching the desktop choice chip exactly:
 * the chip reads `FieldName: <description>` when `hasContent` is true and
 * plain `FieldName` otherwise (desktop `ChoiceChipButton`).
 */
export function useFilterChipLabel(filter: Filter | null): FilterChipLabel & { field: YDatabaseField | undefined } {
  const { t } = useTranslation();
  const locale = useAppLocale();
  // The field is returned alongside the label so chip components don't attach
  // a second useFieldSelector subscription on the same field.
  const { field } = useFieldSelector(filter?.fieldId ?? '');
  // Live result type: a formula's wording follows edits to the fields it reads.
  const formulaResultType = useFormulaResultType(filter?.fieldId ?? '');

  useSyncExternalStore(
    useCallback((listener) => subscribeRollupTarget(field, listener), [field]),
    useCallback(() => rollupTargetSnapshot(field), [field])
  );
  const currentUser = useCurrentUser();
  const dateFormat = (currentUser?.metadata?.[MetadataKey.DateFormat] as DateFormat) ?? DateFormat.Local;

  // Deliberately NOT memoized: `field` is a Yjs map that mutates in place with
  // a stable identity, so a useMemo keyed on it would serve stale labels after
  // field-config edits (e.g. renaming a select option). useFieldSelector
  // re-renders us via its internal clock; the label is cheap string assembly.
  const label = buildChipLabel(
    filter,
    field,
    getDateFormat(dateFormat),
    t,
    (date) => formatDay(date, dateFormat, locale),
    undefined,
    predicateFieldTypeForResult(formulaResultType)
  );

  return { ...label, field };
}

function buildChipLabel(
  filter: Filter | null,
  field: YDatabaseField | undefined,
  dateFormat: string,
  t: Translate,
  writeDay: DayFormat,
  typeOverride?: FieldType,
  formulaPredicateType: FieldType = FieldType.RichText
): FilterChipLabel {
  if (!filter || !field) return { description: '', hasContent: false };

  const fieldType = typeOverride ?? (Number(field.get(YjsDatabaseKey.type)) as FieldType);

  switch (fieldType) {
    case FieldType.Verification:
      return verificationChipLabel(filter, t, writeDay);
    case FieldType.RichText:
    case FieldType.URL:
      return textChipLabel(filter.condition as TextFilterCondition, filter.content ?? '', t);
    case FieldType.Number:
    case FieldType.Time:
      return numberChipLabel(filter.condition as NumberFilterCondition, filter.content ?? '', t);
    case FieldType.Rollup: {
      const type = rollupPredicateType(filter, field);
      const label = buildChipLabel(filter, resolvedRollupTarget(field) ?? field, dateFormat, t, writeDay, type);
      const mode = rollupListMode(filter);

      return mode === undefined
        ? label
        : {
            ...label,
            description: `${t(`grid.rollup.filterMode${RollupFilterMode[mode]}`, {
              defaultValue: RollupFilterMode[mode],
            })} ${label.description}`.trim(),
          };
    }

    case FieldType.Formula: {
      const savedType = filter.rollupTargetFieldType ?? formulaPredicateType;
      const label = buildChipLabel(filter, field, dateFormat, t, writeDay, savedType);

      if (savedType === formulaPredicateType) return label;

      const paused = t('grid.formula.filterPaused', { defaultValue: 'Paused' });

      return { description: label.hasContent ? `${paused} · ${label.description}` : paused, hasContent: true };
    }

    case FieldType.Media:
      return {
        description: t(filter.condition === 0 ? 'grid.textFilter.isEmpty' : 'grid.textFilter.isNotEmpty'),
        hasContent: true,
      };
    case FieldType.Checkbox:
      return {
        description:
          filter.condition === CheckboxFilterCondition.IsChecked
            ? t('grid.checkboxFilter.isChecked')
            : t('grid.checkboxFilter.isUnchecked'),
        hasContent: true,
      };
    case FieldType.Checklist:
      return {
        description:
          filter.condition === ChecklistFilterCondition.IsComplete
            ? t('grid.checklistFilter.isComplete')
            : t('grid.checklistFilter.isIncomplted'),
        hasContent: true,
      };
    case FieldType.SingleSelect:
    case FieldType.MultiSelect:
      return selectChipLabel(filter as SelectOptionFilter, field, t);
    case FieldType.DateTime:
    case FieldType.CreatedTime:
    case FieldType.LastEditedTime:
      return dateChipLabel(filter as DateFilter, dateFormat, t);
    case FieldType.Person:
    case FieldType.CreatedBy:
    case FieldType.LastEditedBy:
      return personChipLabel(filter as PersonFilter, t);
    case FieldType.Relation:
      return relationChipLabel(filter, t);
    default:
      return { description: '', hasContent: false };
  }
}
