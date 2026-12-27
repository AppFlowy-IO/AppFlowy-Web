import { ERROR_CODE } from '@/application/constants';
import { plainToYCondition } from '@/application/database-yjs/dashboard-private';
import { FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import { rememberRollupTarget } from '@/application/database-yjs/rollup/filter';
import { serverErrorCodes } from '@/application/errors/shared-error-codes';
import {
  ColoredRow,
  ComputedColorValue,
  getRowColors,
  RowColorsAnswer,
  RowColorsRequest,
} from '@/application/services/js-services/http/conditional-color-api';
import { YDoc, YjsDatabaseKey } from '@/application/types';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { SERVER_INFO_LOADING, updateServerInfo } from '@/utils/server-info';

import {
  BUSY,
  cellsIn,
  CONNECTION_LOST,
  databaseDoc,
  NOT_FOUND,
  rowDoc,
  rowIn,
  serverError,
  VIEW_ID,
  viewIn,
} from '../../__tests__/database-documents';
import { formula, relation, rollup } from '../../__tests__/open-views';
import { forgetMissingRouteForTests, RowColorStore, rowColorStore } from '../row-color-store';
import { fieldsOf } from '../view-parts';

import { chooseTags, chooseTagsElsewhere } from './choose-tags';

import type * as Y from 'yjs';

jest.mock('@/application/services/js-services/http/conditional-color-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/conditional-color-api'),
  getRowColors: jest.fn(),
}));

const mockAsk = jest.mocked(getRowColors);

/** Half past five in the afternoon, wherever the test runs: far away from midnight. */
const NOW = new Date(2026, 11, 26, 17, 30);

const rowId = (index: number) => `5f0d6c1e-0000-4000-8000-${String(index).padStart(12, '0')}`;

const checkbox = (id: string) => ({ id, ty: FieldType.Checkbox, type_option: { [FieldType.Checkbox]: {} } });

const done = (data: string) => ({ field_type: FieldType.Checkbox, data });

/** Every row whose property `done` is checked is green. */
function answerTo(body: string, color = 'Green'): RowColorsAnswer {
  const { rows } = JSON.parse(body) as RowColorsRequest;
  const colored = rows.filter((row) => (row.cells.done as { data?: string } | undefined)?.data === 'Yes');

  return { row_colors: colored.map((row): ColoredRow => ({ row_id: row.id, color })), valid_until: null };
}

function request(call: number) {
  return JSON.parse(mockAsk.mock.calls[call][0]) as RowColorsRequest;
}

const askedRows = (call: number) => request(call).rows.map((row) => Number(row.id.slice(-12)));

/** Holds the answers back until the test gives them. */
function holdAnswers() {
  const waiting: { body: string; answer: (value: RowColorsAnswer) => void; fail: (reason: unknown) => void }[] = [];

  mockAsk.mockImplementation((body) => new Promise((answer, fail) => waiting.push({ body, answer, fail })));
  return waiting;
}

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

const TOO_LARGE = serverError(ERROR_CODE.PAYLOAD_TOO_LARGE);

