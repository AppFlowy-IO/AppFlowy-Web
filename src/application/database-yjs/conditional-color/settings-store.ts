/**
 * The color settings of a view.
 *
 * The server describes them, and says what to store for an edit. Edits are sent one after the other, so each
 * of them starts from what the document has after the one before. Until an answer comes, the settings show
 * what an edit leads to, as far as that is certain.
 */
import { ERROR_CODE } from '@/application/constants';
import { FieldType } from '@/application/database-yjs/database.type';
import { runDatabaseAction } from '@/application/database-yjs/history';
import { sameLayoutValue } from '@/application/database-yjs/layout-codec';
import { RelatedLoaders } from '@/application/database-yjs/related-databases';
import { pauseOrOnline } from '@/application/database-yjs/try-again';
import { writeValues } from '@/application/database-yjs/value-writes';
import {
  ColorCondition,
  ColorRequestView,
  ColorSettingsAnswer,
  ColorSettingsControl,
  ColorSettingsEdit,
  ColorSettingsPart,
  ColorSettingsRule,
  ColorSettingsValue,
  getColorSettings,
  stringifyStored,
  TextTemplate,
} from '@/application/services/js-services/http/conditional-color-api';
import { handleAPIError } from '@/application/services/js-services/http/core';
import { YDoc } from '@/application/types';
import { Log } from '@/utils/log';

import { nextStepAfter, retryPauseMs } from './request-failure';
import { fieldTypeOf, namedFieldIds, settingsQuestion } from './request-parts';
import { RelatedValueTypes } from './value-type';
import { dataSectionOf, DeepEvent, fieldsOf, touchesQuestion, viewOf, watchRollupTargets } from './view-parts';

import type * as Y from 'yjs';

/** How long changes of the document are collected before the server is asked about them. */
const COLLECT_MS = 100;

/** How long a question waits for what rollups and formulas give. What is found later leads to another one. */
const VALUE_TYPES_MS = 2_000;

/** How often the same is asked while the server is busy or cannot be reached. */
const MAX_ATTEMPTS = 4;

/** Somebody waits for the answer, so the pauses are short, whatever the server asks for. */
const LONGEST_PAUSE_MS = 5_000;

const NOT_SAVED: TextTemplate = '{grid.row.textSaveFailed}';

/** A rule as the settings show it. */
export type ShownRule = Omit<ColorSettingsRule, 'color'> & {
  /** Undefined while the server chooses one. */
  color: string | null | undefined;
  /** An answer is on its way that can change its parts and its value, so nobody can edit those. */
  isChanging?: boolean;
};

export interface ShownSettings {
  rules: readonly ShownRule[];
  /** The properties that can be chosen for a rule. */
  fieldIds: readonly string[];
  canAdd: boolean;
  /** `failed`: the server could not describe them the last time, so they may be out of date. */
  state: 'loading' | 'ready' | 'failed';
}

export interface EditOutcome {
  planDenied?: boolean;
  /** The id of the rule that the edit added. */
  added?: string;
  /** What the person has to know. */
  message?: TextTemplate;
}

interface WaitingEdit {
  workspaceId?: string;
  edit: ColorSettingsEdit;
  target?: { id: string; fieldId: string | null };
  loaders: RelatedLoaders;
  finish: (outcome: EditOutcome) => void;
  isSent?: boolean;
}

// Match option and "This property" use the first predicate at save time.
// Remember the property that was on screen before any earlier edits finish.
function colorTarget(edit: ColorSettingsEdit, rules: readonly ShownRule[]): WaitingEdit['target'] {
  if (edit.type === 'set_target_field') return { id: edit.id, fieldId: edit.field_id };
  if (edit.type === 'match_option' || (edit.type === 'choose' && edit.part === 'target' && edit.choice === 'cell')) {
    return { id: edit.id, fieldId: rules.find((rule) => rule.id === edit.id)?.field_id ?? null };
  }
}

function withItem(ids: readonly string[], item: string, on: boolean): string[] {
  const others = ids.filter((id) => id !== item);

  return on ? [...others, item] : others;
}

function withRuleMoved(rules: readonly ShownRule[], id: string, before: string | null): readonly ShownRule[] {
  const moved = rules.filter((rule) => rule.id === id);
  const others = rules.filter((rule) => rule.id !== id);
  const place = others.findIndex((rule) => rule.id === before);

  return place === -1 ? [...others, ...moved] : [...others.slice(0, place), ...moved, ...others.slice(place)];
}

