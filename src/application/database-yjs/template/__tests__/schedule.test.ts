import { v4 as uuid } from 'uuid';
import * as Y from 'yjs';

import { captureAtomicCreationOwner } from '@/application/atomic-creation/owner';
import { templateScheduleRequest } from '@/application/services/js-services/http/template-schedule-api';
import { YDatabase, YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import { TemplateSources } from '../../creation/row-template-graph-sources';
import { waitForDatabaseViewSource } from '../../creation/source-readiness';
import { serializeDatabaseRowTemplate } from '../codec';
import { blankTemplateBody, TemplateDraft } from '../draft';
import { NESTED_REPEAT_PREFIX } from '../metadata';
import {
  checkTemplateNesting,
  checkNewChildTemplate,
  LinkedTemplateError,
  openTemplateSchedule,
  RepeatRule,
  scheduleTimeZone,
  selectedWeekdays,
  TemplateChangedError,
  TemplateDepthError,
  validRule,
} from '../schedule';
import { DatabaseRowTemplateStore } from '../store';
import { DatabaseRowTemplate } from '../types';

import ownedGrid from './fixtures/desktop_owned_grid.json';

jest.unmock('lodash-es/isEqual');
jest.mock('@/application/atomic-creation/owner', () => ({ captureAtomicCreationOwner: jest.fn() }));
jest.mock('@/application/db', () => ({
  captureDatabaseStorageFence: async () => ({}),
  matchesDatabaseStorageFence: async () => true,
}));
jest.mock('@/application/services/js-services/http/template-schedule-api', () => ({
  templateScheduleRequest: jest.fn(),
}));
jest.mock('../../creation/source-readiness', () => ({
  readPersistedDatabaseSource: async () => new Uint8Array([0, 0]),
  waitForDatabaseViewSource: jest.fn(),
}));
const api = jest.mocked(templateScheduleRequest);
const sync = jest.mocked(waitForDatabaseViewSource);
const rule: RepeatRule = { frequency: 'weekly', interval: 2, start: '2028-02-29T09:45', timezone: 'Europe/Paris' };

function template(child?: DatabaseRowTemplate): DatabaseRowTemplate {
  const database = uuid(),
    view = uuid();

  return {
    templateId: uuid(),
    name: 'Standup',
    docViewId: uuid(),
    isDocumentEmpty: true,
    documentData: [1],
    embeddedDatabases: child
      ? [
          {
            sourceDatabaseId: database,
            sourceViewId: view,
            layoutType: 1,
            name: 'Projects',
            isLinked: false,
            rawData: JSON.stringify({
              database_id: database,
              views: [{ id: view }],
              fields: [],
              rows: [],
              row_templates_meta: { row_templates: JSON.stringify([serializeDatabaseRowTemplate(child)]) },
            }),
          },
        ]
      : [],
    createdAtMs: 1,
    updatedAtMs: 1,
    defaultCells: {},
  };
}

function setup(linked = false) {
  const databaseId = uuid(),
    workspaceId = uuid(),
    viewId = uuid();
  const databaseDoc = new Y.Doc({ guid: databaseId }) as YDoc;
  const database = new Y.Map() as YDatabase;

  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.id, databaseId);
  const store = new DatabaseRowTemplateStore(database);
  const item = store.upsert(template());
  const controller = new AbortController();
  const parent = { databaseId: uuid(), documentId: uuid(), depth: 1 };
  const scope = { workspaceId, database, databaseDoc, viewId, load: jest.fn(), assertCurrent: jest.fn() };
  const owner = { workspaceId, serverUrl: 'http://test.invalid', userId: uuid(), assertCurrent: scope.assertCurrent };

  jest.mocked(captureAtomicCreationOwner).mockReturnValue(owner);
  jest.spyOn(TemplateSources.prototype, 'mounts').mockResolvedValue([{ viewId, databaseId, linked }]);
  const open = (nested = false) =>
    openTemplateSchedule(scope, item.templateId, nested ? parent : null, controller.signal);

  return {
    open,
    owner,
    store,
    scope,
    item,
    databaseId,
    viewId,
    controller,
    key: NESTED_REPEAT_PREFIX + item.templateId,
    metas: database.get(YjsDatabaseKey.metas) as Y.Map<unknown>,
  };
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.resetAllMocks();
});

test.each(['daily', 'weekly', 'monthly', 'yearly'] as const)(
  'accepts %s and valid leap dates in IANA time zones',
  (frequency) => {
    expect(validRule({ ...rule, frequency })).toBe(true);
  }
);

