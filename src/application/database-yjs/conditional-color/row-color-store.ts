/**
 * The colors of the rows that a view shows. The server colors them, from what the client sends.
 *
 * Rows subscribe while they are shown. Changes are collected for a moment and asked about in one request.
 * Every request has a number, and an answer that is older than the one a row already shows is dropped.
 * Whatever goes wrong, rows keep the last color they had.
 */
import { ERROR_CODE } from '@/application/constants';
import { FieldType } from '@/application/database-yjs/database.type';
import { sameLayoutValue } from '@/application/database-yjs/layout-codec';
import type { RelatedLoaders } from '@/application/database-yjs/related-databases';
import { isRowId } from '@/application/database-yjs/row-id';
import { pauseOrOnline } from '@/application/database-yjs/try-again';
import {
  ColorRequestView,
  ComputedColorValue,
  getRowColors,
  MAX_COLORED_ROWS,
  RowColorsAnswer,
  stringifyStored,
} from '@/application/services/js-services/http/conditional-color-api';
import { handleAPIError } from '@/application/services/js-services/http/core';
import { YDatabaseRow, YDoc, YjsEditorKey } from '@/application/types';
import { Log } from '@/utils/log';
import { getServerInfoSnapshot, subscribeToServerInfo } from '@/utils/server-info';

import { isServerCode, nextStepAfter, retryPauseMs } from './request-failure';
import { colorsQuestion, fieldTypeOf, isComputedType, namedFieldIds, pickFields, ValueTypes } from './request-parts';
import { rowColorsRequest, RowQuestion, rowQuestion } from './row-colors-request';
import { RelatedValueTypes } from './value-type';
import { dataSectionOf, DeepEvent, fieldsOf, touchesQuestion, viewOf, watchRollupTargets } from './view-parts';

/** The color of a row and its cells, by the name that select options store it under. `null` is no color. */
export interface RowColors {
  color: string | null;
  /** The cells with another color than their row. */
  cells?: Record<string, string | null>;
}

/** Changes are collected this long, and requests of one view are never closer together. */
const COLLECT_MS = 300;

/** Rows that come onto the screen, and changed settings, do not wait that long if nothing was asked just before. */
const SOON_MS = 50;

const MAX_BODY_BYTES = 1024 * 1024;

const MAX_RUNNING_REQUESTS = 4;

/** An answer ends for everybody at once, so not everybody asks again in the same second. */
const LONGEST_DELAY_MS = 60_000;

/** How often to look at the clock. One long timer would stand still while the computer sleeps. */
const CLOCK_CHECK_MS = 60_000;

const NO_COLORS: RowColors = { color: null };

const NO_IDS: readonly string[] = [];

interface ColoredView {
  /** Counts the states of the view. */
  number: number;
  question: ColorRequestView;
  timezone: string;
}

/** What a row was asked about the last time. */
interface Asked {
  view: number;
  question: RowQuestion;
  /** `question` as JSON, which is exact also for the ids of people. */
  key: string;
}

interface ShownRow {
  listeners: Set<() => void>;
  computed: Map<string, ComputedColorValue>;
  doc?: YDoc;
  stopObserving?: () => void;
  /** Its content may differ from what was asked. */
  isChanged: boolean;
  asked?: Asked;
  /** The number of the request that `colors` come from. */
  answeredBy: number;
  colors?: RowColors;
  /** When the answer ends even if nothing changes, in milliseconds. */
  endsAt: number;
}

type AskedRow = { id: string; asked: Asked };

/** Where the person is who looks at the view. */
function currentTimezone(): string {
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();

  // Some browsers do not know its name, and may say how far it is from UTC instead.
  return !timeZone || timeZone === 'Etc/Unknown' || /^[+-]/.test(timeZone) ? 'UTC' : timeZone;
}

/** A server that does not know the route is not asked again until the page is reloaded. */
let isRouteMissing = false;

export function forgetMissingRouteForTests() {
  isRouteMissing = false;
}

/** Whether the server has said that it colors no rows. The visitors of a published page do not ask it for that. */
function hasNoColors(): boolean {
  const { status, info } = getServerInfoSnapshot();

  return status === 'unsupported' || (info !== undefined && info.enable_conditional_colors !== true);
}