function withChoice(rule: ShownRule, partId: string, choiceId: string | undefined): ShownRule {
  const choose = (part: ColorSettingsPart): ColorSettingsPart => {
    const choice = part.id === partId ? part.choices.find(({ id }) => id === choiceId) : undefined;

    return choice ? { ...part, choice: choice.id, text: choice.label } : part;
  };

  // Nothing else depends on the target.
  if (rule.target?.id === partId) return { ...rule, target: choose(rule.target) };
  return { ...rule, parts: rule.parts.map(choose), isChanging: true };
}

/** The rules after an edit, as far as that is certain without the server. */
function withEdit(rules: readonly ShownRule[], edit: ColorSettingsEdit): readonly ShownRule[] {
  if ('node_id' in edit && edit.node_id && ['choose', 'set_field', 'set_value', 'toggle'].includes(edit.type)) {
    const { node_id, ...leafEdit } = edit;
    const visit = (node: ColorCondition): ColorCondition => {
      if (node.type === 'group') return { ...node, children: node.children.map(visit) };
      if (node.node_id !== node_id) return node;
      const [rule] = withEdit([node.rule], leafEdit as ColorSettingsEdit);

      return { ...node, rule: { ...rule, color: node.rule.color } };
    };

    return rules.map((rule) =>
      rule.id === edit.id && rule.conditions ? { ...rule, conditions: visit(rule.conditions) } : rule
    );
  }

  const change = (toNext: (rule: ShownRule) => ShownRule) =>
    rules.map((rule) => ('id' in edit && rule.id === edit.id ? toNext(rule) : rule));
  const changeValue = (control: ColorSettingsControl, toNext: (content: unknown) => unknown) =>
    change((rule) =>
      rule.value?.control === control
        ? { ...rule, value: { ...rule.value, content: toNext(rule.value.content) } as ColorSettingsValue }
        : rule
    );

  switch (edit.type) {
    case 'set_field':
      return change((rule) => ({ ...rule, isChanging: true }));
    case 'choose':
      return change((rule) => withChoice(rule, edit.part, edit.choice));
    case 'set_value':
      return changeValue(edit.control, () => edit.content);
    case 'toggle':
      return changeValue(edit.control, (ids) => withItem(ids as string[], edit.item, edit.on));
    case 'set_color':
      return change((rule) => ({ ...rule, color: edit.color, matches_option: false }));
    case 'match_option':
      return change((rule) => ({ ...rule, color: undefined, matches_option: edit.on }));
    case 'move':
      return withRuleMoved(rules, edit.id, edit.before);
    case 'delete':
      return rules.filter(({ id }) => id !== edit.id);
    default:
      return rules;
  }
}

/** Whether `edit` makes an earlier one needless, because it enters the whole value anew. */
function replaces(edit: ColorSettingsEdit, earlier: ColorSettingsEdit): boolean {
  return (
    edit.type === 'set_value' &&
    earlier.type === 'set_value' &&
    sameLayoutValue({ ...edit, content: null }, { ...earlier, content: null })
  );
}

