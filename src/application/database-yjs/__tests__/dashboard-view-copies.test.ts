import * as Y from 'yjs';

import { YjsDatabaseKey } from '@/application/types';

import { readDashboardLayoutSetting, updateDashboardLayoutSetting } from '../dashboard-layout';
import { forgetDashboardViewCopy } from '../dashboard-view-copies';
import { getOrCreateDatabaseHistoryManager } from '../history';

import {
  add,
  change,
  copyOf,
  DASHBOARD,
  databaseOf,
  deliver,
  hostOf,
  openCopy,
  openForSomebodyElse,
  pick,
  recordChanges,
  remove,
  settingOf,
  showOther,
  sync,
  TASKS,
  viewIds,
  viewOf,
} from './dashboard-view-copies-helpers';

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));

/** Every copy that is reported as not shown, or as shown again. */
const reported = (host: ReturnType<typeof hostOf>['host'], isShown: boolean) =>
  host.onShownChange.mock.calls.flatMap(([copy, shown]) => (shown === isShown ? [copy.viewId] : []));

describe('the own views of a copied dashboard', () => {
  it('take the place of the views of the original, and nothing else changes', () => {
    const doc = openCopy();
    const stored = [
      {
        id: 'r1', height: 200, color: 'red',
        widgets: [{ id: 'w1', view_id: 'theirs-1', database_id: TASKS, width: 5, note: 'a' }, null],
      },
      { widgets: [{ view_id: 'theirs-1', database_id: TASKS, width: 12 }] },
      { id: 'r3', height: 300n, widgets: [{ id: 'w3', view_id: 'theirs-1', database_id: TASKS, width: 12n }] },
    ];

    settingOf(doc).set(YjsDatabaseKey.dashboard_rows, stored);
    const changes = recordChanges(doc);

    expect(hostOf(doc).show('1')).toBe(true);
    expect(changes).toHaveLength(1);
    expect(settingOf(doc).get(YjsDatabaseKey.dashboard_rows)).toEqual([
      { ...stored[0], widgets: [{ id: 'w1', view_id: 'own-1', database_id: TASKS, width: 5, note: 'a' }, null] },
      stored[1],
      stored[2],
    ]);
  });

  it.each([
    ['shows another view by now', { ...copyOf('1'), sourceViewId: 'theirs-2' }],
    ['is gone', { ...copyOf('1'), widgetId: 'gone' }],
  ])('are not shown when the widget %s', (_, copy) => {
    const doc = openCopy();
    const { copies, host } = hostOf(doc);

    expect(copies.show(copy, host)).toBe(false);
    expect(viewIds(doc)).toEqual(['theirs-1', 'theirs-2']);
  });

  it('are not shown without write access', () => {
    const doc = openCopy();
    const { host, show } = hostOf(doc);

    host.canWrite.mockReturnValue(false);
    expect(show('1')).toBe(false);
    expect(viewIds(doc)).toEqual(['theirs-1', 'theirs-2']);
  });

  it('are no undo step, and stay when earlier and later changes are undone and made again', () => {
    const doc = openCopy();
    const history = getOrCreateDatabaseHistoryManager(doc);
    const { show } = hostOf(doc);

    change(doc, add('board'));
    show('1');
    change(doc, add('chart'));
    show('2');

    history.undo();
    expect(viewIds(doc)).toEqual(['own-1', 'own-2', 'board']);
    history.undo();
    expect(viewIds(doc)).toEqual(['own-1', 'own-2']);
    expect(history.canUndo()).toBe(false);
    history.redo();
    history.redo();
    expect(viewIds(doc)).toEqual(['own-1', 'own-2', 'board', 'chart']);
  });

  it('come back with their widget when its removal is undone', () => {
    const doc = openCopy();
    const history = getOrCreateDatabaseHistoryManager(doc);
    const { host, show } = hostOf(doc);

    change(doc, add('board'));
    show('1');
    change(doc, remove('w1'));
    expect(reported(host, false)).toEqual(['own-1']);
    history.undo();
    expect(reported(host, true)).toEqual(['own-1', 'own-1']);
    history.undo();
    expect(viewIds(doc)).toEqual(['own-1', 'theirs-2']);
  });

  it('do not come back once they are deleted', () => {
    const doc = openCopy();
    const history = getOrCreateDatabaseHistoryManager(doc);
    const { show } = hostOf(doc);

    change(doc, remove('w1'));
    history.undo();
    show('1');
    change(doc, remove('w1'));
    forgetDashboardViewCopy(doc, 'own-1');
    history.undo();
    history.redo();
    history.undo();
    doc.transact(() => updateDashboardLayoutSetting(viewOf(doc), { rows: [{
      id: 'r1', height: 360, widgets: [{ id: 'w1', viewId: 'theirs-1', databaseId: TASKS, width: 12 }],
    }] }));
    expect(viewIds(doc)).toEqual(['theirs-1']);
  });

  it('stay when the whole dashboard is deleted, because a copy of its page can show them', () => {
    const doc = openCopy();
    const { host, show } = hostOf(doc);

    show('1');
    databaseOf(doc).get(YjsDatabaseKey.views).delete(DASHBOARD);
    // Nothing shows the one that was still on its way, so that one goes.
    expect(show('2')).toBe(false);
    expect(reported(host, false)).toEqual([]);
  });

  it('are not stored again when somebody else changes something else', () => {
    const doc = openCopy();
    const other = openForSomebodyElse(doc, 2);
    const { show } = hostOf(doc);

    // It keeps what was replaced, so older rows can still be read.
    doc.gc = false;
    change(other, add('board'));
    sync(doc, other);
    show('1');
    sync(doc, other);
    const stored = settingOf(doc).get(YjsDatabaseKey.dashboard_rows);

    other.transact(() => updateDashboardLayoutSetting(viewOf(other), { showWidgetTitles: false }));
    sync(doc, other);
    expect(readDashboardLayoutSetting(databaseOf(doc), DASHBOARD).showWidgetTitles).toBe(false);
    expect(settingOf(doc).get(YjsDatabaseKey.dashboard_rows)).toBe(stored);
  });

  it('are stored again after a time without write access', () => {
    const doc = openCopy();
    const other = openForSomebodyElse(doc, 2);
    const { copies, host, show } = hostOf(doc);

    show('1');
    host.canWrite.mockReturnValue(false);
    change(other, add('board'));
    sync(doc, other);
    expect(viewIds(doc)).toEqual(['theirs-1', 'theirs-2', 'board']);
    expect(reported(host, false)).toEqual(['own-1']);

    host.canWrite.mockReturnValue(true);
    copies.resume(host);
    expect(viewIds(doc)).toEqual(['own-1', 'theirs-2', 'board']);
    expect(reported(host, true)).toEqual(['own-1', 'own-1']);
  });
});

