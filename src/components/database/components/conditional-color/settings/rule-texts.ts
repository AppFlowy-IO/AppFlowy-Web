/** The texts of the color settings. The server describes them, and this fills them in. */
import dayjs from 'dayjs';

import { SelectOption } from '@/application/database-yjs/fields';
import { parseRelativeDateSpec, relativeDateSummary } from '@/application/database-yjs/fields/date/relativeDate';
import { parseSelectOptionTypeOptions } from '@/application/database-yjs/fields/select-option/parse';
import {
  ColorSettingsRule,
  ColorSettingsValue,
  TextTemplate,
} from '@/application/services/js-services/http/conditional-color-api';
import { YDatabaseField, YjsDatabaseKey } from '@/application/types';
import type { Translate } from '@/components/database/components/filters/filter-conditions';

/** What the texts depend on besides the settings. */
export interface RuleWords {
  t: Translate;
  dateFormat: string;
}

/** Fills in translations and the value. Everything else stays as it is. */
export function fillTemplate(template: TextTemplate, t: Translate, value = ''): string {
  return template.replace(/\{([\w.-]+)\}/g, (_, key: string) =>
    key === 'value' ? value : t(key, { defaultValue: '' })
  );
}

/** The options of a property. Undefined while it is not known which property a rollup collects. */
export function selectOptionsOf(field: YDatabaseField | undefined): SelectOption[] | undefined {
  const options = field && parseSelectOptionTypeOptions(field)?.options;

  return options?.filter((option) => Boolean(option?.id));
}

function optionNames(ids: readonly string[], field: YDatabaseField | undefined): string {
  const options = selectOptionsOf(field);

  if (!options) return ids.length > 0 ? String(ids.length) : '';
  return options
    .filter(({ id }) => ids.includes(id))
    .map(({ name }) => name)
    .join(', ');
}

/** What a value is set to. Empty if it is nothing yet. `field` is the property that has the options. */
export function valueText(
  { control, content }: ColorSettingsValue,
  field: YDatabaseField | undefined,
  { t, dateFormat }: RuleWords
): string {
  const count = (ids: readonly string[], key: string) => (ids.length > 0 ? t(key, { count: ids.length }) : '');
  const date = (seconds: number | undefined) => (seconds ? dayjs.unix(seconds).format(dateFormat) : '');

  switch (control) {
    case 'options':
      return optionNames(content, field);
    case 'people':
    case 'authors':
      return count(content, 'grid.person.count');
    case 'rows':
      return count(content, 'grid.relation.linkedRowListLabel');
    case 'day':
      return content.relative_date ? t(`relativeDates.${content.relative_date.toLowerCase()}`) : date(content.timestamp);
    case 'days':
      return content.start && content.end ? `${date(content.start)} - ${date(content.end)}` : '';
    case 'period':
      return relativeDateSummary(parseRelativeDateSpec(content), t);
    default:
      // A newer server can have other controls, with other contents.
      return typeof content === 'string' && content.trim() ? content : '';
  }
}

/** What a value shows on the page of its rule. */
export function valueLabel(value: ColorSettingsValue, field: YDatabaseField | undefined, words: RuleWords): string {
  return valueText(value, field, words) || fillTemplate(value.missing, words.t);
}

/** What the list shows below the name of a rule. */
export function summaryText(
  { summary, value }: Pick<ColorSettingsRule, 'summary' | 'value'>,
  field: YDatabaseField | undefined,
  words: RuleWords
): string {
  if (!value || !summary.includes('{value}')) return fillTemplate(summary, words.t);
  const text = valueText(value, field, words);

  return text ? fillTemplate(summary, words.t, text) : fillTemplate(value.missing, words.t);
}

/** The name of a property, which may be gone by now. */
export function fieldName(field: YDatabaseField | undefined): string {
  return String(field?.get(YjsDatabaseKey.name) ?? '');
}
