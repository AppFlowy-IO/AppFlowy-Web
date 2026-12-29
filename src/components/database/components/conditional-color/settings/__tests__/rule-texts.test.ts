import { createInstance } from 'i18next';

import en from '@/@types/translations/en.json';
import { propertiesOf } from '@/application/database-yjs/__tests__/database-documents';
import { FieldType } from '@/application/database-yjs/database.type';
import type { ColorSettingsValue } from '@/application/services/js-services/http/conditional-color-api';
import type { Translate } from '@/components/database/components/filters/filter-conditions';

import { fillTemplate, summaryText, valueText } from '../rule-texts';

jest.mock('lodash-es', () => jest.requireActual('lodash'));

const i18n = createInstance();
const t = i18n.t.bind(i18n) as unknown as Translate;
const words = { t, dateFormat: 'MMM DD, YYYY' };

const options = [
  { id: 'todo', name: 'To do {button.done}', color: 'Purple' },
  { id: 'urgent', name: 'Urgent', color: 'Pink' },
];
const fields = propertiesOf({
  tags: { type: FieldType.MultiSelect, option: { content: JSON.stringify({ options }) } },
});

const value = (control: string, content: unknown) =>
  ({ title: 'Value', control, content, missing: '{grid.conditionalColor.chooseAValue}' } as ColorSettingsValue);

/** The second at which a day begins, wherever the test runs. */
const day = (date: number) => new Date(2026, 11, date).getTime() / 1000;

beforeAll(async () => {
  await i18n.init({ lng: 'en', resources: { en: { translation: en } } });
});

describe('a text of the server', () => {
  it.each([
    ['Part A', 'Part A'],
    ['', ''],
    ['{button.done}', 'Done'],
    ['{button.done}: {value} ({button.cancel})', 'Done: 5 (Cancel)'],
    // Only a newer version knows it.
    ['{some.newer.key} x', ' x'],
    ['{ not a key } {}', '{ not a key } {}'],
  ])('"%s" is filled in as "%s"', (template, text) => {
    expect(fillTemplate(template, t, '5')).toBe(text);
  });

  it('is not filled in twice', () => {
    expect(fillTemplate('{value}', t, '{button.done}')).toBe('{button.done}');
  });
});

describe('the text of a value', () => {
  it.each<[string, unknown, string]>([
    ['text', 'late', 'late'],
    ['text', ' ', ''],
    ['number', '-1.5', '-1.5'],
    ['options', ['urgent', 'gone', 'todo'], 'To do {button.done}, Urgent'],
    ['options', ['gone'], ''],
    ['people', ['ana', 'ben'], '2 persons'],
    ['people', [], ''],
    ['authors', ['42'], '1 person'],
    ['rows', ['a', 'b', 'c'], '3 linked rows'],
    ['rows', [], ''],
    ['day', { timestamp: day(24) }, 'Dec 24, 2026'],
    ['day', { relative_date: 'Tomorrow' }, 'Tomorrow'],
    ['day', {}, ''],
    ['days', { start: day(24), end: day(26) }, 'Dec 24, 2026 - Dec 26, 2026'],
    ['days', { start: day(24) }, ''],
    ['period', { relative_direction: 'past', relative_amount: 7, relative_unit: 'day' }, 'Past 7 days'],
    // Only a newer version knows the control.
    ['slider', { low: 1 }, ''],
    ['slider', [1, 2], ''],
    ['slider', 5, ''],
    ['slider', null, ''],
    ['slider', 'low', 'low'],
  ])('of the control %s with %j is "%s"', (control, content, text) => {
    expect(valueText(value(control, content), fields.get('tags'), words)).toBe(text);
  });

  it('counts the options until it is known which property has them', () => {
    expect(valueText(value('options', ['todo', 'urgent']), undefined, words)).toBe('2');
    expect(valueText(value('options', []), undefined, words)).toBe('');
  });
});

describe('what the list says about a rule', () => {
  const summary = '{button.done} with {value}';

  it('has the value in it', () => {
    expect(summaryText({ summary, value: value('options', ['todo']) }, fields.get('tags'), words)).toBe(
      'Done with To do {button.done}'
    );
  });

  it('is only what is missing, as long as there is no value', () => {
    expect(summaryText({ summary, value: value('options', []) }, fields.get('tags'), words)).toBe('Choose a value');
  });

  it('stays as it is if it does not say the value', () => {
    expect(summaryText({ summary: '{button.done}', value: value('text', '') }, undefined, words)).toBe('Done');
    expect(summaryText({ summary: '{button.done}', value: null }, undefined, words)).toBe('Done');
  });
});
