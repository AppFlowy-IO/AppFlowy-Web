import { act } from '@testing-library/react';

import {
  addDashboardWidget,
  createDashboardWidget,
  removeDashboardWidget,
} from '@/application/database-yjs/dashboard-layout';
import { DashboardRow } from '@/application/database-yjs/dashboard.type';
import { YDoc, YjsDatabaseKey } from '@/application/types';

import {
  copyDoc,
  createCopiedPage,
  DASHBOARD,
  databaseOf,
  HOST,
  loadApp,
  Network,
  Person,
  rowsOf,
  ServerReply,
  settle,
  shownViews,
  TASKS,
  viewIdsOf,
} from './copiedDashboardHarness';

/**
 * The server copies a page with the database on it, but not the other databases. So the widgets of the copied dashboard
 * show the hidden views of the original dashboard, which deletes them with its own widgets.
 */

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
}));
jest.mock('@atlaskit/pragmatic-drag-and-drop-live-region', () => ({ announce: jest.fn(), cleanup: jest.fn() }));
jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('@/utils/log', () => ({ Log: { warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() } }));
jest.mock('@/application/database-yjs/creation/create-default-view', () => ({ createDefaultDatabaseView: jest.fn() }));
jest.mock('@/application/atomic-creation/refusal', () => ({
  ...jest.requireActual('@/application/atomic-creation/refusal'),
  abandonViewCreation: jest.fn(),
  discardRefusedCreation: jest.fn(),
}));

const app = loadApp();

function copiedPage(widgets: Record<string, string> = { w1: 'hidden-1', w2: 'hidden-2' }) {
  const page = createCopiedPage(widgets);

  return { ...page, person: new Person(page.server, app, page.host, page.tasks) };
}

/** The same page in the app of somebody else. What one of them changes arrives at the other one a second later. */
function openForSomebodyElse({ server, host, tasks, person }: ReturnType<typeof copiedPage>) {
  const other = new Person(server, loadApp(), copyDoc(host), copyDoc(tasks));

  // Of two changes at the same moment, Yjs keeps the one of the higher id.
  host.clientID = 2;
  other.host.clientID = 1;
  new Network([person, other], (someone) => [someone.host, someone.tasks], { delay: () => 1_000 });
  return other;
}

const viewsOf = (doc: YDoc) => databaseOf(doc).get(YjsDatabaseKey.views);
const addOwn = (rows: DashboardRow[]) =>
  addDashboardWidget(rows, createDashboardWidget('own', TASKS, 12, 'w2'), { type: 'new_row' });
const removeFirst = (rows: DashboardRow[]) => removeDashboardWidget(rows, 'w1');
const undo = (person: Person) => act(() => { person.history.undo(); });
const pickTasks = (person: Person) => act(() => {
  void person.page?.dashboard.ownedViews.selectWidgetView({ widgetId: 'w1', viewId: 'tasks', databaseId: TASKS });
});