export class ColorSettingsStore {
  private answer: ColorSettingsAnswer | undefined;
  private isFailed = false;
  /** The question that needs no other answer. */
  private asked: string | undefined;
  /** The first one is being sent. */
  private waiting: WaitingEdit[] = [];
  private isBusy = false;
  private description: AbortController | undefined;
  private shown: ShownSettings = { rules: [], fieldIds: [], canAdd: false, state: 'loading' };
  private readonly listeners = new Set<() => void>();
  /** The places where the settings are open. */
  private readonly openings = new Set<{ loaders: RelatedLoaders }>();
  private stopWatchingTargets: (() => void) | undefined;
  private readonly valueTypes: RelatedValueTypes;
  /** Ends when these are known for what the settings name. */
  private loadingTypes: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly doc: YDoc, private readonly viewId: string) {
    this.valueTypes = new RelatedValueTypes(doc, () => {
      if (this.openings.size > 0) this.lookSoon();
    });
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The settings with all edits. The same object until they change. */
  getSettings = (): ShownSettings => this.shown;

  /** Keeps the settings up to date until the returned function is called. Edits are finished after that, too. */
  open(loaders: RelatedLoaders): () => void {
    const opening = { loaders };

    this.openings.add(opening);
    if (this.openings.size === 1) {
      dataSectionOf(this.doc).observeDeep(this.onDocumentChange);
      window.addEventListener('online', this.lookAgain);
    }

    this.lookAgain();
    return () => {
      if (!this.openings.delete(opening) || this.openings.size > 0) return;
      dataSectionOf(this.doc).unobserveDeep(this.onDocumentChange);
      window.removeEventListener('online', this.lookAgain);
      this.stopWatchingTargets?.();
      clearTimeout(this.timer);
      this.timer = undefined;
      this.description?.abort();
      if (!this.isBusy) this.valueTypes.stop();
    };
  }

  /** Sends what somebody did. `loaders` load the related databases of a rollup or formula that was chosen. */
  edit(edit: ColorSettingsEdit, loaders: RelatedLoaders, workspaceId?: string): Promise<EditOutcome> {
    return new Promise((finish) => {
      const last = this.waiting[this.waiting.length - 1];

      if (last && !last.isSent && replaces(edit, last.edit)) {
        this.waiting.pop();
        last.finish({});
      }

      this.waiting.push({ edit, loaders, finish, workspaceId, target: colorTarget(edit, this.shown.rules) });
      this.show();
      this.description?.abort();
      void this.run();
    });
  }

  private show() {
    const { answer, isFailed } = this;
    const next: ShownSettings = {
      rules: this.waiting.reduce(
        (rules, { edit }) => withEdit(rules, edit),
        (answer?.rules ?? []) as readonly ShownRule[]
      ),
      fieldIds: answer?.fields ?? [],
      canAdd: answer?.can_add ?? false,
      state: isFailed ? 'failed' : answer ? 'ready' : 'loading',
    };

    if (sameLayoutValue(next, this.shown)) return;
    this.shown = next;
    [...this.listeners].forEach((listener) => listener());
  }

  private onDocumentChange = (events: readonly DeepEvent[]) => {
    if (touchesQuestion(events, this.viewId)) this.lookSoon();
  };

  private lookSoon = () => {
    this.timer ??= setTimeout(this.look, COLLECT_MS);
  };

  private look = () => {
    const fields = fieldsOf(this.doc);
    const view = viewOf(this.doc, this.viewId);
    const rollups = [...(fields?.keys() ?? [])].filter((id) => this.isRollup(id));
    const [opening] = this.openings;

    this.timer = undefined;
    this.stopWatchingTargets?.();
    this.stopWatchingTargets = watchRollupTargets(fields, rollups, this.lookSoon);
    if (fields && view && opening) {
      this.loadingTypes = this.valueTypes.load(namedFieldIds(view, fields), opening.loaders);
    }

    void this.run();
  };

  /** What failed a while ago may work now. */
  private lookAgain = () => {
    if (this.isFailed) {
      this.isFailed = false;
      this.asked = undefined;
      this.show();
    }

    this.look();
  };

  private isRollup(fieldId: string): boolean {
    const field = fieldsOf(this.doc)?.get(fieldId);

    return field !== undefined && fieldTypeOf(field) === FieldType.Rollup;
  }

  private question(): ColorRequestView | undefined {
    const fields = fieldsOf(this.doc);
    const view = viewOf(this.doc, this.viewId);

    return fields && view && settingsQuestion(view, fields, this.valueTypes.known);
  }

  private hasToAsk(): boolean {
    const question = this.openings.size > 0 ? this.question() : undefined;

    return question !== undefined && stringifyStored(question) !== this.asked;
  }

  private async run() {
    if (this.isBusy) return;
    this.isBusy = true;

    try {
      while (this.waiting.length > 0 || this.hasToAsk()) {
        await (this.waiting.length > 0 ? this.send(this.waiting[0]) : this.describe());
      }
    } catch (error) {
      this.fail(error);
    } finally {
      this.isBusy = false;
      // The settings can have been closed in the meantime.
      if (this.openings.size === 0) this.valueTypes.stop();
    }
  }

  private fail(error: unknown) {
    Log.warn('[ConditionalColor] The settings cannot be shown', error);
    this.isFailed = true;
    this.show();
  }

  /** Asks how the settings are. An edit ends this, because its answer says that too. */
  private async describe() {
    const { signal } = (this.description = new AbortController());

    try {
      await this.waitForTypes(signal);
      const { answer, question } = await this.ask(undefined, signal);

      this.use(answer, question);
    } catch (error) {
      if (signal.aborted) return;
      this.asked = stringifyStored(this.question());
      this.fail(error);
    }
  }

  private async send(waiting: WaitingEdit) {
    const { edit, loaders, finish, target } = waiting;

    waiting.isSent = true;

    try {
      if ('field_id' in edit) await this.valueTypes.load([edit.field_id], loaders);
      // Resolve predicate IDs and field-dependent colors against the latest
      // document. Ordinary palette colors, order and deletion are independent.
      const dependsOnFilter = !['set_color', 'move', 'delete', 'add'].includes(edit.type);

      for (let attempt = 1; ; attempt++) {
        const { answer, question } = await this.ask(edit, undefined, waiting.workspaceId);

        if (dependsOnFilter && answer.writes.length && stringifyStored(this.question()) !== question) {
          if (attempt === MAX_ATTEMPTS) throw new Error('Color rules changed while saving');
          continue;
        }

        this.waiting.shift();
        if (
          target &&
          answer.writes.length &&
          answer.rules.find((rule) => rule.id === target.id)?.field_id !== target.fieldId
        ) {
          // The answer describes the proposed write. Discard it and refresh
          // from the actual document, keeping unrelated edits in the queue.
          this.asked = undefined;
          this.show();
          finish({ message: NOT_SAVED });
          return;
        }

        finish({ added: answer.added, message: answer.message });
        this.use(answer, question);
        break;
      }
    } catch (error) {
      const dropped = this.waiting;

      Log.warn('[ConditionalColor] An edit cannot be saved', error);
      // The later ones were made with this one on the screen.
      this.waiting = [];
      this.show();
      const planDenied = handleAPIError(error).code === ERROR_CODE.INVALID_SUBSCRIPTION_PLAN;

      dropped.forEach(({ finish }, index) =>
        finish(index === 0 ? { message: NOT_SAVED, ...(planDenied && { planDenied }) } : {})
      );
    }
  }

  /** Stores what the answer says, and shows the settings that it describes. */
  private use(answer: ColorSettingsAnswer, question: string) {
    // Others can have changed the document meanwhile.
    const isUpToDate = stringifyStored(this.question()) === question;
    const view = viewOf(this.doc, this.viewId) as unknown as Y.Map<unknown> | undefined;

    if (view && answer.writes.length > 0) {
      // Only the server knows how to change these entries, so undo leaves them alone.
      runDatabaseAction(this.doc, { type: 'view.settings', policy: 'skip' }, () => writeValues(view, answer.writes));
    }

    this.answer = answer;
    this.isFailed = false;
    this.asked = isUpToDate ? stringifyStored(this.question()) : undefined;
    this.show();
  }

  /** Asks the server, more than once if it is busy or cannot be reached. */
  private async ask(edit?: ColorSettingsEdit, signal?: AbortSignal, workspaceId?: string) {
    for (let attempt = 1; ; attempt += 1) {
      const question = this.question();

      if (!question) throw new Error('The view is gone');

      try {
        const snapshot = stringifyStored(question);
        const answer = await getColorSettings({ ...question, ...(edit ? { edit } : {}) }, signal, workspaceId);

        return { answer, question: snapshot };
      } catch (error) {
        const next = nextStepAfter(handleAPIError(error));

        if (next.type !== 'wait' || attempt === MAX_ATTEMPTS || signal?.aborted) throw error;
        await pauseOrOnline(Math.min(retryPauseMs(attempt - 1, next.seconds), LONGEST_PAUSE_MS), signal);
        if (signal?.aborted) throw error;
      }
    }
  }

  /** Waits for what the rollups and formulas give that the settings name, but not for long. */
  private async waitForTypes(signal: AbortSignal) {
    const isDone = new AbortController();
    const finish = () => isDone.abort();

    signal.addEventListener('abort', finish);
    void this.loadingTypes.then(finish);
    await pauseOrOnline(VALUE_TYPES_MS, isDone.signal);
    if (signal.aborted) throw new Error('Something else is asked first');
  }
}

const stores = new WeakMap<YDoc, Map<string, ColorSettingsStore>>();

/** The one store for the settings of a view, however many components show them. */
export function colorSettingsStore(doc: YDoc, viewId: string): ColorSettingsStore {
  const ofDocument = stores.get(doc) ?? new Map<string, ColorSettingsStore>();
  const store = ofDocument.get(viewId) ?? new ColorSettingsStore(doc, viewId);

  stores.set(doc, ofDocument);
  ofDocument.set(viewId, store);
  return store;
}
