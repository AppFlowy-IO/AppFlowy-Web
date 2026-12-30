import dayjs from 'dayjs';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ShownRule } from '@/application/database-yjs/conditional-color/settings-store';
import { FieldType } from '@/application/database-yjs/database.type';
import { DateFilterCondition } from '@/application/database-yjs/fields';
import { DateFilter, DateFilterRelativeDate } from '@/application/database-yjs/fields/date/date.type';
import { parseRelativeDateSpec, resolveRelativeDates } from '@/application/database-yjs/fields/date/relativeDate';
import type {
  ColorSettingsContents,
  ColorSettingsValue,
} from '@/application/services/js-services/http/conditional-color-api';
import { YDatabaseField, YjsDatabaseKey } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import type { Translate } from '@/components/database/components/filters/filter-conditions';
import { RelativeDateFilterBuilder } from '@/components/database/components/filters/filter-menu/RelativeDateFilterBuilder';
import { PersonFilterList } from '@/components/database/components/filters/value-controls/PersonFilterList';
import { SelectOptionFilterList } from '@/components/database/components/filters/value-controls/SelectOptionFilterList';
import { useRelationData } from '@/components/database/components/property/relation/useRelationData';
import { TemplateRelationFilter } from '@/components/database/components/template/TemplateRelationFilter';
import { useCurrentUserOptional } from '@/components/main/app.hooks';
import { Calendar } from '@/components/ui/calendar';
import { Progress } from '@/components/ui/progress';

import { selectOptionsOf } from './rule-texts';
import { RuleChoice } from './RuleRows';
import { ColorRules } from './useColorRules';
import { useValueField } from './useValueField';

interface ContentProps<Control extends keyof ColorSettingsContents> {
  content: ColorSettingsContents[Control];
  onChange: (content: ColorSettingsContents[Control]) => void;
}

const toDate = (seconds: number | null | undefined) => (seconds ? dayjs.unix(seconds).toDate() : undefined);
const toSeconds = (date: Date) => dayjs(date).unix();

/** What a calendar needs besides its days. It begins with the month of `day`. */
function useCalendar(day: Date | undefined) {
  const weekStart = Number(useCurrentUserOptional()?.metadata?.[MetadataKey.StartWeekOn]) || 0;
  const [month, setMonth] = useState(day ?? new Date());

  return {
    month,
    onMonthChange: setMonth,
    showOutsideDays: true,
    weekStartsOn: (weekStart >= 0 && weekStart <= 6 ? weekStart : 0) as 0 | 1 | 2 | 3 | 4 | 5 | 6,
  };
}

function Day({ content, onChange }: ContentProps<'day'>) {
  const t: Translate = useTranslation().t;
  const { timestamp } = resolveRelativeDates({ condition: DateFilterCondition.DateStartsOn, ...content } as DateFilter);
  const selected = toDate(timestamp);
  const calendar = useCalendar(selected);

  return (
    <>
      {Object.values(DateFilterRelativeDate).map((day) => (
        <RuleChoice
          isSelected={content.relative_date === day}
          key={day}
          onSelect={() => onChange({ relative_date: day })}
          testId={`color-rule-date-${day.toLowerCase()}`}
        >
          {t(`relativeDates.${day.toLowerCase()}`)}
        </RuleChoice>
      ))}
      <div className='flex justify-center' data-testid='color-rule-calendar'>
        <Calendar
          {...calendar}
          mode='single'
          onDayClick={(day) => onChange({ timestamp: toSeconds(day) })}
          selected={selected}
        />
      </div>
    </>
  );
}

function Days({ content, onChange }: ContentProps<'days'>) {
  const from = toDate(content.start);
  const to = toDate(content.end);
  const calendar = useCalendar(from);

  return (
    <div className='flex justify-center' data-testid='color-rule-calendar'>
      <Calendar
        {...calendar}
        mode='range'
        onDayClick={(day) => {
          // The first day of a new range forgets the one before. The second one can be the earlier one.
          const [start, end] = !from || to ? [day] : day < from ? [day, from] : [from, day];

          onChange({ start: toSeconds(start), ...(end ? { end: toSeconds(end) } : {}) });
        }}
        selected={{ from, to }}
      />
    </div>
  );
}