export class RowColorStore {
  private readonly rows = new Map<string, ShownRow>();
  private readonly shownListeners = new Set<() => void>();
  private shownRowIds: readonly string[] | null = null;
  private computedFieldIds: readonly string[] = NO_IDS;
  private isTellingShown = false;
  /** Those who compute these values, with what it takes to open related databases. */
  private readonly computing = new Set<{ loaders: RelatedLoaders }>();
  private readonly valueTypes: RelatedValueTypes;
  private isLoadingTypes = false;

  private view: ColoredView | null = null;
  private viewNumber = 0;
  private isViewChanged = true;

  private users = 0;
  private abort = new AbortController();
  private stopObserving: (() => void) | undefined;
  private stopWatchingTargets: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private clockTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly delay = Math.random() * LONGEST_DELAY_MS;
  private dueAt = 0;
  private lastFlush = 0;

  private lastRequest = 0;
  private running = 0;
  /** Rows had to wait because too many requests were running. */
  private hasMore = false;
  private isPaused = false;
  private failures = 0;

  constructor(private readonly doc: YDoc, private readonly viewId: string) {
    this.valueTypes = new RelatedValueTypes(doc, () => this.readViewAgain());
  }

  /** Asks for colors until the returned function is called. The last known ones stay for the next time. */
  start(): () => void {
    this.users += 1;
    if (this.users === 1) this.resume();

    return () => {
      this.users -= 1;
      if (this.users === 0) this.stop();
    };
  }

  /** A row has colors while somebody listens. `doc` is its document, once that is loaded. */
  subscribe(rowId: string, doc: YDoc | undefined, listener: () => void): () => void {
    const row: ShownRow = this.rows.get(rowId) ?? {
      listeners: new Set(),
      computed: new Map(),
      isChanged: true,
      answeredBy: 0,
      endsAt: Infinity,
    };

    // Of its own, so that one function can listen twice.
    const tell = () => listener();

    this.rows.set(rowId, row);
    row.listeners.add(tell);
    if (doc && doc !== row.doc) this.observeRow(row, doc);
    if (row.listeners.size === 1) this.showsOtherRows();

    return () => {
      row.listeners.delete(tell);
      if (row.listeners.size > 0) return;
      row.stopObserving?.();
      row.stopObserving = undefined;
      row.doc = undefined;
      this.showsOtherRows();
    };
  }

  /** The last known colors of a row. The same object until they change. */
  getColors(rowId: string): RowColors | undefined {
    return this.rows.get(rowId)?.colors;
  }

  /** The rows on the screen. */
  getShownRowIds = (): readonly string[] => {
    this.shownRowIds ??= [...this.rows].flatMap(([rowId, row]) => (row.listeners.size > 0 ? [rowId] : []));
    return this.shownRowIds;
  };

  /** The rollups and formulas that colors depend on. */
  getComputedFieldIds = (): readonly string[] => this.computedFieldIds;

  /** Tells when one of these lists changes, for whoever computes the values. */
  subscribeToShown = (listener: () => void): (() => void) => {
    this.shownListeners.add(listener);
    return () => {
      this.shownListeners.delete(listener);
    };
  };

  /** Finds out with `loaders` of what types these values are, until the returned function is called. */
  loadTypesWith(loaders: RelatedLoaders): () => void {
    const computing = { loaders };

    this.computing.add(computing);
    this.loadTypes();
    return () => {
      this.computing.delete(computing);
      if (this.computing.size === 0) this.valueTypes.stop();
    };
  }

  /** What a rollup or formula shows in a row. Undefined while that is being computed. */
  setComputed(rowId: string, fieldId: string, value: ComputedColorValue | undefined) {
    const row = this.rows.get(rowId);

    if (!row || sameLayoutValue(row.computed.get(fieldId), value)) return;
    if (value) row.computed.set(fieldId, value);
    else row.computed.delete(fieldId);
    row.isChanged = true;
    // Another value can come from a change of the related databases.
    this.loadTypes();
    this.schedule(COLLECT_MS);
  }

