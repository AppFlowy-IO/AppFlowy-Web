import EventEmitter from 'events';

import { act, cleanup } from '@testing-library/react';

import { APP_EVENTS } from '@/application/constants';
import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import * as filters from '@/application/database-yjs/filter';
import { addReader } from '@/application/database-yjs/related-databases';
import {
  ensureRelationGroupLabel,
  readRelationCellText,
  readRelationGroupLabel,
} from '@/application/database-yjs/relation/cache';
import { invalidateDatabaseDependenciesAfterRestore } from '@/application/database-yjs/restore-dependencies';
import { readRollupCellSync } from '@/application/database-yjs/rollup/cache';
import { setYMapBigInt } from '@/application/database-yjs/yjs-bigint';
import { View, YjsDatabaseKey } from '@/application/types';

import { cellsIn, databaseIn, Failure, NO_ACCESS, NO_CONNECTION, NOT_FOUND, rowIn } from './database-documents';
import { formula, link, NAME, openTab, pass, relation, rollup, text, ViewOptions } from './open-views';

// Other tests have a `debounce` that does not wait. Here it matters when something is computed.
jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('@/utils/runtime-config', () => ({ getConfigValue: (_key: string, fallback: string) => fallback }));

const goOnline = () => act(() => void window.dispatchEvent(new Event('online')));

const numbered = (count: number, prefix: string) => Array.from({ length: count }, (_, index) => `${prefix}${index}`);
const each = (ids: string[], cells: (id: string, index: number) => Record<string, unknown>) =>
  Object.fromEntries(ids.map((id, index) => [id, cells(id, index)]));

/** The tasks and the people of projects. In most tests, the database of the people cannot be opened. */
const TASKS = {
  fields: [NAME, relation('people')],
  rows: { clean: { name: text('Clean'), people: link('ann') }, paint: { name: text('Paint'), people: link('ann') } },
};
const PEOPLE = { fields: [NAME], rows: { ann: { name: text('Ann') } } };
const PROJECT_FIELDS = [
  relation('tasks'),
  relation('people'),
  rollup('work', 'tasks'),
  rollup('team', 'people'),
  // The people of the tasks, by their names.
  rollup('staff', 'tasks', 'people', { show_as: RollupDisplayMode.OriginalList }),
  formula('tenfold', 'prop("work") * 10'),
  formula('names', 'prop("tasks").join(" and ")'),
  formula('members', 'prop("people").join(" and ")'),
  // What it reads of the tasks and of their people.
  formula('titles', 'prop("tasks").map(current.prop("name")).join(" and ")'),
  formula('helpers', 'prop("tasks").map(current.prop("people").map(current.prop("name")).join()).join(" and ")'),
];
const projects = (count: number) => ({
  fields: PROJECT_FIELDS,
  rows: each(numbered(count, 'project'), () => ({ tasks: link('clean', 'paint'), people: link('ann') })),
});
const HAS_WORK = {
  filters: [{ id: 'f1', filter_type: 2, field_id: 'work', ty: FieldType.Rollup, condition: 2, content: '0' }],
};
const IS_ZERO = {
  filters: [{ id: 'f3', filter_type: 2, field_id: 'tenfold', ty: FieldType.Formula, condition: 0, content: '0' }],
};
const HAS_MEMBERS = { id: 'f2', filter_type: 2, field_id: 'members', ty: FieldType.Formula, condition: 2, content: 'x' };
const BY_TASK = { groups: [{ id: 'g1', field_id: 'tasks', ty: FieldType.Relation, content: '', groups: [] }] };

/** What needs the database of the tasks, and what it shows then. */
const READERS: [string, ViewOptions, unknown][] = [
  ['a rollup', { fields: ['work'] }, ['2']],
  ['names of pages', { fields: ['names'] }, ['Clean and Paint']],
  ['a filter', { shows: 'rows', settings: HAS_WORK }, 10],
  ['groups', { shows: 'groups', settings: BY_TASK }, ['No tasks', 'Clean', 'Paint']],
  ['a calculation', { shows: 'calculation', fields: ['names'] }, ['Clean and Paint']],
  ['a formula that follows a relation', { fields: ['titles'] }, ['Clean and Paint']],
  ['a calculation of such a formula', { shows: 'calculation', fields: ['titles'] }, ['Clean and Paint']],
];