test.each([
  { interval: 0 },
  { interval: 366 },
  { interval: 1.5 },
  { start: '2027-02-29T09:45' },
  { start: '2027-02-01T24:00' },
  { timezone: 'Unknown/Area' },
])('rejects invalid fields %p', (values) => expect(validRule({ ...rule, ...values })).toBe(false));

test.each([[], [0], [8], [1.5], [2, 2], [1, 3, 1], [null], ['2'], '2', 2, null].map((weekdays) => ({ weekdays })))(
  'rejects a malformed stored weekday selection %p',
  async (values) => {
    const { open } = setup();

    api.mockResolvedValueOnce(JSON.stringify({ ...rule, ...values }));
    await expect(open()).rejects.toThrow('Invalid stored repeat rule');
  }
);

test.each(['daily', 'monthly', 'yearly'] as const)('rejects weekday selections on %s rules', async (frequency) => {
  const { open } = setup();

  api.mockResolvedValueOnce('');
  const session = await open();

  await expect(session.save({ ...rule, frequency, weekdays: [2, 4] })).rejects.toThrow('Invalid schedule');
  expect(api).toHaveBeenCalledTimes(1);
  expect(sync).not.toHaveBeenCalled();
});

test('uses ISO weekdays from the wall-clock date, even across a DST gap or a large offset', () => {
  expect(selectedWeekdays({ ...rule, start: '2028-03-26T02:30' })).toEqual([7]);
  expect(selectedWeekdays({ ...rule, start: '2028-03-27T00:30', timezone: 'Pacific/Kiritimati' })).toEqual([1]);
  expect(validRule({ ...rule, weekdays: [1, 2, 3, 4, 5, 6, 7] })).toBe(true);
});

test('sorts one weekly rule on read and write and detects a worker dropping the chosen weekdays', async () => {
  const { open, viewId } = setup();
  const unsorted = { ...rule, weekdays: [4, 2] };
  const ordered = { ...rule, weekdays: [2, 4] };

  api
    .mockResolvedValueOnce(JSON.stringify(unsorted))
    .mockResolvedValueOnce(JSON.stringify(ordered))
    .mockResolvedValueOnce(JSON.stringify(rule));
  const session = await open();

  expect(session.rule).toEqual(ordered);
  await session.save(unsorted);
  expect(api.mock.calls[1][4]).toEqual({ view_id: viewId, settings: JSON.stringify(ordered) });
  expect(unsorted.weekdays).toEqual([4, 2]);
  await expect(session.save(ordered)).rejects.toThrow('Schedule was not saved');
});

test('owned schedules omit only the start weekday and keep explicit single and multiple days on reopen', async () => {
  const { open, key, metas } = setup();
  const session = await open(true);

  for (const weekdays of [[2], [4], [4, 2]]) {
    await session.save({ ...rule, weekdays });
    const expected = weekdays.length === 1 && weekdays[0] === 2 ? rule : { ...rule, weekdays: [...weekdays].sort() };

    expect(JSON.parse(JSON.parse(String(metas.get(key))).settings)).toEqual(expected);
    expect((await open(true)).rule).toEqual(expected);
  }
  expect(api).not.toHaveBeenCalled();
});

test('reads and changes only the authenticated Cloud rule, stopping does not wait for database sync', async () => {
  const { open, owner, databaseId, item, viewId, controller, metas, key } = setup();

  api.mockResolvedValueOnce('').mockResolvedValueOnce(JSON.stringify(rule)).mockResolvedValueOnce('');
  const session = await open();

  expect(session.rule).toBeNull();
  await session.save(rule);
  expect(sync).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenNthCalledWith(2, owner, databaseId, item.templateId, controller.signal, {
    view_id: viewId,
    settings: JSON.stringify(rule),
  });
  await session.save(null);
  expect(sync).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenLastCalledWith(owner, databaseId, item.templateId, controller.signal, {
    view_id: viewId,
    settings: '',
  });
  expect(metas.has(key)).toBe(false);
});

test.each([403, 404, 503])('a read failure (%i) cannot become a locally enabled schedule', async (status) => {
  const { open, metas, key } = setup();

  api.mockRejectedValueOnce({ httpStatus: status });
  await expect(open()).rejects.toEqual({ httpStatus: status });
  expect(metas.has(key)).toBe(false);
  expect(sync).not.toHaveBeenCalled();
});