  /** Once for all values that come together. */
  private loadTypes() {
    if (this.isLoadingTypes || this.computing.size === 0) return;
    this.isLoadingTypes = true;
    queueMicrotask(() => {
      const [computing] = this.computing;

      this.isLoadingTypes = false;
      if (computing && !isRouteMissing && !hasNoColors()) {
        void this.valueTypes.load(this.computedFieldIds, computing.loaders);
      }
    });
  }

  /** The types of the values that only related databases can tell. */
  private toldTypes(): ValueTypes {
    const fields = fieldsOf(this.doc);
    // The page shows an empty text for a rollup of values that nobody may read.
    const emptyRollups = [...this.valueTypes.unreadable].filter((id) => {
      const field = fields?.get(id);

      return field && fieldTypeOf(field) === FieldType.Rollup;
    });

    return new Map([...emptyRollups.map((id) => [id, FieldType.RichText] as const), ...this.valueTypes.known]);
  }

  private resume() {
    const root = dataSectionOf(this.doc);
    const stopWatchingServer = subscribeToServerInfo(() => {
      this.loadTypes();
      this.schedule(COLLECT_MS);
    });

    root.observeDeep(this.onDocumentChange);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.stopObserving = () => {
      stopWatchingServer();
      this.stopWatchingTargets?.();
      root.unobserveDeep(this.onDocumentChange);
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    };

    this.abort = new AbortController();
    this.onViewChange();
  }

  private stop() {
    this.stopObserving?.();
    clearTimeout(this.clockTimer);
    clearTimeout(this.timer);
    this.timer = undefined;
    this.abort.abort();
  }

  private onDocumentChange = (events: readonly DeepEvent[]) => {
    if (touchesQuestion(events, this.viewId)) this.onViewChange();
  };

  /** The properties that the settings of the view name. */
  private namedFields(): string[] {
    const fields = fieldsOf(this.doc);
    const view = viewOf(this.doc, this.viewId);

    return fields && view ? namedFieldIds(view, fields) : [];
  }

  private onViewChange = () => {
    const fields = fieldsOf(this.doc);
    const fieldIds = this.namedFields().filter((id) => {
      const field = fields?.get(id);

      return field && isComputedType(fieldTypeOf(field));
    });

    this.stopWatchingTargets?.();
    this.stopWatchingTargets = watchRollupTargets(fields, fieldIds, this.readViewAgain);

    if (!sameLayoutValue(fieldIds, this.computedFieldIds)) {
      this.computedFieldIds = fieldIds;
      this.tellShown();
    }

    this.loadTypes();
    this.readViewAgain();
  };

  private readViewAgain = () => {
    this.isViewChanged = true;
    this.schedule(SOON_MS);
  };

  private showsOtherRows() {
    this.shownRowIds = null;
    this.tellShown();
  }

  /** Once for all rows that come or go together. */
  private tellShown() {
    if (this.isTellingShown || this.shownListeners.size === 0) return;
    this.isTellingShown = true;
    queueMicrotask(() => {
      this.isTellingShown = false;
      this.shownListeners.forEach((listener) => listener());
    });
  }

  private observeRow(row: ShownRow, doc: YDoc) {
    const root = dataSectionOf(doc);
    const onChange = () => {
      row.isChanged = true;
      this.schedule(COLLECT_MS);
    };

    row.stopObserving?.();
    root.observeDeep(onChange);
    row.stopObserving = () => root.unobserveDeep(onChange);
    row.doc = doc;
    row.isChanged = true;
    this.schedule(SOON_MS);
  }

  private onVisibilityChange = () => {
    if (!document.hidden) this.schedule(0);
  };

  /** Looks again when the first of the answers ends, and notices another time zone on the way. */
  private watchClock() {
    clearTimeout(this.clockTimer);
    const now = Date.now();
    const nextEnd = [...this.rows.values()].reduce(
      (next, { listeners, endsAt }) => (listeners.size > 0 && endsAt > now ? Math.min(next, endsAt) : next),
      Infinity
    );

    if (nextEnd === Infinity || this.users === 0) return;
    this.clockTimer = setTimeout(() => {
      const isOver = Date.now() >= nextEnd || this.isClockSetBack();

      if (isOver || currentTimezone() !== this.view?.timezone) this.schedule(0);
      else this.watchClock();
    }, Math.min(nextEnd - now, CLOCK_CHECK_MS));
  }

  private isClockSetBack(): boolean {
    return Date.now() < this.lastFlush;
  }

