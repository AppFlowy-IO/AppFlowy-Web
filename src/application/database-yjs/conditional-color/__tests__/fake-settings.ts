import { set } from 'lodash-es';
import * as Y from 'yjs';

import {
  ColorSettingsAnswer,
  ColorSettingsControl,
  ColorSettingsEdit,
  ColorSettingsRequest,
  ColorSettingsRule,
  ColorSettingsValue,
  stringifyStored,
} from '@/application/services/js-services/http/conditional-color-api';

/** What the made-up settings below store for a rule. */
export interface FakeRule {
  field: string;
  /** The id of a choice, or of one that is not offered. */
  partA?: string;
  partB?: string;
  content?: unknown;
  color?: string | null;
  follows?: boolean;
  /** Something is wrong with it, and a click on Part A sets it right. */
  hint?: string | null;
  /** It can only be moved and deleted. */
  isClosed?: boolean;
}

const CHOICES = [
  { id: 'one', label: 'One' },
  { id: 'two', label: 'Two' },
  { id: 'three', label: 'Three' },
];

const labelOf = (id: string) => CHOICES.find((choice) => choice.id === id)?.label ?? 'Another one';

/** What a rule has as long as nothing was entered. */
const NOTHING: { [Control in ColorSettingsControl]: Extract<ColorSettingsValue, { control: Control }>['content'] } = {
  text: '',
  number: '',
  options: [],
  people: [],
  authors: [],
  rows: [],
  day: {},
  days: {},
  period: { relative_direction: 'past', relative_amount: 1, relative_unit: 'week' },
};

/** The rules by their ids, and the ids from the top. */
type Stored = { rules: Record<string, FakeRule>; ids: string[] };
type Change = Pick<ColorSettingsAnswer, 'writes'> & Partial<Pick<ColorSettingsAnswer, 'added' | 'message'>>;

/** The entries of a view that has these rules. */
export function fakeRules(rules: Record<string, Partial<FakeRule> & { field: string }>): Record<string, unknown> {
  const all = Object.entries(rules).map(([id, rule]) => [id, { partA: 'one', color: null, ...rule }]);

  return { later: { rules: Object.fromEntries(all), ids: Object.keys(rules) } };
}

const storedIn = (view: unknown) => (view as Y.Map<Y.Map<unknown>>).get('later')!;
const idsIn = (view: unknown) => (storedIn(view).get('ids') as Y.Array<string>).toArray();

/** What a document has of a rule. Undefined without one. */
export function storedRule(view: unknown, id: string): FakeRule | undefined {
  return idsIn(view).includes(id) ? (storedIn(view).toJSON() as Stored).rules[id] : undefined;
}

/** Somebody else changes a part of a rule. */
export function changeRule(view: unknown, id: string, part: keyof FakeRule, value: unknown) {
  (storedIn(view).get('rules') as Y.Map<Y.Map<unknown>>).get(id)!.set(part, value);
}

/** Somebody else deletes a rule. */
export function dropRule(view: unknown, id: string) {
  storedIn(view).set('ids', Y.Array.from(idsIn(view).filter((other) => other !== id)));
}

/**
 * A server that describes settings which are made up, for the tests of everything that shows them or sends
 * edits. `controls` tells what is entered for a property. Without one, there is nothing to enter.
 */
export class FakeSettings {
  readonly requests: ColorSettingsRequest[] = [];
  /** The most rules that a view can have. */
  limit = 10;
  /** What it says instead of doing an edit. */
  message: string | undefined;

  constructor(private readonly controls: Record<string, ColorSettingsControl> = {}) {}

  get edits(): ColorSettingsEdit[] {
    return this.requests.flatMap(({ edit }) => edit ?? []);
  }