test('an unavailable Cloud database or lost reply is a failure and the same draft can be retried', async () => {
  const { open, metas, key } = setup();

  api.mockResolvedValueOnce('').mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(JSON.stringify(rule));
  const session = await open();

  sync.mockRejectedValueOnce(new Error('sync'));
  await expect(session.save(rule)).rejects.toThrow('sync');
  expect(api).toHaveBeenCalledTimes(1);
  await expect(session.save(rule)).rejects.toThrow('offline');
  expect(metas.has(key)).toBe(false);
  await session.save(rule);
  expect(api).toHaveBeenCalledTimes(3);
});

test('a changed database restore generation or deleted template blocks a stale save', async () => {
  const { open, item, store, scope } = setup();

  api.mockResolvedValue('');
  const session = await open();

  scope.databaseDoc.databaseRestoreId = uuid();
  await expect(session.save(rule)).rejects.toThrow(TemplateChangedError);
  const next = await open();

  store.delete(item.templateId);
  await expect(next.save(rule)).rejects.toThrow(TemplateChangedError);
  expect(api).toHaveBeenCalledTimes(2);
});

test('owned schedules stay dormant through reopen, detect concurrent changes and can be stopped', async () => {
  const { open, key, metas, viewId } = setup();
  const first = await open(true);
  const second = await open(true);

  await first.save(rule);
  expect(JSON.parse(String(metas.get(key)))).toMatchObject({ settings: JSON.stringify(rule), view_id: viewId });
  await expect(second.save(null)).rejects.toThrow(TemplateChangedError);
  const reopened = await open(true);

  expect(reopened.rule).toEqual(rule);
  await reopened.save(null);
  expect(metas.has(key)).toBe(false);
  expect(api).not.toHaveBeenCalled();
});

test('linked template backings cannot acquire a dormant rule', async () => {
  const { open, key, metas } = setup(true);

  await expect(open(true)).rejects.toThrow(LinkedTemplateError);
  expect(metas.has(key)).toBe(false);
  expect(api).not.toHaveBeenCalled();
});

test('three levels are supported, but fourth-level and daily ownership are rejected', () => {
  const tree = template(template(template()));

  expect(() => checkTemplateNesting(tree, rule)).not.toThrow();
  expect(() => checkTemplateNesting(template(tree), { ...rule, frequency: 'monthly' })).toThrow(TemplateDepthError);
  expect(() => checkTemplateNesting(tree, { ...rule, frequency: 'daily' })).toThrow(TemplateDepthError);
  tree.embeddedDatabases[0].isLinked = true;
  expect(() => checkTemplateNesting(tree, { ...rule, frequency: 'daily' })).not.toThrow();
});

test.each(['Asia/Kathmandu', 'Asia/Katmandu', 'Europe/Kyiv', 'Etc/GMT+9', 'UTC'])(
  'retains the server spelling for %s independently of the browser zone database',
  (zone) => {
    expect(scheduleTimeZone(zone)).toBe(zone);
    expect(scheduleTimeZone(zone.toLowerCase())).toBe(zone);
  }
);

test.each([true, false])('writes only named, normalized time zones (nested %s)', async (nested) => {
  const { open, key, metas } = setup();

  api.mockResolvedValueOnce('').mockResolvedValueOnce(JSON.stringify(rule));
  const session = await open(nested);

  for (const timezone of ['+09:00', '-0530', '+08', 'Factory', 'America/Coyhaique', 'america/coyhaique']) {
    await expect(session.save({ ...rule, timezone })).rejects.toThrow('Invalid schedule');
  }
  expect(api).toHaveBeenCalledTimes(nested ? 0 : 1);
  expect(metas.has(key)).toBe(false);

  await session.save({ ...rule, timezone: 'europe/paris' });
  const saved = nested ? JSON.parse(String(metas.get(key))).settings : api.mock.calls[1][4]?.settings;

  expect(saved).toEqual(JSON.stringify(rule));
});

test.each(['+09:00', 'America/Coyhaique'])('allows a stored dormant rule in %s to be switched off', async (timezone) => {
  const { open, key, metas } = setup();
  const stored = { ...rule, timezone };

  metas.set(key, JSON.stringify({ settings: JSON.stringify(stored) }));
  const session = await open(true);

  expect(session.rule).toEqual(stored);
  await expect(session.save(stored)).rejects.toThrow('Invalid schedule');
  expect(JSON.parse(String(metas.get(key))).settings).toBe(JSON.stringify(stored));
  await session.save(null);
  expect(metas.has(key)).toBe(false);
});