  private schedule(delay: number) {
    if (this.users === 0) return;
    const now = Date.now();
    const dueAt = Math.max(now + delay, Math.min(this.lastFlush, now) + COLLECT_MS);

    if (this.timer !== undefined && this.dueAt <= dueAt) return;
    clearTimeout(this.timer);
    this.dueAt = dueAt;
    this.timer = setTimeout(this.flush, dueAt - now);
  }

  private flush = () => {
    this.timer = undefined;
    // Some views have no colors, which is known without the server.
    this.readView();
    // Whatever ends the wait schedules the next look.
    if (this.isPaused || isRouteMissing || hasNoColors() || document.hidden) return;

    if (this.isClockSetBack()) {
      // Answers that end were given for a time that has not come yet.
      this.rows.forEach((row) => {
        if (row.endsAt !== Infinity) row.endsAt = 0;
      });
    }

    this.lastFlush = Date.now();
    this.askAbout(this.changedRows());
    this.watchClock();
  };

  private askAbout(rows: AskedRow[]) {
    for (let start = 0; start < rows.length; start += MAX_COLORED_ROWS) {
      if (this.running >= MAX_RUNNING_REQUESTS) {
        this.hasMore = true;
        return;
      }

      this.ask(rows.slice(start, start + MAX_COLORED_ROWS));
    }
  }

  /** What the colors of all rows depend on, unless there are none. */
  private readView() {
    const timezone = currentTimezone();

    if (!this.isViewChanged && (!this.view || this.view.timezone === timezone)) return;
    this.isViewChanged = false;
    const fields = fieldsOf(this.doc);
    const view = viewOf(this.doc, this.viewId);
    const fieldIds = this.namedFields();

    if (!fields || !view || fieldIds.length === 0) {
      this.view = null;
      this.forgetColors();
      return;
    }

    const question = colorsQuestion(view, fieldIds, fields, this.toldTypes());

    if (this.view && sameLayoutValue([this.view.question, this.view.timezone], [question, timezone])) return;
    this.viewNumber += 1;
    this.view = { number: this.viewNumber, question, timezone };
  }

  /** An answer that is still on its way is about settings that are gone. */
  private forgetColors() {
    this.lastRequest += 1;
    this.rows.forEach((row) => {
      row.asked = undefined;
      row.answeredBy = this.lastRequest;
      row.endsAt = Infinity;
      this.show(row, NO_COLORS);
    });
  }

  private show(row: ShownRow, colors: RowColors) {
    if (sameLayoutValue(row.colors ?? NO_COLORS, colors)) return;
    row.colors = colors;
    row.listeners.forEach((listener) => listener());
  }

  /** The rows on the screen that differ from what was asked the last time. */
  private changedRows(): AskedRow[] {
    const { view } = this;
    const properties = fieldsOf(this.doc);

    if (!view || !properties) return [];
    const fields = pickFields(
      view.question.fields.map(({ id }) => id),
      properties
    );

    return [...this.rows].flatMap(([id, row]) => {
      const isOver = row.endsAt <= Date.now();
      const isUpToDate = !row.isChanged && row.asked?.view === view.number && !isOver;
      const stored = row.doc && (dataSectionOf(row.doc).get(YjsEditorKey.database_row) as YDatabaseRow | undefined);

      // One whose content is not there yet is looked at when that comes.
      if (row.listeners.size === 0 || isUpToDate || !stored || !isRowId(id)) return [];
      const question = rowQuestion(id, stored, fields, row.computed);
      const key = stringifyStored(question);

      if (row.asked?.view !== view.number || row.asked.key !== key || isOver) {
        return [{ id, asked: { view: view.number, question, key } }];
      }

      row.isChanged = false;
      return [];
    });
  }

  private ask(rows: AskedRow[]) {
    const { view } = this;

    if (!view || rows.length === 0) return;
    const questions = rows.map(({ asked }) => asked.question);
    const moment = { now: Math.floor(Date.now() / 1000), timezone: view.timezone };
    const body = stringifyStored(rowColorsRequest(view.question, questions, moment));

    if (rows.length > 1 && new Blob([body]).size > MAX_BODY_BYTES) {
      this.askHalves(rows);
      return;
    }

    rows.forEach(({ id, asked }) => {
      const row = this.rows.get(id);

      if (row) Object.assign(row, { asked, isChanged: false, endsAt: Infinity });
    });
    this.lastRequest += 1;
    void this.send(this.lastRequest, body, rows, moment.now);
  }