describe.each([
  ['the rows of the other person win', 1, 2],
  ['the rows with the copies win', 2, 1],
])('somebody else changes the dashboard at the same moment, and %s', (_, own, others) => {
  function openTwice() {
    const doc = openCopy(own);
    const other = openForSomebodyElse(doc, others);

    return { doc, other, ...hostOf(doc) };
  }

  it('keeps the widget that the other person added', () => {
    const { doc, other, host, show } = openTwice();

    show('1');
    change(other, add('board'));
    sync(doc, other);
    sync(doc, other);
    expect(viewIds(doc)).toEqual(['own-1', 'theirs-2', 'board']);
    expect(viewIds(other)).toEqual(viewIds(doc));
    expect(reported(host, false)).toEqual([]);
  });

  it('keeps the last of several changes, also after several copies', () => {
    const { doc, other, show } = openTwice();

    show('1');
    show('2');
    change(other, add('board'));
    change(other, add('chart'));
    change(other, remove('w-board'));
    sync(doc, other);
    sync(doc, other);
    change(other, add('list'));
    sync(doc, other);
    expect(viewIds(doc)).toEqual(['own-1', 'own-2', 'chart', 'list']);
    expect(viewIds(other)).toEqual(viewIds(doc));
  });

  it('keeps the widget away that the other person removed, and reports its copy', () => {
    const { doc, other, host, show } = openTwice();

    show('1');
    change(other, remove('w1'));
    sync(doc, other);
    sync(doc, other);
    expect(viewIds(doc)).toEqual(['theirs-2']);
    expect(viewIds(other)).toEqual(['theirs-2']);
    expect(reported(host, false)).toEqual(['own-1']);
  });

  it('takes no rows back that lost against a change of this person', () => {
    const { doc, other, show } = openTwice();
    const winner = own > others ? 'mine' : 'yours';

    change(doc, add('mine'));
    show('1');
    change(other, add('yours'));
    sync(doc, other);
    sync(doc, other);
    expect(viewIds(doc)).toEqual(['own-1', 'theirs-2', winner]);
    expect(viewIds(other)).toEqual(viewIds(doc));
  });

  it('shows the view that the other person picked for the same widget', () => {
    const { doc, other, host, show } = openTwice();

    show('1');
    change(other, pick('w1', 'picked'));
    sync(doc, other);
    sync(doc, other);
    expect(viewIds(doc)).toEqual(['picked', 'theirs-2']);
    expect(viewIds(other)).toEqual(['picked', 'theirs-2']);
    expect(reported(host, false)).toEqual(['own-1']);
  });

  it('ends with one copy per widget when both make copies', () => {
    const { doc, other, host, show } = openTwice();
    const theirs = hostOf(other);

    show('1');
    show('2');
    theirs.copies.show({ ...copyOf('1'), viewId: 'second-1' }, theirs.host);
    for (let round = 0; round < 4; round += 1) sync(doc, other);
    expect(viewIds(other)).toEqual(viewIds(doc));
    expect(viewIds(doc)).toHaveLength(2);
    expect(['own-1', 'second-1']).toContain(viewIds(doc)[0]);
    expect(viewIds(doc)[1]).toBe('own-2');
    // The app that made the other copy knows that nobody needs it.
    const unused = [...host.onShownChange.mock.calls, ...theirs.host.onShownChange.mock.calls];
    const last = new Map(unused.map(([copy, isShown]) => [copy.viewId, isShown]));

    expect(last.get(viewIds(doc)[0])).toBe(true);
    expect(last.get(viewIds(doc)[0] === 'own-1' ? 'second-1' : 'own-1')).toBe(false);
  });
});