test('a Daily parent remains runnable after rejecting a new template in its owned grid', async () => {
  const { owner, scope, metas, store, controller } = setup();

  metas.clear();
  metas.set('row_templates', JSON.stringify(ownedGrid));
  scope.database.set(YjsDatabaseKey.fields, new Y.Map());
  const parent = store.read().templates[0];
  const daily = { ...rule, frequency: 'daily' } as const;

  api.mockResolvedValueOnce('').mockResolvedValue(JSON.stringify(daily));
  const session = await openTemplateSchedule(scope, parent.templateId, null, controller.signal);

  await session.save(daily);
  const draft = new TemplateDraft(scope.database, parent, scope.assertCurrent);
  const doc = draft.preview(parent.embeddedDatabases[0].sourceViewId)!.doc;
  const childDatabase = doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
  const child = template();

  child.documentData = blankTemplateBody(child.docViewId);
  try {
    await expect(draft.addChildTemplate(owner, 1, childDatabase, child)).rejects.toThrow(TemplateDepthError);
    draft.save();
    expect(store.read().templates[0]).toEqual(parent);
    expect(new DatabaseRowTemplateStore(childDatabase).read().templates).toHaveLength(0);
    expect(() => checkTemplateNesting(store.read().templates[0], daily)).not.toThrow();

    // The same open draft can add a child once the parent stops repeating daily.
    api.mockResolvedValue(JSON.stringify(rule));
    await draft.addChildTemplate(owner, 1, childDatabase, child);
    draft.save();
    expect(() => checkTemplateNesting(store.read().templates[0], daily)).toThrow(TemplateDepthError);
    expect(() => checkTemplateNesting(store.read().templates[0], rule)).not.toThrow();
    expect(api).toHaveBeenCalledTimes(4);
  } finally {
    draft.dispose();
  }
});

test('all seven days of every week enforce Daily nesting in both orders', async () => {
  const { owner, scope, item, controller, metas, key } = setup();
  const allDays = { ...rule, interval: 1, weekdays: [1, 2, 3, 4, 5, 6, 7] };
  const parent = template(template());
  const add = (settings: RepeatRule) => {
    metas.set(key, JSON.stringify({ settings: JSON.stringify(settings) }));
    return checkNewChildTemplate(owner, scope.database, item.templateId, 2, template(), controller.signal);
  };

  expect(() => checkTemplateNesting(parent, allDays)).toThrow(TemplateDepthError);
  await expect(add(allDays)).rejects.toThrow(TemplateDepthError);
  for (const allowed of [
    { ...allDays, interval: 2 },
    { ...allDays, weekdays: [1, 2, 3, 4, 5, 6] },
  ]) {
    expect(() => checkTemplateNesting(parent, allowed)).not.toThrow();
    await expect(add(allowed)).resolves.toBeUndefined();
  }
});

test('checks the actual dormant parent and total depth before adding a nested child', async () => {
  const { owner, scope, item, controller, metas, key } = setup();
  const add = (depth: number, child = template()) =>
    checkNewChildTemplate(owner, scope.database, item.templateId, depth, child, controller.signal);

  metas.set(key, JSON.stringify({ settings: JSON.stringify({ ...rule, frequency: 'daily' }) }));
  await expect(add(2)).rejects.toThrow(TemplateDepthError);
  metas.delete(key);
  await expect(add(2)).resolves.toBeUndefined();
  await expect(add(3)).rejects.toThrow(TemplateDepthError);
  await expect(add(2, template(template()))).rejects.toThrow(TemplateDepthError);
  expect(api).not.toHaveBeenCalled();
});

test('supports adding children on older Cloud without masking permission, sync or cancellation errors', async () => {
  const { owner, scope, item, controller } = setup();
  const add = () => checkNewChildTemplate(owner, scope.database, item.templateId, 1, template(), controller.signal);

  api.mockRejectedValueOnce({ httpStatus: 404 });
  await expect(add()).resolves.toBeUndefined();
  for (const error of [
    { httpStatus: 404, code: 1001 },
    { httpStatus: 403 },
    { httpStatus: 503 },
    new Error('offline'),
  ]) {
    api.mockRejectedValueOnce(error);
    await expect(add()).rejects.toBe(error);
  }
  api.mockResolvedValueOnce('');
  const pending = add();

  controller.abort();
  await expect(pending).rejects.toThrow(TemplateChangedError);
});