describe('the colors of the rows on the screen', () => {
  let doc: YDoc;
  let store: RowColorStore;
  let rows: YDoc[];
  let cleanup: (() => void)[];

  const setDone = (index: number, data: string) =>
    (rowIn(rows[index]).get(YjsDatabaseKey.cells).get('done') as unknown as Y.Map<unknown>).set('data', data);
  const show = (...indexes: number[]) => {
    const listener = jest.fn();
    const stops = indexes.map((index) => store.subscribe(rowId(index), rows[index], listener));
    const hide = () => stops.splice(0).forEach((stop) => stop());

    cleanup.push(hide);
    return { listener, hide };
  };

  const colorOf = (index: number) => store.getColors(rowId(index))?.color;
  const settings = () => viewIn(doc) as unknown as Y.Map<unknown>;
  const addField = (field: { id: string; ty: FieldType; type_option: Record<string, unknown> }) =>
    (fieldsOf(doc) as unknown as Y.Map<unknown>).set(field.id, plainToYCondition(field));

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    jest.spyOn(Math, 'random').mockReturnValue(0.5);
    forgetMissingRouteForTests();
    mockAsk.mockReset();
    mockAsk.mockImplementation(async (body) => answerTo(body));
    doc = databaseDoc({
      view: { newer: { on: 'done' } },
      fields: {
        done: checkbox('done'),
        late: checkbox('late'),
        note: { id: 'note', ty: FieldType.RichText, type_option: {} },
        total: { id: 'total', ty: FieldType.Formula, type_option: { [FieldType.Formula]: { expression: '1 + 1' } } },
      },
    });
    rows = Array.from({ length: 6 }, (_, index) =>
      rowDoc({ id: rowId(index), cells: { done: done(index % 2 ? 'No' : 'Yes'), note: { field_type: 0, data: 'a' } } })
    );
    store = rowColorStore(doc, VIEW_ID);
    cleanup = [store.start()];
  });

  afterEach(() => {
    cleanup.forEach((stop) => stop());
    // Forgets the last answer too.
    updateServerInfo(getCloudBaseURL(), { status: 'unsupported' });
    updateServerInfo(getCloudBaseURL(), SERVER_INFO_LOADING);
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('come from one request for all rows that appear together', async () => {
    const { listener } = show(0, 1, 2);

    expect(colorOf(0)).toBeUndefined();
    await pass(50);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(askedRows(0)).toEqual([0, 1, 2]);
    expect(request(0)).toMatchObject({ now: Math.floor(NOW.getTime() / 1000), view: { layout: 0 } });
    // Only what the settings name.
    expect(request(0).fields.map((field) => field.id)).toEqual(['done']);
    expect(Object.keys(request(0).rows[0].cells)).toEqual(['done']);
    expect([colorOf(0), colorOf(1), colorOf(2)]).toEqual(['Green', undefined, 'Green']);
    // Only the rows that got a color are drawn again.
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['has no settings that this version does not know', null],
    ['has some, but they name no property', { on: 'something else' }],
  ])('are not asked for if the view %s', async (_, newer) => {
    settings().set('newer', newer && plainToYCondition(newer));
    show(0);
    await pass(5_000);
    expect(mockAsk).not.toHaveBeenCalled();
    settings().set('another', 'done');
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('go away with the settings, also when an answer is still on its way', async () => {
    show(0, 1);
    await pass(50);
    expect(colorOf(0)).toBe('Green');

    const waiting = holdAnswers();

    setDone(1, 'Yes');
    await pass(300);
    expect(waiting).toHaveLength(1);
    settings().set('newer', null);
    await pass(300);
    expect([colorOf(0), colorOf(1)]).toEqual([null, undefined]);
    waiting[0].answer(answerTo(waiting[0].body));
    await pass(0);
    expect(colorOf(1)).toBeUndefined();
    await pass(5_000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
  });

  it('go away with the settings, also while the server cannot be reached', async () => {
    show(0);
    await pass(1_000);
    mockAsk.mockRejectedValue(serverError(ERROR_CODE.RETRY_LATER, { retryAfterSecs: 60 }));
    setDone(0, 'No');
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect(colorOf(0)).toBe('Green');
    settings().set('newer', null);
    await pass(300);
    expect(colorOf(0)).toBeNull();
    expect(mockAsk).toHaveBeenCalledTimes(2);
  });

  it('change with the cells that they depend on, after a moment for further changes', async () => {
    show(0, 1, 2);
    await pass(1_000);
    setDone(1, 'Yes');
    await pass(200);
    setDone(2, 'No');
    expect(mockAsk).toHaveBeenCalledTimes(1);
    await pass(100);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect(askedRows(1)).toEqual([1, 2]);
    expect([colorOf(1), colorOf(2)]).toEqual(['Green', null]);

    // The settings do not name this property. The time of the last edit changes with every edit.
    (rowIn(rows[0]).get(YjsDatabaseKey.cells).get('note') as unknown as Y.Map<unknown>).set('data', 'b');
    (rowIn(rows[0]) as unknown as Y.Map<unknown>).set('last_modified', '1798277400');
    await pass(1_000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
  });

  it('change with a tag that was chosen elsewhere at the same time, although the cell stays the same', async () => {
    const tagsOf = (call: number) => (request(call).rows[0].cells.tags as { data?: string }).data;

    addField({ id: 'tags', ty: FieldType.MultiSelect, type_option: {} });
    settings().set('another', 'tags');
    chooseTags(rows[0], 'tags', 'low');
    const receive = chooseTagsElsewhere(rows[0], 'tags', 'low,mid');

    chooseTags(rows[0], 'tags', 'low,high');
    show(0);
    await pass(1_000);
    receive();
    expect(cellsIn(rows[0]).get('tags')?.get('data')).toBe('low,high');
    await pass(1_000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect([tagsOf(0), tagsOf(1)]).toEqual(['low,high', 'low,high,mid']);
  });

  it('follow the time of the last edit if the settings name it', async () => {
    (fieldsOf(doc) as unknown as Y.Map<unknown>).set(
      'edited',
      plainToYCondition({ id: 'edited', ty: FieldType.LastEditedTime, type_option: {} })
    );
    settings().set('another', plainToYCondition(['edited']));
    show(0);
    await pass(1_000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    (rowIn(rows[0]) as unknown as Y.Map<unknown>).set('last_modified', '1798277400');
    await pass(1_000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect(request(1).rows[0]).toMatchObject({ last_modified: '1798277400' });
    expect(request(1).rows[0]).not.toHaveProperty('created_at');
  });

  it('are asked for again when the settings, a property in them or the layout changes', async () => {
    show(0);
    await pass(1_000);
    (settings().get('newer') as Y.Map<unknown>).set('more', 1);
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect(request(1).view).toEqual({ layout: 0, newer: { on: 'done', more: 1 } });

    (fieldsOf(doc)!.get('done') as unknown as Y.Map<unknown>).set('type_option', undefined);
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(3);

    settings().set('layout', 1);
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(4);
    expect(request(3).view.layout).toBe(1);

    // Nothing that colors depend on.
    settings().set('name', 'Tasks');
    (fieldsOf(doc)!.get('note') as unknown as Y.Map<unknown>).set('name', 'Remark');
    await pass(1_000);
    expect(mockAsk).toHaveBeenCalledTimes(4);
  });

  it('ignore an answer that is older than the one a row shows', async () => {
    const waiting = holdAnswers();

    show(0, 1);
    await pass(50);
    setDone(0, 'No');
    await pass(300);
    expect(waiting).toHaveLength(2);
    waiting[1].answer(answerTo(waiting[1].body));
    await pass(0);
    waiting[0].answer({
      row_colors: [
        { row_id: rowId(0), color: 'Green' },
        { row_id: rowId(1), color: 'Pink' },
      ],
      valid_until: null,
    });
    await pass(0);
    // Only the second request was about both states of this row.
    expect([colorOf(0), colorOf(1)]).toEqual([undefined, 'Pink']);
  });

  it('are asked for with at most two hundred rows at a time', async () => {
    rows = Array.from({ length: 450 }, (_, index) => rowDoc({ id: rowId(index), cells: { done: done('Yes') } }));
    show(...rows.keys());
    await pass(50);
    expect(mockAsk.mock.calls.map((_, call) => askedRows(call).length)).toEqual([200, 200, 50]);
    expect(colorOf(449)).toBe('Green');
  });

  it('wait while many requests are running', async () => {
    const waiting = holdAnswers();

    rows = Array.from({ length: 1_100 }, (_, index) => rowDoc({ id: rowId(index), cells: { done: done('Yes') } }));
    show(...rows.keys());
    await pass(1_000);
    expect(waiting).toHaveLength(4);
    waiting[0].answer(answerTo(waiting[0].body));
    await pass(300);
    expect(waiting).toHaveLength(5);
    waiting.slice(1).forEach(({ body, answer }) => answer(answerTo(body)));
    await pass(300);
    expect(waiting).toHaveLength(6);
    waiting[5].answer(answerTo(waiting[5].body));
    await pass(1_000);
    expect(waiting).toHaveLength(6);
    expect(colorOf(1_099)).toBe('Green');
  });

  it('are asked for in parts if a request would be too large', async () => {
    const long = 'x'.repeat(400_000);

    rows = [0, 1, 2].map((index) => rowDoc({ id: rowId(index), cells: { done: { ...done('Yes'), note: long } } }));
    show(0, 1, 2);
    await pass(50);
    expect([0, 1].map(askedRows)).toEqual([[0, 1], [2]]);
  });

  it('are asked for in halves if the server finds a request too large, down to one row', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    mockAsk.mockImplementation(async (body) => {
      if (body.includes(rowId(2))) throw TOO_LARGE;
      return answerTo(body);
    });
    show(0, 1, 2, 3, 4);
    await pass(50);
    expect(mockAsk.mock.calls.map((_, call) => askedRows(call))).toEqual([
      [0, 1, 2, 3, 4],
      [0, 1, 2],
      [3, 4],
      [0, 1],
      [2],
    ]);
    expect([colorOf(0), colorOf(2), colorOf(4)]).toEqual(['Green', undefined, 'Green']);
    // The same question would get the same answer.
    await pass(120_000);
    expect(mockAsk).toHaveBeenCalledTimes(5);
    warn.mockRestore();
  });

  it('never take more than four requests at a time, also in parts', async () => {
    let running = 0;
    let most = 0;

    // A server that takes ten rows at a time.
    mockAsk.mockImplementation(async (body) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 100));
      running -= 1;
      if ((JSON.parse(body) as RowColorsRequest).rows.length > 10) throw TOO_LARGE;
      return answerTo(body);
    });
    rows = Array.from({ length: 200 }, (_, index) => rowDoc({ id: rowId(index), cells: { done: done('Yes') } }));
    show(...rows.keys());
    await pass(20_000);
    expect(most).toBe(4);
    expect([...rows.keys()].filter((index) => colorOf(index) !== 'Green')).toEqual([]);
  });

  it('are asked for in parts with what the rows hold by then', async () => {
    const waiting = holdAnswers();

    show(1, 2, 3);
    await pass(50);
    // Row 1 gets its color from a newer request before the older one is refused, and row 3 changes just before.
    setDone(1, 'Yes');
    await pass(300);
    waiting[1].answer(answerTo(waiting[1].body));
    await pass(200);
    expect(colorOf(1)).toBe('Green');
    setDone(3, 'Yes');
    waiting[0].fail(TOO_LARGE);
    await pass(0);
    expect([2, 3].map(askedRows)).toEqual([[2], [3]]);
    waiting.slice(2).forEach(({ body, answer }) => answer(answerTo(body)));
    await pass(5_000);
    expect(mockAsk).toHaveBeenCalledTimes(4);
    expect([1, 2, 3].map(colorOf)).toEqual(['Green', 'Green', 'Green']);
  });

  it('stay when the server cannot be reached, and are asked for again later', async () => {
    show(0, 1);
    await pass(1_000);
    mockAsk
      .mockRejectedValueOnce(CONNECTION_LOST)
      .mockRejectedValueOnce(BUSY)
      .mockRejectedValueOnce(serverError(serverErrorCodes.Internal));
    setDone(0, 'No');
    setDone(1, 'Yes');
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect([colorOf(0), colorOf(1)]).toEqual(['Green', undefined]);
    // One second and a bit, then the two seconds of the server and a bit, then four seconds and a bit.
    await pass(1_240);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    await pass(20);
    expect(mockAsk).toHaveBeenCalledTimes(3);
    await pass(2_480);
    expect(mockAsk).toHaveBeenCalledTimes(3);
    await pass(40);
    expect(mockAsk).toHaveBeenCalledTimes(4);
    await pass(5_020);
    expect(mockAsk).toHaveBeenCalledTimes(5);
    expect(askedRows(4)).toEqual([0, 1]);
    expect([colorOf(0), colorOf(1)]).toEqual([null, 'Green']);
  });

  it('are asked for as soon as the browser is online again', async () => {
    mockAsk.mockRejectedValueOnce(CONNECTION_LOST);
    show(0);
    await pass(50);
    window.dispatchEvent(new Event('online'));
    await pass(300);
    expect(colorOf(0)).toBe('Green');
  });

  it('are not asked for again after a request that the server does not understand', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    mockAsk.mockRejectedValueOnce(serverError(ERROR_CODE.INVALID_REQUEST));
    show(0);
    await pass(120_000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    setDone(0, 'No');
    setDone(0, 'Yes');
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    setDone(0, 'No');
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('are never asked for again on a server that does not know the route', async () => {
    mockAsk.mockRejectedValue({ code: 404, message: 'Not Found', sourceDomain: 'http', httpStatus: 404 });
    show(0);
    await pass(50);
    setDone(0, 'No');
    show(1);
    await pass(120_000);
    expect(mockAsk).toHaveBeenCalledTimes(1);

    const other = rowColorStore(databaseDoc({ view: { newer: 'done' }, fields: { done: checkbox('done') } }), VIEW_ID);

    cleanup.push(
      other.start(),
      other.subscribe(rowId(0), rows[0], () => undefined)
    );
    await pass(1_000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('stay while they are undecided, until a computed value arrives', async () => {
    const value = { type: 'number', number: 2, text: '2' } as const;

    mockAsk.mockImplementation(async (body) => {
      const { computed } = JSON.parse(body) as RowColorsRequest;

      return {
        row_colors: [
          computed?.[rowId(0)]?.total
            ? { row_id: rowId(0), color: 'Pink' }
            : { row_id: rowId(0), color: null, undecided: true },
        ],
        valid_until: null,
      };
    });
    const onShown = jest.fn();

    cleanup.push(store.subscribeToShown(onShown));
    show(0);
    await pass(50);
    expect(onShown).toHaveBeenCalledTimes(1);
    expect(store.getShownRowIds()).toEqual([rowId(0)]);
    expect(store.getComputedFieldIds()).toEqual([]);
    expect(colorOf(0)).toBeUndefined();

    (settings().get('newer') as Y.Map<unknown>).set('on', 'total');
    await pass(300);
    expect(store.getComputedFieldIds()).toEqual(['total']);
    expect(onShown).toHaveBeenCalledTimes(2);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect(colorOf(0)).toBeUndefined();

    store.setComputed(rowId(0), 'total', value);
    store.setComputed(rowId(0), 'total', { ...value });
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(3);
    expect(request(2).computed).toEqual({ [rowId(0)]: { total: value } });
    expect(colorOf(0)).toBe('Pink');

    // It is computed again. The row waits with the color that it has.
    store.setComputed(rowId(0), 'total', undefined);
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(4);
    expect(colorOf(0)).toBe('Pink');
  });

  it('are asked for only for the rows that are on the screen', async () => {
    const { hide } = show(0, 1);

    show(2);
    await pass(1_000);
    hide();
    expect(store.getShownRowIds()).toEqual([rowId(2)]);
    setDone(0, 'No');
    setDone(2, 'No');
    await pass(300);
    expect(askedRows(1)).toEqual([2]);

    // A row that comes back has its last color at once, and then the current one.
    expect(colorOf(0)).toBe('Green');
    show(0);
    expect(colorOf(0)).toBe('Green');
    await pass(300);
    expect(askedRows(2)).toEqual([0]);
    expect(colorOf(0)).toBeNull();
    show(1);
    await pass(1_000);
    // This one did not change while it was away.
    expect(mockAsk).toHaveBeenCalledTimes(3);
  });

  it('wait for the content of a row', async () => {
    const listener = jest.fn();
    const stopWaiting = store.subscribe(rowId(0), undefined, listener);

    await pass(1_000);
    expect(mockAsk).not.toHaveBeenCalled();
    cleanup.push(store.subscribe(rowId(0), rows[0], listener));
    stopWaiting();
    await pass(50);
    expect(colorOf(0)).toBe('Green');
  });

  it('are left out for a row that the server cannot know, and there for the others', async () => {
    cleanup.push(store.subscribe('draft', rows[0], () => undefined));
    await pass(1_000);
    expect(mockAsk).not.toHaveBeenCalled();
    show(0);
    await pass(50);
    expect(askedRows(0)).toEqual([0]);
    expect(colorOf(0)).toBe('Green');
  });

  it('are asked for whatever digits the id of a row has', async () => {
    // Rows that the server makes for an app are named by a hash, which is no UUID of any version.
    const id = 'cd0607aa-a501-e68b-07b3-28a23abfb520';

    cleanup.push(store.subscribe(id, rows[0], () => undefined));
    await pass(50);
    expect(request(0).rows.map((row) => row.id)).toEqual([id]);
    expect(store.getColors(id)?.color).toBe('Green');
  });

  it('are asked for again when the answer ends, but not by everybody in the same second', async () => {
    mockAsk.mockImplementation(async (body) => ({
      ...answerTo(body),
      valid_until: (JSON.parse(body) as RowColorsRequest).now + 3_600,
    }));
    show(0, 1);
    // An hour, and half of the minute in which all others ask as well.
    await pass(3_600_000 + 29_000);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    await pass(2_000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect(askedRows(1)).toEqual([0, 1]);
    expect(request(1).now).toBe(request(0).now + 3_630);
    await pass(3_600_000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    await pass(60_000);
    expect(mockAsk).toHaveBeenCalledTimes(3);
  });

  it('are asked for again only for the rows whose answer ends', async () => {
    const end = Math.floor(NOW.getTime() / 1000) + 600;

    show(0);
    await pass(1_000);
    mockAsk.mockImplementation(async (body) => ({ ...answerTo(body), valid_until: end }));
    show(1);
    await pass(660_000);
    // The end has passed by then, so the second answer cannot end once more.
    expect(mockAsk.mock.calls.map((_, call) => askedRows(call))).toEqual([[0], [1], [1]]);
    await pass(3_600_000);
    expect(mockAsk).toHaveBeenCalledTimes(3);
  });

  it('need no look at the clock if no answer ends, or nobody looks at the rows', async () => {
    const { hide } = show(0);

    await pass(1_000);
    expect(jest.getTimerCount()).toBe(0);
    mockAsk.mockImplementation(async (body) => ({ ...answerTo(body), valid_until: Math.floor(Date.now() / 1000) + 90 }));
    setDone(0, 'No');
    await pass(1_000);
    expect(jest.getTimerCount()).toBe(1);
    hide();
    await pass(600_000);
    expect(jest.getTimerCount()).toBe(0);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    // Whoever comes back sees the present colors.
    show(0);
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(3);
  });

  it('are asked for soon after a night in which the computer slept', async () => {
    const morning = new Date(2026, 11, 27, 9, 0);

    mockAsk.mockImplementation(async (body) => ({
      ...answerTo(body),
      valid_until: new Date(2026, 11, 27).getTime() / 1000,
    }));
    show(0);
    await pass(1_000);
    // The page stays in view, and its timers stand still.
    jest.setSystemTime(morning);
    await pass(61_000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect(request(1).now).toBeGreaterThanOrEqual(Math.floor(morning.getTime() / 1000));
  });

  it('are asked for soon after the clock got another time zone', async () => {
    mockAsk.mockImplementation(async (body) => ({
      ...answerTo(body),
      valid_until: new Date(2026, 11, 27).getTime() / 1000,
    }));
    show(0);
    await pass(1_000);
    jest
      .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ timeZone: 'Pacific/Apia' } as Intl.ResolvedDateTimeFormatOptions);
    await pass(61_000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect(request(1).timezone).toBe('Pacific/Apia');
    await pass(3_600_000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
  });

  it.each([undefined, 'Etc/Unknown', '+00:00', '-03:30'])(
    'are asked for in UTC if the time zone is %s',
    async (timeZone) => {
      jest
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);
      show(0);
      await pass(50);
      expect(request(0).timezone).toBe('UTC');
    }
  );

  describe('after the clock was set back', () => {
    const yesterday = new Date(2026, 11, 25, 17, 30);

    beforeEach(async () => {
      show(0, 1);
      await pass(1_000);
      mockAsk.mockImplementation(async (body) => ({
        ...answerTo(body),
        valid_until: new Date(2026, 11, 27).getTime() / 1000,
      }));
      show(2);
      await pass(1_000);
      expect(mockAsk).toHaveBeenCalledTimes(2);
      jest.setSystemTime(yesterday);
    });

    it('change with the cells as soon as ever', async () => {
      setDone(1, 'Yes');
      await pass(300);
      expect(colorOf(1)).toBe('Green');
    });

    it.each([
      ['', () => undefined],
      [', also if other rows are asked about first', () => setDone(1, 'Yes')],
    ])('are asked for again if they depend on the time%s', async (_, edit) => {
      edit();
      await pass(61_000);
      const askedLater = mockAsk.mock.calls.slice(2).flatMap((_call, index) => askedRows(index + 2));

      expect(askedLater).toContain(2);
      expect(askedLater).not.toContain(0);
      expect(request(mockAsk.mock.calls.length - 1).now).toBeLessThan(yesterday.getTime() / 1000 + 61);
      const { length } = mockAsk.mock.calls;

      await pass(3_600_000);
      expect(mockAsk).toHaveBeenCalledTimes(length);
    });
  });

  it('are asked for once more if the answer had ended before it came', async () => {
    const waiting = holdAnswers();
    const end = Math.floor(NOW.getTime() / 1000) + 5;

    show(0);
    await pass(50);
    await pass(40_000);
    waiting[0].answer({ ...answerTo(waiting[0].body), valid_until: end });
    await pass(300);
    expect(waiting).toHaveLength(2);
    waiting[1].answer({ ...answerTo(waiting[1].body, 'Pink'), valid_until: end });
    await pass(3_600_000);
    expect(colorOf(0)).toBe('Pink');
    expect(waiting).toHaveLength(2);
  });

  it('wait until the page is looked at', async () => {
    const hidden = jest.spyOn(document, 'hidden', 'get').mockReturnValue(true);

    mockAsk.mockImplementation(async (body) => ({
      ...answerTo(body),
      valid_until: new Date(2026, 11, 27).getTime() / 1000,
    }));
    show(0);
    await pass(5_000);
    expect(mockAsk).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await pass(0);
    expect(mockAsk).toHaveBeenCalledTimes(1);

    // A computer that slept over midnight asks at once.
    hidden.mockReturnValue(true);
    jest.setSystemTime(new Date(2026, 11, 27, 8, 0));
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(2);
  });

  it('are asked for only if the server has them, as far as it says that', async () => {
    const say = (state: Parameters<typeof updateServerInfo>[1]) => updateServerInfo(getCloudBaseURL(), state);
    const offer = (enable_conditional_colors?: boolean) =>
      say({ status: 'available', info: { enable_conditional_colors } } as Parameters<typeof updateServerInfo>[1]);

    offer(undefined);
    show(0);
    await pass(5_000);
    say({ status: 'unsupported' });
    await pass(5_000);
    expect(mockAsk).not.toHaveBeenCalled();
    offer(true);
    await pass(300);
    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(colorOf(0)).toBe('Green');
  });

  it('are asked for again when it becomes known what a rollup collects', async () => {
    const collect = (ty: FieldType) => {
      const target = fieldsOf(databaseDoc({ fields: { target: { id: 'target', ty, type_option: {} } } }))!.get('target');

      rememberRollupTarget(fieldsOf(doc)!.get('hours'), target);
    };

    addField({
      id: 'hours',
      ty: FieldType.Rollup,
      type_option: { [FieldType.Rollup]: { relation_field_id: 'tasks', target_field_id: 'target' } },
    });
    settings().set('another', 'hours');
    show(0);
    await pass(1_000);
    expect(request(0)).not.toHaveProperty('rollup_targets');
    collect(FieldType.Number);
    await pass(1_000);
    expect(mockAsk).toHaveBeenCalledTimes(2);
    expect(request(1).rollup_targets).toEqual({ hours: { id: 'target', ty: FieldType.Number, type_option: {} } });
    collect(FieldType.Checkbox);
    await pass(1_000);
    expect(request(2).rollup_targets).toMatchObject({ hours: { ty: FieldType.Checkbox } });
  });

  describe('that depend on what only related databases tell', () => {
    const three: ComputedColorValue = { type: 'number', number: 3, text: '3' };
    const none: ComputedColorValue = { type: 'related', rows: [], text: '' };
    const property = (id: string, ty: FieldType) => ({ id, name: id, ty, type_option: {} });
    let related: Record<string, YDoc>;
    let failures: Record<string, unknown>;
    let loadView: jest.Mock<Promise<YDoc | null>, [string]>;
    const open = async () => {
      const close = store.loadTypesWith({ loadView, getViewIdFromDatabaseId: async (view) => view });

      cleanup.push(close);
      await pass(0);
      return close;
    };

    beforeEach(() => {
      related = {
        tasks: databaseDoc({
          id: 'tasks',
          fields: {
            hours: property('hours', FieldType.Number),
            steps: relation('steps'),
            ready: formula('ready', 'prop("steps").first().prop("done")'),
          },
        }),
        steps: databaseDoc({ id: 'steps', fields: { done: property('done', FieldType.Checkbox) } }),
      };
      failures = {};
      loadView = jest.fn(async (id) => {
        if (failures[id]) throw failures[id];
        return related[id];
      });
      addField(relation('tasks'));
      addField(formula('first', 'prop("tasks").first().prop("hours")'));
      addField(rollup('list', 'tasks', 'ready', { show_as: RollupDisplayMode.OriginalList }));
      settings().set('another', ['first', 'list']);
    });

    it('are asked for once more when that is known, and again when it changes', async () => {
      show(0, 1);
      await pass(1_000);
      expect(request(0)).not.toHaveProperty('formula_types');
      expect(request(0)).not.toHaveProperty('rollup_targets');
      await open();
      await pass(1_000);
      expect(mockAsk).toHaveBeenCalledTimes(2);
      expect(request(1).formula_types).toEqual({ first: FieldType.Number });
      expect(request(1).rollup_targets).toEqual({ list: { id: 'ready', ty: FieldType.Checkbox, type_option: {} } });
      expect(askedRows(1)).toEqual([0, 1]);

      // Another value of this type is only about its row.
      store.setComputed(rowId(1), 'first', three);
      await pass(1_000);
      expect(mockAsk).toHaveBeenCalledTimes(3);
      expect(askedRows(2)).toEqual([1]);
      // An empty one can be of any type.
      (fieldsOf(related.tasks)!.get('hours') as unknown as Y.Map<unknown>).set(YjsDatabaseKey.type, FieldType.RichText);
      store.setComputed(rowId(1), 'first', { type: 'text', text: '' });
      await pass(0);
      await pass(1_000);
      expect(mockAsk).toHaveBeenCalledTimes(4);
      expect(request(3).formula_types).toEqual({ first: FieldType.RichText });
      expect(askedRows(3)).toEqual([0, 1]);
    });

    it('are asked for once if that is known by then', async () => {
      await open();
      show(0);
      await pass(1_000);
      expect(mockAsk).toHaveBeenCalledTimes(1);
      expect(request(0)).toMatchObject({ formula_types: { first: FieldType.Number }, rollup_targets: { list: {} } });
    });

    it('are decided although nobody may read what a rollup lists', async () => {
      failures.steps = NOT_FOUND.error;
      await open();
      show(0);
      store.setComputed(rowId(0), 'list', none);
      await pass(1_000);
      expect(request(0).rollup_targets).toEqual({ list: { id: 'ready', ty: FieldType.RichText, type_option: {} } });
      delete failures.steps;
      await pass(60_000);
      expect(mockAsk).toHaveBeenCalledTimes(2);
      expect(request(1).rollup_targets).toMatchObject({ list: { ty: FieldType.Checkbox } });
    });

    it('wait for a related database that cannot be reached', async () => {
      failures.steps = CONNECTION_LOST;
      await open();
      show(0);
      store.setComputed(rowId(0), 'list', none);
      await pass(1_000);
      expect(request(0)).not.toHaveProperty('rollup_targets');
      expect(request(0).formula_types).toEqual({ first: FieldType.Number });
      delete failures.steps;
      window.dispatchEvent(new Event('online'));
      await pass(1_000);
      expect(request(1).rollup_targets).toMatchObject({ list: { ty: FieldType.Checkbox } });
    });

    it('open no database for a view that is closed, or if the server has no colors', async () => {
      const say = (state: Parameters<typeof updateServerInfo>[1]) => updateServerInfo(getCloudBaseURL(), state);

      say({ status: 'unsupported' });
      const close = await open();

      show(0);
      await pass(1_000);
      expect(loadView).not.toHaveBeenCalled();
      failures.tasks = CONNECTION_LOST;
      say(SERVER_INFO_LOADING);
      await pass(1_000);
      expect(loadView).toHaveBeenCalled();
      close();
      loadView.mockClear();
      await pass(60_000);
      expect(loadView).not.toHaveBeenCalled();
    });
  });

  it('stay for the next time when the view is left, and the running request ends', async () => {
    const waiting = holdAnswers();

    show(0);
    await pass(50);
    const signal = mockAsk.mock.calls[0][1] as AbortSignal;

    cleanup.forEach((stop) => stop());
    expect(signal.aborted).toBe(true);
    waiting[0].fail(CONNECTION_LOST);
    await pass(60_000);
    expect(mockAsk).toHaveBeenCalledTimes(1);

    mockAsk.mockImplementation(async (body) => answerTo(body));
    expect(rowColorStore(doc, VIEW_ID)).toBe(store);
    cleanup = [store.start()];
    show(0);
    await pass(300);
    expect(colorOf(0)).toBe('Green');
  });
});