type OpenView = ReturnType<ReturnType<typeof openTab>['open']>;

const shownBy = (view: OpenView, { shows, fields }: ViewOptions) => (shows ? view.shown() : view.values(fields![0]));

/** What it takes to read a cell of the first project. */
function cellOf({ context }: OpenView, fieldId: string) {
  const { databaseDoc, rowMap, loadView, createRow, getViewIdFromDatabaseId } = context;
  const field = databaseIn(databaseDoc).get(YjsDatabaseKey.fields).get(fieldId);

  return {
    baseDoc: databaseDoc,
    database: databaseIn(databaseDoc),
    relationField: field,
    rollupField: field,
    row: rowIn(rowMap!.project0),
    rowId: 'project0',
    fieldId,
    loadView,
    createRow,
    getViewIdFromDatabaseId,
  };
}

describe('views in one tab', () => {
  beforeEach(() => {
    invalidateDatabaseDependenciesAfterRestore();
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 27, 12, 0));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    cleanup();
    await jest.advanceTimersByTimeAsync(NO_CONNECTION.takes);
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('while a database cannot be opened', () => {
    const openProjects = (count = 10) => {
      const tab = openTab({ projects: projects(count), others: projects(count), tasks: TASKS, people: PEOPLE });

      tab.away.people = NO_CONNECTION;
      return tab;
    };

    it.each(['team', 'staff', 'members', 'helpers'])(
      'show edits that have nothing to do with it at once: beside %s',
      async (field) => {
        const tab = openProjects();
        const view = tab.open('projects', { fields: [field, 'work'] });
        const late: number[] = [];

        await pass(30_000, 2_000);
        // Whenever the edit comes, the database is just being asked for, or it has just failed.
        for (let edit = 0; edit < 20; edit += 1) {
          const isDone = edit % 2 === 0;

          tab.edit('project0', 'tasks', isDone ? link('clean') : link('clean', 'paint'));
          await pass(1_000, 100);
          if (view.cell('project0', 'work') !== (isDone ? '1' : '2')) late.push(edit);
          await pass(3_500);
        }

        expect(late).toEqual([]);
      }
    );

    it.each(READERS)('are right at once if they do not need it: %s', async (_reader, options, right) => {
      const tab = openProjects();

      tab.open('projects', { fields: ['team', 'members'] });
      await pass(40_000, 2_000);
      const view = tab.open('others', options);

      await pass(1_000, 100);
      expect(shownBy(view, options)).toEqual(right);
    });

    it.each(READERS)('are right at once after another one was closed: %s', async (_reader, options, right) => {
      const tab = openProjects();
      const before = tab.open('projects', { fields: ['team', 'staff', 'members'] });

      await pass(40_000, 2_000);
      before.close();
      const view = tab.open('others', options);

      await pass(1_000, 100);
      expect(shownBy(view, options)).toEqual(right);
    });

    it.each<[string, Failure]>([
      ['without a connection', NO_CONNECTION],
      ['that is gone', NOT_FOUND],
    ])('do not wait for the names of a closed one: a database %s', async (_reason, failure) => {
      const people = numbered(100, 'person');
      const tab = openTab({
        projects: {
          fields: PROJECT_FIELDS,
          rows: each(
            people.map((id) => `of-${id}`),
            (_, index) => ({ people: link(people[index]) })
          ),
        },
        others: projects(1),
        tasks: TASKS,
        people: { fields: [NAME], rows: each(people, (id) => ({ name: text(id) })) },
      });

      tab.away.people = failure;
      const before = tab.open('projects', { fields: ['members'] });

      await pass(1_000);
      before.close();
      const view = tab.open('others', { fields: ['names'] });

      await pass(1_000, 100);
      expect(view.cell('project0', 'names')).toBe('Clean and Paint');
      expect(view.isWaiting('project0', 'names')).toBe(false);
      await pass(20 * 60_000, 20_000);
      expect(tab.requests('people')).toEqual([0]);
      expect(jest.getTimerCount()).toBe(0);
    });

    it.each(READERS)(
      'are right as soon as the browser is online, whoever came in the meantime: %s',
      async (_reader, options, right) => {
        const tab = openTab({ projects: projects(10), tasks: TASKS, people: PEOPLE });

        tab.away.tasks = NO_CONNECTION;
        const view = tab.open('projects', options);

        await pass(5 * 60_000, 5_000);
        const second = tab.open('projects', options);

        await pass(60_000, 5_000);
        second.close();
        await pass(24 * 60_000, 5_000);
        expect(shownBy(view, options)).not.toEqual(right);
        delete tab.away.tasks;
        goOnline();
        await pass(1_000);
        expect(shownBy(view, options)).toEqual(right);
      }
    );
  });

  describe.each([
    ['a rollup', 'work', '2'],
    ['a formula over a rollup', 'tenfold', '20'],
    ['names of pages', 'names', 'Clean and Paint'],
  ])('when one of them is closed: %s', (_kind, field, right) => {
    const openProjects = (options: Parameters<typeof openTab>[1]) =>
      openTab({ projects: projects(40), tasks: TASKS, people: PEOPLE }, options);

    it.each([20, 100, 300, 1_000])('the others keep their values: after %s ms', async (closedAfter) => {
      const tab = openProjects({ pageTakes: 20 });
      const view = tab.open('projects', { fields: [field] });

      await pass(20_000);
      expect(view.values(field)).toEqual([right]);
      const other = tab.open('projects', { fields: [field] });

      await pass(closedAfter, 10);
      other.close();
      await pass(1_000, 100);
      expect(view.values(field)).toEqual([right]);
      await pass(3_600_000, 60_000);
      expect(view.values(field)).toEqual([right]);
    });

    it.each([20, 100, 300, 1_000])(
      'the others get their values, although it asked first: after %s ms',
      async (closedAfter) => {
        const tab = openProjects({ pageTakes: 100 });
        const other = tab.open('projects', { fields: [field] });
        const view = tab.open('projects', { fields: [field], rows: numbered(40, 'project').slice(-10) });

        await pass(closedAfter, 20);
        other.close();
        // Not after a pause: 40 rows with two pages each, a few at a time, take about this long.
        await pass(3_000, 100);
        expect(view.values(field)).toEqual([right]);
        // Only those that had begun, one in every slot.
        expect(tab.lateReads()).toBeLessThanOrEqual(4);
      }
    );

    it.each([
      ['while the database is being asked for', 3_000],
      ['between two attempts', 26_000],
      ['during a later attempt', 40_000],
    ])('the others are right after an outage: %s', async (_when, closedAfter) => {
      const tab = openProjects({});

      tab.away.tasks = NO_CONNECTION;
      const other = tab.open('projects', { fields: [field] });

      await pass(1_000);
      const view = tab.open('projects', { fields: [field] });

      await pass(closedAfter - 1_000, 1_000);
      other.close();
      await pass(60_000, 1_000);
      delete tab.away.tasks;
      goOnline();
      await pass(NO_CONNECTION.takes + 3_000, 200);
      expect(view.values(field)).toEqual([right]);
      expect(tab.lateReads()).toBe(0);
      expect(jest.getTimerCount()).toBe(0);
    });
  });

  const OUT_OF_REACH: Failure = { ...NO_CONNECTION, takes: 0 };
  const NOT_LISTED = { getViewIdFromDatabaseId: async (id: string) => (id === 'tasks' ? null : id) };

  describe('have a formula over a rollup whose database is missing', () => {
    const SHOWN: [string, ViewOptions, unknown][] = [
      ['a cell', { fields: ['tenfold'] }, ['0']],
      ['a filter', { shows: 'rows', settings: IS_ZERO }, 3],
      ['a calculation', { shows: 'calculation', fields: ['tenfold'] }, [0]],
    ];
    const MISSING: [string, Failure | undefined, typeof NOT_LISTED | undefined][] = [
      ['is not in the list', undefined, NOT_LISTED],
      ['cannot be opened by anybody', NO_ACCESS, undefined],
      ['is out of reach at first', OUT_OF_REACH, undefined],
    ];

    it.each(
      SHOWN.flatMap(([reader, options, shown]) =>
        MISSING.map(([what, failure, loaders]) => ({ reader, options, shown, what, failure, loaders }))
      )
    )('and show it as empty at all times: $reader, the database $what', async ({ options, shown, failure, loaders }) => {
      const tab = openTab({ projects: projects(3), tasks: TASKS, people: PEOPLE });

      if (failure) tab.away.tasks = failure;
      const view = tab.open('projects', options, loaders);

      await pass(500);
      for (let second = 1; second <= 90; second += 1) {
        expect(shownBy(view, options)).toEqual(shown);
        await pass(1_000);
        // From now on, the next attempt gets this answer.
        if (second === 40 && failure) tab.away.tasks = NO_ACCESS;
      }
    });
  });

  describe('have formulas that read other databases, and wait', () => {
    const NO_PAGES = { createRow: () => Promise.reject(NO_CONNECTION.error) };

    it.each<[string, string, number, Failure | undefined, typeof NOT_LISTED | typeof NO_PAGES | undefined]>([
      ['for names from a database that is out of reach', 'names', 25, OUT_OF_REACH, undefined],
      ['for names from a database that is not in the list', 'names', 25, undefined, NOT_LISTED],
      ['for names of pages that cannot be read', 'names', 25, undefined, NO_PAGES],
      ['for a rollup over a database that is not in the list', 'tenfold', 30, undefined, NOT_LISTED],
      ['not for names from a database that nobody may open', 'names', 0, NO_ACCESS, undefined],
      ['not for a rollup over a database that nobody may open', 'tenfold', 0, NO_ACCESS, undefined],
      ['for pages from a database that is not in the list', 'titles', 30, undefined, NOT_LISTED],
      ['not for pages from a database that nobody may open', 'titles', 0, NO_ACCESS, undefined],
    ])('%s', async (_what, field, lastSecond, failure, loaders) => {
      const tab = openTab({ projects: projects(3), tasks: TASKS, people: PEOPLE });
      const waits: number[] = [];

      if (failure) tab.away.tasks = failure;
      const view = tab.open('projects', { fields: [field] }, loaders);

      await pass(500, 100);
      for (let second = 1; second <= 60; second += 1) {
        if (view.isWaiting('project0', field)) waits.push(second);
        await pass(1_000);
      }

      expect(waits).toEqual(Array.from({ length: lastSecond }, (_, index) => index + 1));
      // One for the next attempt.
      expect(jest.getTimerCount()).toBe(1);
    });

    it.each(['tenfold', 'titles'])('for %s until it is known that nobody may open the database', async (field) => {
      const tab = openTab({ projects: projects(3), tasks: TASKS, people: PEOPLE });

      tab.away.tasks = OUT_OF_REACH;
      const view = tab.open('projects', { fields: [field] });

      await pass(60_000);
      expect(view.isWaiting('project0', field)).toBe(true);
      tab.away.tasks = NO_ACCESS;
      goOnline();
      await pass(1_000);
      expect(view.isWaiting('project0', field)).toBe(false);
    });
  });

  describe('ask for a database that nobody may open', () => {
    /** How often in every ten minutes. */
    const per10Minutes = (times: number[]) =>
      [0, 1, 2].map((part) => times.filter((at) => at >= part * 600 && at < (part + 1) * 600).length);

    /** Counts the tasks of which a formula says that somebody works on them. The formula reads the people. */
    const busyTasks = {
      fields: [NAME, relation('people'), rollup('number', 'people'), formula('isBusy', 'prop("number") > 0')],
      rows: TASKS.rows,
    };
    const busy = [
      relation('tasks'),
      rollup('busy', 'tasks', 'isBusy', { calculation_type: CalculationType.CountChecked }),
    ];

    it.each([1, 12])('as often for %s rows: a rollup over a formula over a rollup', async (count) => {
      const tab = openTab({ projects: { ...projects(count), fields: busy }, tasks: busyTasks, people: PEOPLE });

      tab.away.people = NO_ACCESS;
      const view = tab.open('projects', { fields: ['busy'] });

      await pass(30 * 60_000, 5_000);
      expect(per10Minutes(tab.requests('people'))).toEqual([expect.any(Number), 1, 1]);
      expect(tab.requests('people').length).toBeLessThanOrEqual(12);
      delete tab.away.people;
      goOnline();
      await pass(1_000);
      expect(view.values('busy')).toEqual(['2']);
    });

    it.each([1, 12])('as often for %s rows: a formula that follows a relation', async (count) => {
      const tab = openTab({ projects: projects(count), tasks: TASKS, people: PEOPLE });

      tab.away.tasks = NO_ACCESS;
      const view = tab.open('projects', { fields: ['titles'] });

      await pass(30 * 60_000, 5_000);
      expect(per10Minutes(tab.requests('tasks'))).toEqual([expect.any(Number), 1, 1]);
      expect(tab.requests('tasks').length).toBeLessThanOrEqual(12);
      delete tab.away.tasks;
      goOnline();
      await pass(1_000);
      expect(view.values('titles')).toEqual(['Clean and Paint']);
    });

    it('seldom if the list of databases does not have it', async () => {
      const tab = openTab({ projects: { ...projects(12), fields: busy }, tasks: busyTasks, people: PEOPLE });
      const getViewIdFromDatabaseId = jest.fn(async (id: string) => (id === 'people' ? null : id));

      tab.open('projects', { fields: ['busy'] }, { getViewIdFromDatabaseId });
      await pass(10 * 60_000, 5_000);
      getViewIdFromDatabaseId.mockClear();
      await pass(20 * 60_000, 5_000);
      expect(getViewIdFromDatabaseId.mock.calls.length).toBeLessThanOrEqual(4);
      expect(tab.requests('people')).toEqual([]);
    });

    it.each<[string, ViewOptions]>([
      ['a filter', { shows: 'rows', fields: ['team'], settings: { filters: [HAS_MEMBERS] } }],
      ['a calculation', { shows: 'calculation', fields: ['members', 'team'] }],
    ])('once for hundreds of names and rollups: %s', async (_reader, options) => {
      const people = numbered(200, 'person');
      const tab = openTab({
        projects: {
          fields: PROJECT_FIELDS,
          rows: each(
            people.map((id) => `of-${id}`),
            (_, index) => ({ people: link(people[index]) })
          ),
        },
        people: { fields: [NAME], rows: each(people, (id) => ({ name: text(id) })) },
      });

      tab.away.people = NO_ACCESS;
      tab.open('projects', options);
      await pass(30 * 60_000, 10_000);
      expect(per10Minutes(tab.requests('people'))).toEqual([expect.any(Number), 1, 1]);
      expect(tab.requests('people').length).toBeLessThanOrEqual(12);
    });
  });

  describe('have a formula that follows a relation, while the access of this person changes', () => {
    const openProjects = () => {
      const tab = openTab({ projects: projects(12), tasks: TASKS, people: PEOPLE });
      const eventEmitter = new EventEmitter().setMaxListeners(0);
      const bindViewSync = jest.fn();
      const loadViewMeta = async (viewId: string) => {
        if (tab.away[viewId]) throw tab.away[viewId].error;
        return { view_id: viewId } as View;
      };

      return {
        tab,
        bindViewSync,
        openView: () => tab.open('projects', { fields: ['titles'] }, { eventEmitter, loadViewMeta, bindViewSync }),
        tell: async (event: string, notice: { viewId: string } | { objectId: string; reason: number }) => {
          act(() => void eventEmitter.emit(event, notice));
          await pass(50, 1);
        },
      };
    };

    it.each([1, 20])('it is there at once when somebody gives access after %s minutes', async (minutes) => {
      const { tab, openView, tell } = openProjects();

      tab.away.tasks = NO_ACCESS;
      const view = openView();

      await pass(minutes * 60_000, 5_000);
      const before = tab.requests('tasks').length;

      // The first notice can come too early. All rows ask together then.
      await tell(APP_EVENTS.PERMISSION_CHANGED, { objectId: 'tasks', reason: 2 });
      const requests = tab.requests('tasks').length - before;

      expect(view.values('titles')).toEqual(['']);
      delete tab.away.tasks;
      await tell(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: 'tasks' });
      expect(view.values('titles')).toEqual(['Clean and Paint']);
      expect(requests).toBe(1);
    });

    it.each<[string, (tab: ReturnType<typeof openTab>) => void]>([
      [
        'takes the access away',
        (tab) => {
          tab.away.tasks = NO_ACCESS;
          tab.closeDatabase('tasks');
        },
      ],
      [
        'deletes the database',
        (tab) => {
          tab.away.tasks = NOT_FOUND;
        },
      ],
    ])('it is empty when somebody %s while another page is open', async (_what, change) => {
      const { tab, bindViewSync, openView } = openProjects();
      const before = openView();

      await pass(2_000);
      expect(before.values('titles')).toEqual(['Clean and Paint']);
      before.close();
      change(tab);
      bindViewSync.mockClear();
      const view = openView();

      await pass(60_000);
      expect(view.values('titles')).toEqual(['']);
      expect(bindViewSync).not.toHaveBeenCalled();
    });

    it('it shows the pages that are there when the access is back, although the first attempt fails', async () => {
      const { tab, openView, tell } = openProjects();
      const view = openView();

      await pass(2_000);
      tab.away.tasks = NO_ACCESS;
      await tell(APP_EVENTS.VIEW_ACCESS_REVOKED, { viewId: 'tasks' });
      tab.closeDatabase('tasks', ['clean']);
      await pass(60_000);
      expect(view.values('titles')).toEqual(['']);
      tab.away.tasks = { ...NO_CONNECTION, takes: 0 };
      await tell(APP_EVENTS.VIEW_ACCESS_RESTORED, { viewId: 'tasks' });
      delete tab.away.tasks;
      await pass(5_000);
      expect(view.values('titles')).toEqual(['Clean']);
    });
  });

  it('read the pages that a formula follows again as soon as the browser is online', async () => {
    const tab = openTab({ projects: projects(3), tasks: TASKS, people: PEOPLE });
    let isOffline = true;
    const createRow = async (rowKey: string) => {
      if (isOffline) throw NO_CONNECTION.error;
      return tab.pages[rowKey.split('_rows_')[1]];
    };

    const view = tab.open('projects', { fields: ['titles'] }, { createRow });

    await pass(60_000, 5_000);
    expect(view.values('titles')).toEqual(['']);
    isOffline = false;
    goOnline();
    await pass(1_000);
    expect(view.values('titles')).toEqual(['Clean and Paint']);
  });

  /** What a view reads while it renders. */
  const READ_FIRST: [string, (view: OpenView) => string, string][] = [
    ['a rollup', (view) => readRollupCellSync(cellOf(view, 'work')).value, '2'],
    ['the text of a relation', (view) => readRelationCellText(cellOf(view, 'tasks')), 'Clean, Paint'],
    [
      'the name of a page',
      (view) => {
        const title = { ...cellOf(view, 'tasks'), relatedRowId: 'clean' };

        ensureRelationGroupLabel(title);
        return readRelationGroupLabel(title);
      },
      'Clean',
    ],
  ];

  it.each(READ_FIRST)(
    'read for somebody who subscribes later, after others have left: %s',
    async (_what, read, right) => {
      const tab = openTab({ projects: projects(1), tasks: TASKS, people: PEOPLE });
      const view = tab.open('projects', {});

      addReader(view.context)();
      expect(read(view)).toBe('');
      await pass(0);
      await pass(100);
      expect(read(view)).toBe(right);
    }
  );

  it.each([0, 50])('show a rollup that a filter needs only for some rows: pages take %s ms', async (pageTakes) => {
    const tab = openTab(
      {
        projects: {
          fields: [NAME, ...PROJECT_FIELDS],
          rows: each(numbered(20, 'project'), (_, index) => ({
            name: text(index % 4 === 0 ? 'Garden' : 'Home'),
            tasks: link('clean', 'paint'),
          })),
        },
        tasks: TASKS,
        people: PEOPLE,
      },
      { pageTakes }
    );
    const isHome = { id: 'f3', filter_type: 2, field_id: 'name', ty: FieldType.RichText, condition: 2, content: 'Home' };
    const settings = { filters: [{ id: 'any', filter_type: 1, children: [isHome, ...HAS_WORK.filters] }] };
    const view = tab.open('projects', { shows: 'rows', fields: ['work'], settings });

    await pass(3_000);
    expect(view.shown()).toBe(20);
    expect(view.values('work')).toEqual(['2']);
    tab.edit('clean', 'name', text(''));
    await pass(3_000);
    expect(view.values('work')).toEqual(['1']);
  });

  it('show the edits of pages whose dates end with a large integer', async () => {
    const june = { field_type: FieldType.DateTime, data: '1781000000', is_range: true };
    const july = { ...june, data: '1783600000' };
    const tab = openTab({
      projects: {
        fields: [relation('tasks'), rollup('dates', 'tasks', 'due', { show_as: RollupDisplayMode.OriginalList })],
        rows: { home: { tasks: link('clean') } },
      },
      tasks: {
        fields: [NAME, { id: 'due', ty: FieldType.DateTime, type_option: {} }],
        rows: { clean: { name: text('Clean'), due: june } },
      },
    });
    // Other apps store 64 bits. Yjs gives them as `bigint`, which JSON does not know.
    const end = (cell: Y.Map<unknown>) => setYMapBigInt(cell, 'end_timestamp', BigInt(1_786_200_000));

    end(cellsIn(tab.pages.clean).get('due')!);
    const view = tab.open('projects', { fields: ['dates'] });

    await pass(1_000);
    expect(view.cell('home', 'dates')).toBe('06/09/2026 → 08/08/2026');
    tab.edit('clean', 'due', july);
    act(() => end(cellsIn(tab.pages.clean).get('due')!));
    await pass(1_000);
    expect(view.cell('home', 'dates')).toBe('07/09/2026 → 08/08/2026');
  });

  describe('come to rest', () => {
    const COUNT = 500;
    /** How often all rows were filtered. */
    let passes: jest.SpyInstance;

    beforeEach(() => {
      passes = jest.spyOn(filters, 'filterBy');
    });

    const tasks = numbered(COUNT, 'task');
    const openMany = (options: { pageTakes?: number } = {}) =>
      openTab(
        {
          projects: {
            fields: PROJECT_FIELDS,
            rows: each(numbered(COUNT, 'project'), (_, index) => ({ tasks: link(tasks[index]), people: link('ann') })),
          },
          tasks: { fields: [NAME], rows: each(tasks, (id) => ({ name: text(id) })) },
          people: PEOPLE,
        },
        options
      );

    it('while a database is missing that a filter needs', async () => {
      const tab = openMany();

      tab.away.tasks = NO_ACCESS;
      const view = tab.open('projects', { shows: 'rows', settings: HAS_WORK });

      await pass(20_000, 1_000);
      expect(view.shown()).toBe(0);
      // One for the database.
      expect(jest.getTimerCount()).toBe(1);
      expect(passes).toHaveBeenCalled();
      passes.mockClear();
      await pass(10 * 60_000, 10_000);
      expect(passes).not.toHaveBeenCalled();
      delete tab.away.tasks;
      goOnline();
      await pass(2_000);
      expect(view.shown()).toBe(COUNT);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('while a database is missing that only cells need', async () => {
      const tab = openMany();

      tab.away.people = NO_ACCESS;
      const view = tab.open('projects', { shows: 'rows', fields: ['team'], settings: HAS_WORK });

      await pass(20_000, 1_000);
      expect(view.shown()).toBe(COUNT);
      expect(passes).toHaveBeenCalled();
      passes.mockClear();
      await pass(10 * 60_000, 10_000);
      expect(passes).not.toHaveBeenCalled();
    });

    it('after many related pages were edited', async () => {
      const tab = openMany();
      const view = tab.open('projects', { shows: 'rows', settings: HAS_WORK });

      await pass(20_000, 1_000);
      for (const task of tasks.slice(0, 30)) {
        tab.edit(task, 'name', text('Another name'));
        await pass(1_000);
      }

      await pass(10_000);
      expect(view.shown()).toBe(COUNT);
      expect(passes).toHaveBeenCalled();
      passes.mockClear();
      await pass(60_000);
      expect(passes).not.toHaveBeenCalled();
      expect(jest.getTimerCount()).toBe(0);
    });
  });
});