  /** The second half waits if too many requests are running. It was not asked about yet, so the next look finds it. */
  private askHalves(rows: AskedRow[]) {
    const half = Math.ceil(rows.length / 2);

    this.ask(rows.slice(0, half));
    if (this.running < MAX_RUNNING_REQUESTS) this.ask(rows.slice(half));
    else this.hasMore = true;
  }

  private async send(number: number, body: string, rows: AskedRow[], now: number) {
    const { signal } = this.abort;

    this.running += 1;

    try {
      const answer = await getRowColors(body, signal);

      this.failures = 0;
      this.use(number, rows, answer, now);
    } catch (reason) {
      if (signal.aborted) this.askAgainLater(rows);
      else this.onFailure(rows, reason);
    }

    this.running -= 1;
    if (!this.hasMore) return;
    this.hasMore = false;
    this.schedule(0);
  }

  private use(number: number, rows: AskedRow[], { row_colors, valid_until }: RowColorsAnswer, now: number) {
    const byRow = new Map(row_colors.map((row) => [row.row_id, row]));
    // An answer that had ended before it came would be asked for again and again.
    const endsAt = valid_until && valid_until > now ? valid_until * 1000 + this.delay : Infinity;

    rows.forEach(({ id, asked }) => {
      const row = this.rows.get(id);

      if (!row || row.answeredBy > number) return;
      row.answeredBy = number;
      if (row.asked === asked) row.endsAt = endsAt;
      const answer = byRow.get(id);

      // It depends on a value that is still being computed. Until then the row keeps its color.
      if (answer?.undecided) return;
      this.show(row, answer ? { color: answer.color, ...(answer.cells ? { cells: answer.cells } : {}) } : NO_COLORS);
    });
    // It took so long that it is over already.
    if (endsAt <= Date.now()) this.schedule(0);
    this.watchClock();
  }

  private onFailure(rows: AskedRow[], reason: unknown) {
    const error = handleAPIError(reason);

    if (error.sourceDomain === 'http' && error.code === 404) {
      isRouteMissing = true;
      return;
    }

    const next = nextStepAfter(error);

    if (next.type === 'split' && rows.length > 1) {
      const ids = new Set(rows.map(({ id }) => id));

      // As they are now: they get the newest number, and some may have changed or been asked about since.
      this.askAgainLater(rows);
      this.askHalves(this.changedRows().filter(({ id }) => ids.has(id)));
    } else if (next.type === 'split' || isServerCode(error, ERROR_CODE.INVALID_REQUEST)) {
      // The same question would get the same answer, so these rows wait until they change.
      Log.warn('[ConditionalColor] No colors for some rows', { code: error.code, rows: rows.length });
    } else {
      this.askAgainLater(rows);
      void this.pause(next.type === 'wait' ? next.seconds : undefined);
    }
  }

  /** Forgets that these rows were asked about, unless they were asked about again in the meantime. */
  private askAgainLater(rows: AskedRow[]) {
    rows.forEach(({ id, asked }) => {
      const row = this.rows.get(id);

      if (row?.asked === asked) row.asked = undefined;
    });
  }

  /** One pause for all rows: whatever else changes would fail as well. */
  private async pause(seconds?: number) {
    if (this.isPaused) return;
    this.isPaused = true;
    await pauseOrOnline(retryPauseMs(this.failures, seconds), this.abort.signal);
    this.failures += 1;
    this.isPaused = false;
    this.schedule(0);
  }
}

const stores = new WeakMap<YDoc, Map<string, RowColorStore>>();

/** The one store for the colors of a view. It keeps them while the view is not shown. */
export function rowColorStore(doc: YDoc, viewId: string): RowColorStore {
  const ofDocument = stores.get(doc) ?? new Map<string, RowColorStore>();
  const store = ofDocument.get(viewId) ?? new RowColorStore(doc, viewId);

  stores.set(doc, ofDocument);
  ofDocument.set(viewId, store);
  return store;
}
