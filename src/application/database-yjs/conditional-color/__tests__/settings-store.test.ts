import * as Y from 'yjs';

import { ERROR_CODE } from '@/application/constants';
import {
  BUSY,
  CONNECTION_LOST,
  databaseDoc,
  serverError,
  VIEW_ID,
  viewIn,
} from '@/application/database-yjs/__tests__/database-documents';
import { plainToYCondition } from '@/application/database-yjs/dashboard-private';
import { FieldType } from '@/application/database-yjs/database.type';
import { getOrCreateDatabaseHistoryManager } from '@/application/database-yjs/history';
import {
  ColorSettingsAnswer,
  ColorSettingsEdit,
  ColorSettingsRequest,
  getColorSettings,
} from '@/application/services/js-services/http/conditional-color-api';
import { YDoc } from '@/application/types';
import { Log } from '@/utils/log';

import { ColorSettingsStore, colorSettingsStore } from '../settings-store';
import { fieldsOf } from '../view-parts';

import { changeRule, dropRule, fakeRules, FakeSettings, storedRule } from './fake-settings';

jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('@/application/services/js-services/http/conditional-color-api', () => ({
  ...jest.requireActual('@/application/services/js-services/http/conditional-color-api'),
  getColorSettings: jest.fn(),
}));

const mockAsk = jest.mocked(getColorSettings);

const PROJECTS = 'projects';
const LOADERS = {};

const fields = {
  title: { id: 'title', name: 'Task', ty: FieldType.RichText, type_option: { [FieldType.RichText]: { data: 'x' } } },
  tags: { id: 'tags', name: 'Tags', ty: FieldType.MultiSelect, type_option: {} },
  total: {
    id: 'total',
    name: 'Total',
    ty: FieldType.Formula,
    type_option: { [FieldType.Formula]: { expression: '1 + 1' } },
  },
  project: {
    id: 'project',
    ty: FieldType.Relation,
    type_option: { [FieldType.Relation]: { database_id: PROJECTS } },
  },
  due: {
    id: 'due',
    ty: FieldType.Rollup,
    type_option: { [FieldType.Rollup]: { relation_field_id: 'project', target_field_id: 'date', show_as: 1 } },
  },
};

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