  answer = async (request: ColorSettingsRequest): Promise<ColorSettingsAnswer> => {
    const { view, fields, edit } = JSON.parse(stringifyStored(request)) as ColorSettingsRequest;
    const stored = view.later as Stored;
    const change: Change = edit ? this.change(edit, stored) : { writes: [] };

    this.requests.push({ ...request, ...(edit ? { edit } : {}) });
    change.writes.forEach(({ path, value }) => set(view, path, value));
    const rules = stored.ids.map((id) => [id, stored.rules[id]] as const);

    return {
      rules: rules.map(([id, rule]) => this.describe(id, rule, new Set(fields.map((field) => field.id)))),
      fields: fields.flatMap(({ id }) => (id === 'files' ? [] : [id])),
      can_add: rules.length < this.limit,
      ...change,
    };
  };

  private describe(id: string, rule: FakeRule, fieldIds: ReadonlySet<string>): ColorSettingsRule {
    const { field, partA = 'one', partB = 'one', hint = null, isClosed = false } = rule;
    const isThere = !isClosed && fieldIds.has(field);
    const control = this.controls[field];

    return {
      id,
      field_id: isThere ? field : null,
      title: isThere ? null : isClosed ? 'Something newer' : 'Gone',
      hint,
      summary: hint ?? `A is ${partA}${control ? ' with {value}' : ''}`,
      about: isClosed ? null : { field, partA },
      parts: [
        {
          id: 'partA',
          title: 'Part A',
          text: hint ? 'Set it right' : labelOf(partA),
          choices: hint ? [] : CHOICES,
          choice: CHOICES.some((choice) => choice.id === partA) ? partA : null,
        },
      ],
      value:
        control && !hint
          ? ({
              title: 'Value',
              control,
              content: rule.content ?? NOTHING[control],
              missing: 'Nothing yet',
            } as ColorSettingsValue)
          : null,
      color: rule.color ?? null,
      matches_option: rule.follows ?? false,
      match_option: control === 'options' ? 'Follow the option' : null,
      target: { id: 'partB', title: 'Part B', text: labelOf(partB), choices: CHOICES.slice(0, 2), choice: partB },
    };
  }

  /** What an edit writes. Nothing for a rule that is gone. */
  private change(edit: ColorSettingsEdit, { rules, ids }: Stored): Change {
    if (this.message) return { writes: [], message: this.message };
    const list = (value: string[]) => ({ path: ['later', 'ids'], value });

    if (edit.type === 'add') {
      const added = `new-${this.requests.length}`;
      const value: FakeRule = { field: edit.field_id, partA: 'one', color: 'Lime' };

      return { added, writes: [{ path: ['later', 'rules', added], value }, list([...ids, added])] };
    }

    const rule = ids.includes(edit.id) ? rules[edit.id] : undefined;
    const others = ids.filter((id) => id !== edit.id);
    const write = (part: keyof FakeRule, value: unknown) => ({ path: ['later', 'rules', edit.id, part], value });

    if (!rule) return { writes: [] };

    switch (edit.type) {
      case 'set_field':
        return { writes: [write('field', edit.field_id), write('content', null)] };
      case 'choose':
        return { writes: [edit.choice ? write(edit.part as keyof FakeRule, edit.choice) : write('hint', null)] };
      case 'set_value':
        return { writes: [write('content', edit.content)] };
      case 'toggle': {
        const items = ((rule.content ?? []) as string[]).filter((id) => id !== edit.item);

        return { writes: [write('content', edit.on ? [...items, edit.item] : items)] };
      }

      case 'set_color':
        return { writes: [write('follows', false), write('color', edit.color)] };
      case 'match_option':
        return { writes: [write('follows', edit.on), write('color', edit.on ? null : 'Blue')] };
      case 'move': {
        const next = edit.before === null ? others.length : others.indexOf(edit.before);

        return { writes: [list([...others.slice(0, next), edit.id, ...others.slice(next)])] };
      }

      case 'delete':
        return { writes: [list(others)] };
      // Group tests supply server descriptions independently of the single-rule fixture.
      case 'duplicate':
      case 'add_condition':
      case 'set_operator':
      case 'remove_condition':
      case 'set_target_field':
        return { writes: [] };
    }
  }
}