describe('the first rows with a copy arrive at somebody else, whose change they hide until the next ones arrive', () => {
  /** The other person removed the first widget, but shows it again: these rows won, and are older than the removal. */
  function hideRemoval({ isSentAtOnce = true } = {}) {
    const doc = openCopy(2);
    const other = openForSomebodyElse(doc, 1);
    const [ours, theirs] = [recordChanges(doc), recordChanges(other)];
    const { show } = hostOf(doc);

    show('1');
    change(other, remove('w1'));
    if (isSentAtOnce) deliver(doc, theirs);
    deliver(other, ours, 1);
    expect(viewIds(other)).toEqual(['own-1', 'theirs-2']);
    return { doc, other, ours, theirs };
  }

  it.each([
    ['one after the other', { isSentAtOnce: true }],
    ['at once', { isSentAtOnce: false }],
  ])('does not bring the widget back when the other app stores a copy, too, and all of it arrives %s', (_, options) => {
    const { doc, other, ours, theirs } = hideRemoval(options);

    hostOf(other).show('2');
    expect(viewIds(other)).toEqual(['own-1', 'own-2']);
    Y.applyUpdate(doc, Y.mergeUpdates(theirs.splice(0)), 'remote');
    deliver(other, ours);
    sync(doc, other);
    expect(viewIds(doc)).toEqual(['own-2']);
    expect(viewIds(other)).toEqual(['own-2']);
  });

  it('keeps the view that is picked meanwhile', () => {
    const { doc, other, ours, theirs } = hideRemoval();

    change(other, pick('w2', 'picked'));
    deliver(doc, theirs);
    deliver(other, ours);
    expect(viewIds(doc)).toEqual(['picked']);
    expect(viewIds(other)).toEqual(['picked']);
  });

  it('takes over whatever else is changed meanwhile', () => {
    const { doc, other, ours, theirs } = hideRemoval();

    change(other, add('board'));
    deliver(doc, theirs);
    deliver(other, ours);
    expect(viewIds(doc)).toEqual(['own-1', 'theirs-2', 'board']);
    expect(viewIds(other)).toEqual(viewIds(doc));
  });
});

it('keeps a widget that somebody added when the copies of two other apps arrive after it, one by one', () => {
  const doc = openCopy(3);
  const person = openForSomebodyElse(doc, 1);
  const third = openForSomebodyElse(doc, 2);
  const [theirs, more] = [recordChanges(person), recordChanges(third)];

  hostOf(doc).show('1');
  change(person, add('new'));
  showOther(person, '1', 'person-1');
  showOther(third, '2', 'third-2');
  deliver(doc, theirs, 1);
  expect(viewIds(doc)).toEqual(['own-1', 'theirs-2', 'new']);
  deliver(doc, more);
  expect(viewIds(doc)).toEqual(['own-1', 'third-2', 'new']);
  deliver(doc, theirs);
  expect(viewIds(doc)).toEqual(['person-1', 'third-2', 'new']);
});

it('shows a view that somebody else picked instead of a copy, even if it gave way to another copy meanwhile', () => {
  const doc = openCopy(2);
  const other = openForSomebodyElse(doc, 1);
  const [ours, theirs] = [recordChanges(doc), recordChanges(other)];

  hostOf(doc).show('1');
  showOther(other, '1', 'second-1');
  deliver(other, ours);
  expect(viewIds(other)).toEqual(['own-1', 'theirs-2']);
  change(other, pick('w1', 'picked'));
  deliver(doc, theirs, 1);
  expect(viewIds(doc)).toEqual(['second-1', 'theirs-2']);
  deliver(doc, theirs);
  deliver(other, ours);
  expect(viewIds(doc)).toEqual(['picked', 'theirs-2']);
  expect(viewIds(other)).toEqual(['picked', 'theirs-2']);
});

it('stores no old rows when it may write again, because their views can be deleted by then', () => {
  const doc = openCopy(2);
  const other = openForSomebodyElse(doc, 1);
  const { copies, host, show } = hostOf(doc);

  show('1');
  change(other, add('new'));
  showOther(other, '1', 'second-1');
  host.canWrite.mockReturnValue(false);
  sync(doc, other);
  expect(viewIds(doc)).toEqual(['own-1', 'theirs-2']);
  host.canWrite.mockReturnValue(true);
  copies.resume(host);
  show('2');
  expect(viewIds(doc)).toEqual(['own-1', 'own-2']);
});