describe('the color settings of a view', () => {
  let doc: YDoc;
  let server: FakeSettings;
  let store: ColorSettingsStore;
  let closings: (() => void)[];

  const view = () => viewIn(doc) as unknown as Y.Map<unknown>;
  const stored = (id: string) => storedRule(view(), id);
  const open = (loaders = LOADERS) => {
    const close = store.open(loaders);

    closings.push(close);
    return close;
  };

  const rule = (id: string) => store.getSettings().rules.find((shown) => shown.id === id);
  const order = () => store.getSettings().rules.map(({ id }) => id);
  const send = (edit: ColorSettingsEdit) => store.edit(edit, LOADERS);
  /** Holds the answers back until the test gives them. */
  const holdAnswers = () => {
    const waiting: { request: ColorSettingsRequest; answer: () => Promise<void>; signal?: AbortSignal }[] = [];

    mockAsk.mockImplementation(
      (request, signal) =>
        new Promise<ColorSettingsAnswer>((resolve) => {
          const answer = async () => {
            resolve(await server.answer(request));
            await pass(0);
          };

          waiting.push({ request, answer, signal });
        })
    );
    return waiting;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);
    jest.spyOn(Log, 'warn').mockImplementation(() => undefined);
    doc = databaseDoc({
      view: fakeRules({
        a: { field: 'title', content: 'x', color: 'Green' },
        b: { field: 'tags', content: ['low'] },
        c: { field: 'title' },
      }),
      fields,
    });
    server = new FakeSettings({ title: 'text', tags: 'options' });
    mockAsk.mockReset();
    mockAsk.mockImplementation(server.answer);
    store = colorSettingsStore(doc, VIEW_ID);
    closings = [];
  });

  afterEach(() => {
    closings.forEach((close) => close());
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('are described by the server', () => {
    it('as soon as they are opened, from what the view and its database have', async () => {
      expect(store.getSettings()).toEqual({ rules: [], fieldIds: [], canAdd: false, state: 'loading' });
      open();
      await pass(0);
      expect(server.requests).toHaveLength(1);
      const [{ view, fields: asked, formula_types, edit }] = server.requests;

      expect(Object.keys(view).sort()).toEqual(['later', 'layout']);
      // The settings of a property only matter for a rollup.
      expect(asked).toEqual([
        { id: 'title', ty: FieldType.RichText, type_option: {} },
        { id: 'tags', ty: FieldType.MultiSelect, type_option: {} },
        { id: 'total', ty: FieldType.Formula, type_option: {} },
        { id: 'project', ty: FieldType.Relation, type_option: {} },
        { id: 'due', ty: FieldType.Rollup, type_option: fields.due.type_option },
      ]);
      expect(formula_types).toEqual({ total: FieldType.Number });
      expect(edit).toBeUndefined();
      expect(store.getSettings()).toMatchObject({
        rules: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
        fieldIds: ['title', 'tags', 'total', 'project', 'due'],
        canAdd: true,
        state: 'ready',
      });
    });

    it('once for everybody who shows them, and not again as long as nothing changes', async () => {
      const close = open();

      open();
      await pass(1_000);
      close();
      closings.forEach((close) => close());
      open();
      await pass(1_000);
      expect(colorSettingsStore(doc, VIEW_ID)).toBe(store);
      expect(server.requests).toHaveLength(1);
      expect(store.getSettings().state).toBe('ready');
    });

    it('again after somebody else has changed something that they depend on', async () => {
      open();
      await pass(0);
      // The name of a property, its options and the filters of the view have nothing to do with them.
      (fieldsOf(doc)!.get('tags') as unknown as Y.Map<unknown>).set('name', 'Labels');
      (fieldsOf(doc)!.get('tags') as unknown as Y.Map<unknown>).set('type_option', plainToYCondition({ 4: {} }));
      view().set('filters', new Y.Array());
      await pass(1_000);
      expect(server.requests).toHaveLength(1);

      changeRule(view(), 'a', 'partA', 'two');
      dropRule(view(), 'b');
      (fieldsOf(doc)!.get('title') as unknown as Y.Map<unknown>).set('ty', FieldType.URL);
      await pass(1_000);
      expect(server.requests).toHaveLength(2);
      expect(order()).toEqual(['a', 'c']);
      expect(rule('a')?.summary).toBe('A is two with {value}');

      for (const change of [
        () => view().set('layout', 1),
        () => fieldsOf(doc)!.delete('tags'),
        () => view().set('something', plainToYCondition({ else: [1] })),
      ]) {
        change();
        await pass(1_000);
      }

      expect(server.requests).toHaveLength(5);
    });

    it('with what changed while they were closed', async () => {
      open()();
      await pass(1_000);
      open()();
      dropRule(view(), 'a');
      await pass(1_000);
      expect(server.requests).toHaveLength(0);
      open();
      await pass(0);
      expect(server.requests).toHaveLength(1);
      expect(order()).toEqual(['b', 'c']);
    });

    it('not at all as long as nobody can read what they depend on', async () => {
      const total = fieldsOf(doc)!.get('total') as unknown as Y.Map<unknown>;
      const typeOption = total.get('type_option') as Y.Map<unknown>;

      total.set('type_option', 'unreadable');
      open();
      await pass(1_000);
      expect(server.requests).toHaveLength(0);
      expect(store.getSettings().state).toBe('failed');
      total.set('type_option', typeOption.clone());
      window.dispatchEvent(new Event('online'));
      await pass(0);
      expect(store.getSettings().state).toBe('ready');
    });

    it('later, if the server cannot do it now', async () => {
      const onChange = jest.fn();

      store.subscribe(onChange);
      mockAsk.mockRejectedValue(CONNECTION_LOST);
      const close = open();

      // After one second, two and four.
      await pass(6_900);
      expect(store.getSettings().state).toBe('loading');
      await pass(200);
      expect(mockAsk).toHaveBeenCalledTimes(4);
      expect(store.getSettings().state).toBe('failed');
      await pass(600_000);
      expect(mockAsk).toHaveBeenCalledTimes(4);

      mockAsk.mockImplementation(server.answer);
      close();
      open();
      expect(store.getSettings().state).toBe('loading');
      await pass(0);
      expect(store.getSettings().state).toBe('ready');

      // What is shown stays, but it may be out of date.
      mockAsk.mockRejectedValue(serverError(ERROR_CODE.INVALID_REQUEST));
      dropRule(view(), 'a');
      await pass(200);
      expect(store.getSettings()).toMatchObject({ state: 'failed', rules: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] });
      mockAsk.mockImplementation(server.answer);
      window.dispatchEvent(new Event('online'));
      await pass(0);
      expect(store.getSettings()).toMatchObject({ state: 'ready', rules: [{ id: 'b' }, { id: 'c' }] });
    });
  });

  describe('change with an edit', () => {
    beforeEach(async () => {
      open();
      await pass(0);
      server.requests.length = 0;
      mockAsk.mockClear();
    });

    it('which is stored as the answer says, and needs no further question', async () => {
      const outcome = send({ type: 'choose', id: 'a', about: rule('a')?.about, part: 'partA', choice: 'two' });

      await expect(outcome).resolves.toEqual({});
      expect(stored('a')).toMatchObject({ partA: 'two' });
      expect(rule('a')?.parts[0].choice).toBe('two');
      await pass(1_000);
      expect(server.requests).toHaveLength(1);
    });

    it('which can add a rule, and tells its id', async () => {
      const { added } = await send({ type: 'add', field_id: 'tags' });

      expect(added).toBe('new-0');
      expect(order()).toEqual(['a', 'b', 'c', 'new-0']);
      expect(stored('new-0')).toMatchObject({ field: 'tags' });
    });

    it.each<[string, ColorSettingsEdit, () => unknown, unknown]>([
      [
        'a text',
        { type: 'set_value', id: 'a', about: { field: 'title', partA: 'one' }, control: 'text', content: 'y' },
        () => rule('a')?.value?.content,
        'y',
      ],
      [
        'an item that is chosen',
        { type: 'toggle', id: 'b', about: { field: 'tags', partA: 'one' }, control: 'options', item: 'high', on: true },
        () => rule('b')?.value?.content,
        ['low', 'high'],
      ],
      [
        'an item that is no longer chosen',
        { type: 'toggle', id: 'b', about: { field: 'tags', partA: 'one' }, control: 'options', item: 'low', on: false },
        () => rule('b')?.value?.content,
        [],
      ],
      ['a color', { type: 'set_color', id: 'a', color: 'Pink' }, () => rule('a')?.color, 'Pink'],
      ['no color', { type: 'set_color', id: 'a', color: null }, () => rule('a')?.color, null],
      ['the switch', { type: 'match_option', id: 'b', on: true }, () => rule('b')?.matches_option, true],
      [
        'a choice',
        { type: 'choose', id: 'a', about: { field: 'title', partA: 'one' }, part: 'partA', choice: 'two' },
        () => rule('a')?.parts[0],
        expect.objectContaining({ choice: 'two', text: 'Two' }),
      ],
      [
        'a target',
        { type: 'choose', id: 'a', about: { field: 'title', partA: 'one' }, part: 'partB', choice: 'two' },
        () => rule('a')?.target,
        expect.objectContaining({ choice: 'two', text: 'Two' }),
      ],
      ['another place', { type: 'move', id: 'c', before: 'a' }, order, ['c', 'a', 'b']],
      ['the last place', { type: 'move', id: 'a', before: null }, order, ['b', 'c', 'a']],
      ['a deletion', { type: 'delete', id: 'b' }, order, ['a', 'c']],
    ])('at once: %s', async (name, edit, read, value) => {
      const onChange = jest.fn();

      store.subscribe(onChange);
      const outcome = send(edit);

      expect(read()).toEqual(value);
      await outcome;
      expect(read()).toEqual(value);
      expect(server.edits).toEqual([edit]);
      await pass(1_000);
      expect(read()).toEqual(value);
      expect(server.requests).toHaveLength(1);
      // Neither the answer nor the document that it changed shows anything else.
      expect(onChange).toHaveBeenCalledTimes(name === 'the switch' || name === 'a choice' ? 2 : 1);
    });

    it.each<[string, ColorSettingsEdit]>([
      ['a choice', { type: 'choose', id: 'a', about: { field: 'title', partA: 'one' }, part: 'partA', choice: 'two' }],
      ['another property', { type: 'set_field', id: 'a', field_id: 'tags' }],
    ])('which says until the answer is there that the parts of a rule are changing: %s', async (_, edit) => {
      const waiting = holdAnswers();
      const isChanging = () => ['a', 'b', 'c'].map((id) => rule(id)?.isChanging ?? false);

      void send(edit);
      void send({ type: 'set_color', id: 'a', color: 'Pink' });
      expect(isChanging()).toEqual([true, false, false]);
      await pass(0);
      await waiting[0].answer();
      expect(isChanging()).toEqual([false, false, false]);
      expect(rule('a')?.color).toBe('Pink');
    });

    it('whose color the server chooses, once it has done that', async () => {
      void send({ type: 'match_option', id: 'b', on: true });
      await pass(0);
      const outcome = send({ type: 'match_option', id: 'b', on: false });

      expect(rule('b')).toMatchObject({ matches_option: false, color: undefined });
      await outcome;
      expect(rule('b')).toMatchObject({ matches_option: false, color: 'Blue' });
    });

    it.each<[string, ColorSettingsEdit]>([
      ['Match option', { type: 'match_option', id: 'b', on: true }],
      ['This property', { type: 'choose', id: 'b', about: null, part: 'target', choice: 'cell' }],
    ])('does not apply a queued %s to a different primary property', async (_, edit) => {
      const waiting = holdAnswers();

      void send({ type: 'set_color', id: 'a', color: 'Pink' });
      const outcome = send(edit);
      const later = send({ type: 'set_color', id: 'c', color: 'Blue' });

      changeRule(view(), 'b', 'field', 'title');
      await waiting[0].answer();
      mockAsk.mockImplementation(server.answer);
      await waiting[1].answer();
      await expect(outcome).resolves.toEqual({ message: '{grid.row.textSaveFailed}' });
      await later;
      expect(stored('b')).not.toHaveProperty('follows');
      expect(stored('b')).not.toHaveProperty('target');
      expect(rule('b')).toMatchObject({ field_id: 'title', matches_option: false });
      expect(stored('a')?.color).toBe('Pink');
      expect(stored('c')?.color).toBe('Blue');
    });

    it('accepts a cell target that deliberately promotes a different property', async () => {
      mockAsk.mockImplementationOnce(async (request) => {
        const answer = await server.answer(request);
        const rule = answer.rules.find(({ id }) => id === 'b')!;

        rule.field_id = 'title';
        return { ...answer, writes: [{ path: ['later', 'rules', 'b', 'field'], value: 'title' }] };
      });
      await expect(send({ type: 'set_target_field', id: 'b', field_id: 'title' })).resolves.toEqual({});
      expect(rule('b')?.field_id).toBe('title');
      expect(stored('b')?.field).toBe('title');
    });

    it('rechecks the primary property if a peer changes it during Match option', async () => {
      mockAsk.mockImplementationOnce(async (request) => {
        const answer = await server.answer(request);

        changeRule(view(), 'b', 'field', 'title');
        return answer;
      });
      const outcome = send({ type: 'match_option', id: 'b', on: true });

      await expect(outcome).resolves.toEqual({ message: '{grid.row.textSaveFailed}' });
      await pass(0);
      expect(stored('b')).not.toHaveProperty('follows');
      expect(rule('b')?.field_id).toBe('title');
    });

    it('one after the other, each from what the document has after the one before', async () => {
      const waiting = holdAnswers();

      void send({ type: 'set_color', id: 'a', color: 'Pink' });
      void send({ type: 'delete', id: 'b' });
      void send({ type: 'move', id: 'c', before: 'a' });
      expect(order()).toEqual(['c', 'a']);
      await pass(0);
      expect(waiting).toHaveLength(1);
      await waiting[0].answer();
      expect(waiting).toHaveLength(2);
      expect(waiting[1].request.view.later).toMatchObject({ rules: { a: { color: 'Pink' } } });
      expect(rule('a')?.color).toBe('Pink');
      expect(order()).toEqual(['c', 'a']);
      await waiting[1].answer();
      expect(waiting[2].request.view.later).toMatchObject({ ids: ['a', 'c'] });
      await waiting[2].answer();
      await pass(1_000);
      expect(waiting).toHaveLength(3);
      expect(order()).toEqual(['c', 'a']);
    });

    it('without the texts that were typed over before it was their turn', async () => {
      const waiting = holdAnswers();
      const about = { field: 'title', partA: 'one' };
      const type = (id: string, content: string) => send({ type: 'set_value', id, about, control: 'text', content });
      const outcomes = [type('a', 'u'), type('a', 'ur'), type('a', 'urgent'), type('c', 'late'), type('a', 'urgent!')];

      await pass(0);
      for (let turn = 0; turn < 4; turn += 1) await waiting[turn].answer();
      expect(server.edits.map((edit) => 'content' in edit && edit.content)).toEqual(['u', 'urgent', 'late', 'urgent!']);
      await expect(Promise.all(outcomes)).resolves.toHaveLength(5);
      expect(stored('a')).toMatchObject({ content: 'urgent!' });
    });

    it('next to what others change meanwhile', async () => {
      const waiting = holdAnswers();

      void send({ type: 'set_color', id: 'a', color: 'Pink' });
      await pass(0);
      changeRule(view(), 'b', 'partA', 'three');
      await waiting[0].answer();
      expect(stored('a')).toMatchObject({ color: 'Pink' });
      expect(stored('b')).toMatchObject({ partA: 'three' });
      expect(waiting).toHaveLength(2);
      expect(waiting[1].request).not.toHaveProperty('edit');
      await waiting[1].answer();
      expect(rule('b')?.parts[0].choice).toBe('three');
      await pass(1_000);
      expect(waiting).toHaveLength(2);
    });

    it('unless it does not fit any more, which only a message tells', async () => {
      const about = rule('a')?.about;

      dropRule(view(), 'a');
      await expect(send({ type: 'choose', id: 'a', about, part: 'partA', choice: 'three' })).resolves.toEqual({});
      expect(rule('a')).toBeUndefined();
      server.message = '{some.key}';
      await expect(send({ type: 'add', field_id: 'title' })).resolves.toEqual({ message: '{some.key}' });
      expect(order()).toEqual(['b', 'c']);
    });

    it('without waiting for a description, which its answer replaces', async () => {
      const waiting = holdAnswers();

      dropRule(view(), 'c');
      await pass(100);
      expect(waiting).toHaveLength(1);
      mockAsk.mockImplementationOnce(server.answer);
      void send({ type: 'delete', id: 'a' });
      expect(waiting[0].signal?.aborted).toBe(true);
      // The request ends with an error then.
      await waiting[0].answer();
      await pass(1_000);
      expect(order()).toEqual(['b']);
    });

    it('as soon as the server has time, or not at all', async () => {
      mockAsk.mockRejectedValueOnce(BUSY).mockRejectedValueOnce({ ...CONNECTION_LOST, httpStatus: 503 });
      const outcome = send({ type: 'delete', id: 'a' });

      await pass(4_100);
      await expect(outcome).resolves.toEqual({});
      expect(stored('a')).toBeUndefined();

      mockAsk.mockReset();
      mockAsk.mockRejectedValue(serverError(ERROR_CODE.RETRY_LATER, { retryAfterSecs: 600 }));
      const outcomes = [send({ type: 'delete', id: 'b' }), send({ type: 'set_color', id: 'c', color: 'Pink' })];

      expect(order()).toEqual(['c']);
      await pass(14_900);
      expect(order()).toEqual(['c']);
      await pass(200);
      // The person learns it once. The second edit was made with the first one on the screen.
      await expect(Promise.all(outcomes)).resolves.toEqual([{ message: '{grid.row.textSaveFailed}' }, {}]);
      expect(mockAsk).toHaveBeenCalledTimes(4);
      expect(order()).toEqual(['b', 'c']);
      expect(rule('c')?.color).toBeNull();
      await pass(600_000);
      expect(mockAsk).toHaveBeenCalledTimes(4);
    });

    it('not at all if the server refuses it', async () => {
      mockAsk.mockRejectedValueOnce(serverError(ERROR_CODE.INVALID_REQUEST));
      await expect(send({ type: 'delete', id: 'a' })).resolves.toEqual({ message: '{grid.row.textSaveFailed}' });
      expect(mockAsk).toHaveBeenCalledTimes(1);
      expect(order()).toEqual(['a', 'b', 'c']);
    });

    it('also after the settings were closed, and then nothing is asked any more', async () => {
      const waiting = holdAnswers();
      const outcome = send({ type: 'delete', id: 'a' });

      closings.forEach((close) => close());
      await pass(0);
      changeRule(view(), 'b', 'partA', 'three');
      await waiting[0].answer();
      await outcome;
      expect(stored('a')).toBeUndefined();
      await pass(1_000);
      expect(waiting).toHaveLength(1);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('that undo leaves alone', async () => {
      const manager = getOrCreateDatabaseHistoryManager(doc);
      const { added } = await send({ type: 'add', field_id: 'title' });

      manager.undo();
      expect(stored(String(added))).toMatchObject({ field: 'title' });
    });
  });

  describe('need to know what a rollup collects', () => {
    let projects: YDoc;
    let loaded: number;
    const loadersThatTake = (ms: number) => ({
      getViewIdFromDatabaseId: async () => 'projects-view',
      loadView: async () => {
        loaded += 1;
        await new Promise((resolve) => setTimeout(resolve, ms));
        return projects;
      },
    });
    const collected = (call: number) => mockAsk.mock.calls[call][0].rollup_targets;

    beforeEach(() => {
      loaded = 0;
      projects = databaseDoc({ fields: { date: { id: 'date', ty: FieldType.DateTime, type_option: {} } } });
    });

    it('before they are described, if one is in them', async () => {
      open(loadersThatTake(100));
      await pass(50);
      // None of the rules is about it.
      expect(loaded).toBe(0);
      expect(server.requests).toHaveLength(1);
      changeRule(view(), 'a', 'field', 'due');
      await pass(150);
      expect(server.requests).toHaveLength(1);
      await pass(100);
      expect(server.requests).toHaveLength(2);
      expect(collected(1)).toEqual({ due: { id: 'date', ty: FieldType.DateTime, type_option: {} } });
      await pass(1_000);
      expect([loaded, server.requests.length]).toEqual([1, 2]);
    });

    it('but not for long, and follow later', async () => {
      changeRule(view(), 'a', 'field', 'due');
      open(loadersThatTake(3_000));
      await pass(1_900);
      expect(server.requests).toHaveLength(0);
      await pass(200);
      expect(server.requests).toHaveLength(1);
      expect(collected(0)).toBeUndefined();
      await pass(1_100);
      expect(server.requests).toHaveLength(2);
      expect(collected(1)).toHaveProperty('due');
    });

    it('before one is chosen, however long that takes', async () => {
      open();
      await pass(0);
      const outcome = store.edit({ type: 'add', field_id: 'due' }, loadersThatTake(5_000));

      await pass(4_900);
      expect(server.edits).toEqual([]);
      await pass(200);
      await outcome;
      expect(server.edits).toHaveLength(1);
      expect(collected(1)).toHaveProperty('due');
    });

    it('before a rule gets one, and its parts wait that long', async () => {
      open();
      await pass(0);
      void store.edit({ type: 'set_field', id: 'a', field_id: 'due' }, loadersThatTake(5_000));
      await pass(4_900);
      expect(rule('a')?.isChanging).toBe(true);
      expect(server.edits).toEqual([]);
      await pass(200);
      expect(rule('a')?.isChanging).toBeUndefined();
      expect(rule('a')?.field_id).toBe('due');
    });

    describe('and what a formula returns that reads related pages', () => {
      const typesOf = (call: number) => mockAsk.mock.calls[call][0].formula_types;
      const options = () => (fieldsOf(doc) as unknown as Y.Map<Y.Map<Y.Map<Y.Map<unknown>>>>).get('end')!;
      const setExpression = (expression: string) =>
        options().get('type_option')!.get(String(FieldType.Formula))!.set('expression', expression);

      beforeEach(() => {
        projects = databaseDoc({
          id: PROJECTS,
          fields: {
            date: { id: 'date', name: 'date', ty: FieldType.DateTime, type_option: {} },
            hours: { id: 'hours', name: 'hours', ty: FieldType.Number, type_option: {} },
          },
        });
        const end = {
          id: 'end',
          ty: FieldType.Formula,
          type_option: { [FieldType.Formula]: { expression: 'prop("project").first().prop("date")' } },
        };

        (fieldsOf(doc) as unknown as Y.Map<unknown>).set('end', plainToYCondition(end));
      });

      it('before it is chosen', async () => {
        open();
        await pass(0);
        expect(typesOf(0)).toEqual({ total: FieldType.Number });
        const outcome = store.edit({ type: 'add', field_id: 'end' }, loadersThatTake(5_000));

        await pass(4_900);
        expect(server.edits).toEqual([]);
        await pass(200);
        await outcome;
        expect(server.edits).toHaveLength(1);
        expect(typesOf(1)).toEqual({ total: FieldType.Number, end: FieldType.DateTime });
        expect(loaded).toBe(1);
      });

      it.each([
        ['before they are described, if one is in them', 100, [FieldType.DateTime]],
        ['but not for long, and follows later', 3_000, [undefined, FieldType.DateTime]],
      ])('%s', async (_, ms, types) => {
        changeRule(view(), 'a', 'field', 'end');
        open(loadersThatTake(ms));
        await pass(10_000);
        expect(mockAsk.mock.calls.map((_call, index) => typesOf(index)?.end)).toEqual(types);
        expect(loaded).toBe(1);
      });

      it('again after a change of the formula or of a related property', async () => {
        changeRule(view(), 'a', 'field', 'end');
        const loaders = loadersThatTake(100);
        const close = open(loaders);

        await pass(1_000);
        setExpression('prop("project").first().prop("hours")');
        await pass(1_000);
        expect(mockAsk.mock.calls.map((_call, index) => typesOf(index)?.end)).toEqual([
          FieldType.DateTime,
          FieldType.Number,
        ]);
        close();
        (fieldsOf(projects)!.get('hours') as unknown as Y.Map<unknown>).set('ty', FieldType.Checkbox);
        await pass(1_000);
        expect(mockAsk).toHaveBeenCalledTimes(2);
        open(loaders);
        await pass(1_000);
        expect(mockAsk).toHaveBeenCalledTimes(3);
        expect(typesOf(2)?.end).toBe(FieldType.Checkbox);
      });

      it('as soon as the related database can be opened', async () => {
        const { loadView, ...loaders } = loadersThatTake(100);
        let isReachable = false;

        changeRule(view(), 'a', 'field', 'end');
        open({
          ...loaders,
          loadView: async () => {
            if (!isReachable) throw CONNECTION_LOST;
            return loadView();
          },
        });
        await pass(1_000);
        expect(mockAsk).toHaveBeenCalledTimes(1);
        expect(typesOf(0)).toEqual({ total: FieldType.Number });
        isReachable = true;
        await pass(10_000);
        expect(mockAsk).toHaveBeenCalledTimes(2);
        expect(typesOf(1)?.end).toBe(FieldType.DateTime);
      });
    });

    it('which the server hears nothing about if the related database cannot be opened', async () => {
      open();
      await pass(0);
      await store.edit({ type: 'set_field', id: 'a', field_id: 'due' }, { loadView: async () => null });
      expect(server.edits).toHaveLength(1);
      expect(collected(1)).toBeUndefined();
    });
  });
});