function Period({ content, canEdit, onChange }: ContentProps<'period'> & Pick<ColorRules, 'canEdit'>) {
  const spec = parseRelativeDateSpec(content);

  return (
    // Its hint is about a filter.
    <div className='[&_p]:hidden'>
      <RelativeDateFilterBuilder
        autoFocus
        onChange={({ direction, amount, unit }) => {
          // One of its menus can still be open when nothing can be stored any more. A number was typed before.
          if (!canEdit && amount === spec.amount) return;
          onChange({ relative_direction: direction, relative_amount: amount, relative_unit: unit });
        }}
        spec={spec}
        testIdPrefix='color-rule-date'
      />
    </div>
  );
}

function RelatedRows({
  fieldId,
  field,
  ids,
  onToggle,
}: {
  fieldId: string;
  field: YDatabaseField;
  ids: string[];
  onToggle: (id: string, on: boolean) => void;
}) {
  const { t } = useTranslation();
  const { loading, selectedView, relatedDatabaseId } = useRelationData(fieldId, { field });

  if (loading || !selectedView || !relatedDatabaseId) {
    return (
      <div className='flex items-center justify-center py-4'>
        {loading ? <Progress variant='primary' /> : t('grid.relation.emptySearchResult')}
      </div>
    );
  }

  return (
    // The list has the width of a cell editor, which is wider than the settings.
    <div className='-mx-2 [&>div]:w-full'>
      <TemplateRelationFilter
        loading={loading}
        onAddRelationRowId={(id) => onToggle(id, true)}
        onRemoveRelationRowId={(id) => onToggle(id, false)}
        relatedDatabaseId={relatedDatabaseId}
        relationRowIds={ids}
        selectedView={selectedView}
      />
    </div>
  );
}

/** Chooses the options, people, rows or dates of a rule. */
export function RuleValuePage({
  rule,
  value,
  canEdit,
  edit,
}: Pick<ColorRules, 'canEdit' | 'edit'> & { rule: ShownRule; value: ColorSettingsValue }) {
  const field = useValueField(rule.field_id);
  const { id, about } = rule;
  const { control } = value;
  const setContent = (content: unknown) => void edit({ type: 'set_value', id, about, control, content });
  const toggle = (item: string, on: boolean) => void edit({ type: 'toggle', id, about, control, item, on });

  switch (value.control) {
    case 'options':
      return (
        <SelectOptionFilterList
          onToggle={(item) => toggle(item, !value.content.includes(item))}
          options={selectOptionsOf(field) ?? []}
          optionTestId='color-rule-option'
          selectedIds={value.content}
          showTooltips
        />
      );
    case 'people':
    case 'authors':
      return (
        <PersonFilterList
          fieldType={value.control === 'people' ? FieldType.Person : FieldType.CreatedBy}
          onToggle={(item) => toggle(item, !value.content.includes(item))}
          optionTestId='color-rule-person'
          selectedIds={value.content}
        />
      );
    case 'rows':
      // A rollup is no relation until the property that it collects is found.
      return rule.field_id !== null && Number(field?.get(YjsDatabaseKey.type)) === FieldType.Relation ? (
        <RelatedRows
          field={field as YDatabaseField}
          fieldId={rule.field_id}
          ids={value.content}
          // Related rows are no buttons, so nothing else turns them off.
          onToggle={(item, on) => canEdit && toggle(item, on)}
        />
      ) : null;
    case 'day':
      return <Day content={value.content} onChange={setContent} />;
    case 'days':
      return <Days content={value.content} onChange={setContent} />;
    case 'period':
      return <Period canEdit={canEdit} content={value.content} onChange={setContent} />;
    default:
      return null;
  }
}