/** The answers of the server to the requests for a view, in order. The last one stays. */
function answers(server: ReturnType<typeof copiedPage>['server'], ...replies: ServerReply[]) {
  server.reply = (kind) => (kind === 'create' ? (replies.length > 1 ? replies.shift() : replies[0]) ?? {} : {});
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  jest.spyOn(console, 'time').mockImplementation(() => undefined);
  jest.spyOn(console, 'timeEnd').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('the widgets of a copied page', () => {
  it('get their own views some seconds after a writer opened it, one after the other', async () => {
    const { server, host, person } = copiedPage();

    answers(server, { serverMs: 1_000 });
    person.open();
    await settle(9_900);
    expect(server.requests).toHaveLength(0);
    await settle(1_000);
    expect(server.requests).toHaveLength(1);
    expect(shownViews(host)).toEqual(['hidden-1', 'hidden-2']);
    await settle(200);
    expect(server.requests).toHaveLength(2);
    expect(shownViews(host)).toEqual(['view-1', 'hidden-2']);
    await settle(1_000);
    expect(shownViews(host)).toEqual(['view-1', 'view-2']);

    expect(server.requests.map(({ sourceViewId }) => sourceViewId)).toEqual(['hidden-1', 'hidden-2']);
    expect(server.pages.get('view-2')?.extra).toMatchObject({ dashboard_owner: DASHBOARD });
    expect(person.history.canUndo()).toBe(false);
    await settle(300_000);
    expect(server.requests).toHaveLength(2);
    expect(server.deleted).toEqual([]);
  });

  it('get them at once when editing begins, and not once more later', async () => {
    const { server, host, person } = copiedPage();

    answers(server, { outcome: 'refused' }, {});
    person.open();
    await settle(1_000);
    person.edit(true);
    await settle();
    expect(shownViews(host)).toEqual(['hidden-1', 'view-2']);
    person.edit(false);
    await settle(60_000);
    expect(server.requests).toHaveLength(2);
  });

  it('wait for the sync, too, when the page opens in Edit mode or access comes later', async () => {
    const { server, person } = copiedPage();

    person.canEdit = false;
    person.open({ modeStore: new Map([[DASHBOARD, { preference: 'on', rowsEmpty: false }]]) });
    await settle(20_000);
    person.setCanEdit(true);
    expect(person.page?.dashboard.isEditing).toBe(true);
    await settle(9_900);
    expect(server.requests).toHaveLength(0);
    await settle(200);
    expect(server.requests).toHaveLength(2);
  });

  it('get one view each in Strict Mode, and when a document shows the dashboard twice', async () => {
    const { server, host, person } = copiedPage();
    const pages = [person.open({ isStrict: true }), person.open({ isStrict: true })];

    await settle(9_000);
    act(() => { pages.forEach((page) => page.dashboard.setEditing(true)); });
    await settle(60_000);
    expect(server.requests).toHaveLength(2);
    expect(shownViews(host)).toEqual(['view-1', 'view-2']);
  });

  it('keep their views when somebody only reads it', async () => {
    const { server, host, person } = copiedPage();

    person.canEdit = false;
    person.open();
    await settle(60_000);
    expect(server.reads).toEqual([]);
    expect(server.requests).toHaveLength(0);
    expect(shownViews(host)).toEqual(['hidden-1', 'hidden-2']);
  });

  it('keep their views on a phone', async () => {
    const { server, person } = copiedPage();
    const { innerWidth } = window;
    const resize = (width: number) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
      act(() => { window.dispatchEvent(new Event('resize')); });
    };

    resize(390);
    person.open();
    await settle(60_000);
    expect(person.page?.dashboard.mobileContext).toBe(true);
    expect(server.requests).toHaveLength(0);
    person.close();
    resize(innerWidth);
  });

  it('keep views of their own, ordinary views and views that are gone, and no database is opened for it', async () => {
    const { server, tasks, person } = copiedPage({ w1: 'own', w2: 'tasks', w3: 'hidden-3' });

    server.pages.delete('hidden-3');
    viewsOf(tasks).delete('hidden-3');
    const page = person.open({ isSourceOpen: false });

    await settle(60_000);
    expect(server.requests).toHaveLength(0);
    expect(page.services.loadView).not.toHaveBeenCalled();
    // One request for all of them.
    expect(app.ViewService.getMultiple).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Record<string, string>, (person: Person) => void]>([
    ['the page is closed before that', { w1: 'hidden-1', w2: 'hidden-2' }, (person) => person.close()],
    ['the page knows that all of them are its own', { w1: 'own' }, () => undefined],
  ])('ask nobody for their owner when %s', async (_, widgets, leave) => {
    const { server, person } = copiedPage(widgets);

    person.open();
    await settle(5_000);
    const asked = server.reads.length;

    leave(person);
    await settle(60_000);
    expect(server.reads).toHaveLength(asked);
    expect(server.requests).toHaveLength(0);
  });
});

describe('a copy that fails', () => {
  it.each<[string, ServerReply]>([
    ['is refused', { outcome: 'refused' }],
    ['gets no answer', { outcome: 'lost' }],
  ])('and %s does not stop the next one, and is made when editing begins', async (_, reply) => {
    const { server, host, person } = copiedPage();

    answers(server, reply, {});
    person.open();
    await settle(11_000);
    expect(shownViews(host)).toEqual(['hidden-1', 'view-2']);
    person.edit(true);
    await settle();
    expect(shownViews(host)).toEqual([server.requests[2].viewId, 'view-2']);
    expect(server.created).toHaveLength(2);
    expect(server.deleted).toEqual([]);
  });

  it('is made at the next opening', async () => {
    const { server, host, person } = copiedPage({ w1: 'hidden-1' });
    const online = jest.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

    person.open();
    await settle(11_000);
    expect(server.requests).toHaveLength(0);
    person.close();
    online.mockReturnValue(true);
    person.open();
    await settle(11_000);
    expect(shownViews(host)).toEqual(['view-1']);
  });

  it('leaves nothing behind when the server makes it after its widget was removed', async () => {
    const { server, tasks, person } = copiedPage({ w1: 'hidden-1' });

    answers(server, { serverMs: 2_000, outcome: 'lost' });
    person.open();
    await settle(11_000);
    person.change(removeFirst);
    await settle(60_000);
    expect(server.created).toHaveLength(1);
    expect(server.deleted).toContain('view-1');
    expect(server.pages.has('view-1')).toBe(false);
    expect(viewIdsOf(tasks)).toEqual(['tasks', 'hidden-1']);
  });
});

describe('while a copy is made', () => {
  async function copying() {
    const page = copiedPage({ w1: 'hidden-1', w2: 'own' });

    answers(page.server, { serverMs: 2_000 }, {});
    page.person.open();
    await settle(11_000);
    expect(page.server.requests).toHaveLength(1);
    return page;
  }

  it.each<[string, (page: Awaited<ReturnType<typeof copying>>) => void, string[]]>([
    ['the widget is removed', ({ person }) => person.change(removeFirst), ['own']],
    ['the page is closed', ({ person }) => person.close(), ['hidden-1', 'own']],
    ['the person loses access for a moment', ({ person }) => { person.setCanEdit(false); }, ['hidden-1', 'own']],
    [
      'the original was deleted, and this dashboard took its view over',
      ({ tasks }) => viewsOf(tasks).get('hidden-1').set(YjsDatabaseKey.dashboard_owner, DASHBOARD),
      ['hidden-1', 'own'],
    ],
  ])('and %s, the copy is deleted', async (_, interrupt, shown) => {
    const page = await copying();

    interrupt(page);
    await settle(900);
    page.person.canEdit = true;
    await settle(5_000);
    expect(shownViews(page.host)).toEqual(shown);
    expect(page.server.deleted).toEqual(['view-1']);
    expect(viewIdsOf(page.tasks)).not.toContain('view-1');
  });

  it.each<[string, (page: ReturnType<typeof copiedPage>) => void]>([
    ['view', ({ person }) => pickTasks(person)],
    ['database', ({ person }) => act(() => {
      const choice = { widgetId: 'w1', viewId: DASHBOARD, databaseId: HOST };

      void person.page?.dashboard.ownedViews.selectWidgetDatabase(choice);
    })],
  ])('and the person picks another %s, the widget shows the picked one', async (_, pick) => {
    const page = await copying();

    answers(page.server, { serverMs: 3_000 });
    pick(page);
    await settle(1_500);
    expect(page.server.deleted).toEqual(['view-1']);
    expect(shownViews(page.host)).toEqual(['hidden-1', 'own']);
    await settle(2_000);
    expect(shownViews(page.host)).toEqual(['view-2', 'own']);
  });

  it.each<[string, (person: Person) => void]>([
    ['the page is closed', (person) => person.close()],
    ['the person loses access', (person) => person.setCanEdit(false)],
  ])('and %s, no other copy is made', async (_, leave) => {
    const { server, person } = copiedPage();

    answers(server, { serverMs: 2_000 });
    const { services } = person.open();

    await settle(11_000);
    leave(person);
    await settle(60_000);
    expect(server.requests).toHaveLength(1);
    // For the first copy, and to delete it.
    expect(services.loadView).toHaveBeenCalledTimes(2);
  });

  it('and the page is closed and opened again, the widget gets another copy', async () => {
    const { server, host, person } = await copying();

    person.close();
    person.open();
    await settle(100);
    person.edit(true);
    await settle(5_000);
    expect(shownViews(host)).toEqual(['view-2', 'own']);
    expect(server.deleted).toEqual(['view-1']);
  });
});

describe('the own view of a widget', () => {
  it('is deleted with its widget, and the view of the original is not', async () => {
    const { server, host, tasks, person } = copiedPage({ w1: 'hidden-1', w2: 'own' });

    person.open();
    await settle(1_000);
    person.edit(true);
    await settle();
    person.change(removeFirst);
    person.edit(false);
    await settle();
    expect(shownViews(host)).toEqual(['own']);
    expect(server.deleted).toEqual(['view-1']);
    expect(viewIdsOf(tasks)).toEqual(['tasks', 'hidden-1', 'own']);
  });

  it.each<[string, (person: Person) => Promise<void>]>([
    ['was closed and opened again', async (person) => { person.close(); person.open(); }],
    ['was opened again by somebody who had lost access for a while', async (person) => {
      person.setCanEdit(false);
      person.close();
      person.canEdit = true;
      person.open();
      await settle(12_000);
    }],
  ])('stays when changes from before are undone after the page %s', async (_, openAgain) => {
    const { server, host, person } = copiedPage({ w1: 'hidden-1' });

    answers(server, { serverMs: 500 });
    person.open();
    await settle(1_000);
    person.edit(true);
    person.change(addOwn);
    await settle(600);
    expect(shownViews(host)).toEqual(['view-1', 'own']);
    await openAgain(person);
    undo(person);
    expect(shownViews(host)).toEqual(['view-1']);
    await settle(120_000);
    expect(server.requests).toHaveLength(1);
    expect(server.deleted).toEqual([]);
  });

  it.each(['the same person', 'somebody else'])('takes no place any more after %s deleted it', async (who) => {
    const page = copiedPage({ w1: 'hidden-1', w2: 'own' });
    const { server, host, person } = page;
    const other = openForSomebodyElse(page);
    const by = who === 'somebody else' ? other : person;
    const oldRows = rowsOf(host);

    person.open();
    await settle(12_000);
    if (!by.page) by.open();
    by.change(removeFirst);
    by.close();
    await settle(70_000);
    expect(server.deleted).toEqual(['view-1']);
    other.open();
    other.change(() => oldRows);
    await settle(2_000);
    expect(shownViews(host)).toEqual(['hidden-1', 'own']);
  });

  it('takes its place again when somebody else stores older rows, and goes when nobody shows it', async () => {
    const page = copiedPage({ w1: 'hidden-1', w2: 'own' });
    const { server, person } = page;
    const other = openForSomebodyElse(page);

    person.open();
    await settle(9_500);
    other.open();
    await settle(400);
    other.change((rows) => [...rows].reverse());
    await settle(3_000);
    expect(shownViews(person.host)).toEqual(['own', 'view-1']);
    expect(shownViews(other.host)).toEqual(['own', 'view-1']);

    other.change(removeFirst);
    other.close();
    await settle(120_000);
    expect(shownViews(person.host)).toEqual(['own']);
    expect(server.deleted).toEqual(['view-1']);
  });

  it('goes when somebody else picked another view at the same moment', async () => {
    const page = copiedPage({ w1: 'hidden-1' });
    const { server, person } = page;
    const other = openForSomebodyElse(page);

    person.open();
    await settle(5_000);
    other.open();
    await settle(4_500);
    pickTasks(other);
    await settle(3_000);
    expect(server.requests.map(({ sourceViewId }) => sourceViewId)).toEqual(['tasks', 'hidden-1']);
    expect(shownViews(person.host)).toEqual(['view-1']);
    expect(shownViews(other.host)).toEqual(['view-1']);
    await settle(120_000);
    expect(server.deleted).toEqual(['view-2']);
  });

  it('waits for a minute, too, when somebody else got a view for the widget at the same moment', async () => {
    const page = copiedPage({ w1: 'hidden-1', w2: 'own' });
    const { server, host, person } = page;
    const other = openForSomebodyElse(page);

    person.open();
    other.open();
    await settle(11_500);
    expect(server.requests.map(({ viewId }) => server.makers.get(viewId) === other)).toEqual([false, true]);
    expect(shownViews(host)).toEqual(['view-2', 'own']);
    // The rows of the other person can still have the first one.
    person.close();
    await settle(58_000);
    expect(server.deleted).toEqual([]);
    await settle(10_000);
    expect(server.deleted).toEqual(['view-1']);
    expect(shownViews(other.host)).toEqual(['view-2', 'own']);
  });

  it('can be brought back for a minute whenever somebody else removed it', async () => {
    const page = copiedPage({ w1: 'hidden-1', w2: 'own' });
    const { server, person } = page;
    const other = openForSomebodyElse(page);

    person.open();
    await settle(12_000);
    other.open();
    other.change(removeFirst);
    await settle(40_000);
    undo(other);
    await settle(10_000);
    other.change(removeFirst);
    await settle(30_000);
    undo(other);
    await settle(120_000);
    expect(shownViews(person.host)).toEqual(['view-1', 'own']);
    expect(server.deleted).toEqual([]);
  });
});

it('a widget that somebody else added at the same moment comes back', async () => {
  const page = copiedPage({ w1: 'hidden-1' });
  const { host, person } = page;
  const other = openForSomebodyElse(page);

  person.open();
  await settle(9_000);
  other.open();
  await settle(500);
  other.change(addOwn);
  await settle(1_700);
  expect(shownViews(other.host)).toEqual(['view-1']);
  await settle(12_000);
  expect(shownViews(other.host)).toEqual(['view-1', 'own']);
  expect(shownViews(host)).toEqual(['view-1', 'own']);
});
