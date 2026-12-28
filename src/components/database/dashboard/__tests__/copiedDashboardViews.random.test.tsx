import { act, cleanup } from '@testing-library/react';
import * as Y from 'yjs';

import {
  addDashboardWidget,
  createDashboardWidget,
  DASHBOARD_LAYOUT_ORIGIN,
  removeDashboardWidget,
  setDashboardRowHeight,
} from '@/application/database-yjs/dashboard-layout';
import { DashboardRow } from '@/application/database-yjs/dashboard.type';
import { YDoc } from '@/application/types';

import {
  copyDoc,
  createCopiedPage,
  DASHBOARD,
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
 * Two people use a copied page at the same time, in many short sessions: they add, remove and change widgets, undo it,
 * lose access and close the page or the browser tab at any moment. What one does arrives late at the other, and the
 * server is slow, refuses requests or does not answer. Whatever happens:
 * - no view of the original dashboard and no view that a widget shows is deleted;
 * - no copy is forgotten;
 * - the copies never undo what somebody did.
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

const SESSIONS = 1_000;
const apps = [loadApp(), loadApp()];

function createRandom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);

    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };

  const upTo = (max: number) => Math.floor(next() * max);

  return { chance: (share: number) => next() < share, upTo, pick: <T,>(items: T[]): T => items[upTo(items.length)] };
}

class Session {
  readonly problems: string[] = [];

  /** Copies that may stay on the server: it refused to delete them, or their tab was closed. */
  private readonly leftOver = new Set<string>();

  /** Views that somebody brought back when they were deleted already, or almost. */
  private readonly revived = new Set<string>();

  /** What the rows of each person would be without the automatic copies. */
  private readonly layouts = new Map<Person, Y.Doc>();

  /** Somebody changed rows whose correction was on its way, or the app that had to correct them could not do it. */
  private isBlurred = false;

  /** Not every blurred session loses something. */
  hasLostChange = false;

  automaticWrites = 0;

  private widgetCount = 0;

  private isHealthy = false;

  private readonly random;

  private readonly page = createCopiedPage({ w1: 'hidden-1', w2: 'hidden-2', w3: 'own' });

  private readonly people: Person[];

  private readonly network;

  constructor(seed: number) {
    const { chance, upTo } = (this.random = createRandom(seed));
    const { server, host, tasks } = this.page;
    const isSlow = chance(0.3);
    const deleteView = server.delete.bind(server);

    server.reply = (kind) => this.reply(kind);
    server.delete = async (viewId, by) => {
      this.checkDeletion(viewId, by);
      await deleteView(viewId, by).catch((error) => {
        this.leftOver.add(viewId);
        throw error;
      });
      if (this.people.some(({ host: doc }) => shownViews(doc).includes(viewId))) this.revived.add(viewId);
    };

    this.people = [host, copyDoc(host)].map((doc, index) => new Person(server, apps[index], doc, copyDoc(tasks)));
    this.people.forEach((person) => this.watch(person));
    this.network = new Network(this.people, (person) => [person.host, person.tasks, this.layouts.get(person) as Y.Doc], {
      delay: () => (this.isHealthy ? 20 : upTo(isSlow && chance(0.2) ? 9_000 : 1_500)),
      isJoined: () => chance(0.2),
    });
  }

  private reply(kind: 'create' | 'delete' | 'read'): ServerReply {
    const { chance, upTo } = this.random;

    if (this.isHealthy) return { serverMs: 50 };
    if (kind === 'read') return { serverMs: upTo(300) };
    const outcome = chance(0.7) ? 'done' : kind === 'delete' || chance(0.5) ? 'refused' : chance(0.5) ? 'lost' : 'failed';

    return { serverMs: upTo(chance(0.2) ? 9_000 : 2_000), answerMs: upTo(1_000), outcome };
  }

  // ---- The documents of a person ------------------------------------------

  private layoutOf({ host }: Person) {
    const { created } = this.page.server;
    const originalOf = (viewId: string) =>
      created.find((view) => view.viewId === viewId && view.isAutomatic)?.sourceViewId ?? viewId;

    return JSON.stringify(rowsOf(host).map((row) => [
      row.id, row.height, row.widgets.map((widget) => [widget.id, originalOf(widget.viewId)]),
    ]));
  }

  private expectedLayout(person: Person) {
    return this.layouts.get(person)?.getMap('dashboard').get('layout');
  }

  private watch(person: Person) {
    const { host } = person;
    const before = this.layouts.get(person);
    const layout = new Y.Doc();

    if (before) Y.applyUpdate(layout, Y.encodeStateAsUpdate(before));
    else {
      layout.clientID = 1;
      layout.getMap('dashboard').set('layout', this.layoutOf(person));
    }

    // The same id: Yjs decides in the same way which of two changes it keeps.
    host.clientID = layout.clientID = 10 + this.random.upTo(1_000_000) * 2 + this.people.indexOf(person);
    this.layouts.set(person, layout);
    this.watchViews(host);
    this.watchChanges(person, host, layout);
  }

  private watchViews(host: YDoc) {
    let views = shownViews(host);

    host.on('beforeObserverCalls', ({ local, origin }: Y.Transaction) => {
      const before = views;

      views = shownViews(host);
      if (!local || origin === DASHBOARD_LAYOUT_ORIGIN.ownViews) return;
      views
        .filter((viewId) => !before.includes(viewId) && this.page.server.deleted.includes(viewId))
        .forEach((viewId) => this.revived.add(viewId));
    });
  }

  private watchChanges(person: Person, host: YDoc, expected: Y.Doc) {
    let layout = this.layoutOf(person);

    host.on('afterTransaction', ({ local, origin }: Y.Transaction) => {
      if (person.host !== host) return;
      const before = layout;
      const isAutomatic = origin === DASHBOARD_LAYOUT_ORIGIN.ownViews;

      layout = this.layoutOf(person);
      if (isAutomatic) this.automaticWrites += 1;
      if (!local || isAutomatic || layout === before) return;
      if (before !== this.expectedLayout(person)) this.isBlurred = true;
      expected.getMap('dashboard').set('layout', layout);
    });
  }

  // ---- What people do -----------------------------------------------------

  private readonly actions: [number, (person: Person) => void][] = [
    [3, (person) => person.close()],
    [2, (person) => this.closeTab(person)],
    [5, (person) => person.edit(true)],
    [4, (person) => person.edit(false)],
    [2, (person) => this.takeAccess(person)],
    [5, (person) => this.addWidget(person)],
    [5, (person) => this.withWidget(person, (id) => person.change((rows) => removeDashboardWidget(rows, id)))],
    [3, (person) => person.change((rows) => setDashboardRowHeight(rows, rows[0]?.id, 200 + this.random.upTo(400)))],
    [3, (person) => person.change((rows) => [...rows].reverse())],
    [6, (person) => { if (person.canEdit) act(() => { person.history.undo(); }); }],
    [3, (person) => { if (person.canEdit) act(() => { person.history.redo(); }); }],
    [3, (person) => this.withWidget(person, (widgetId) => {
      void person.page?.dashboard.ownedViews.selectWidgetView({ widgetId, viewId: 'tasks', databaseId: TASKS });
    })],
    [2, (person) => this.withWidget(person, (id) => { void person.page?.dashboard.ownedViews.duplicateWidget(id); })],
  ];

  async step() {
    const { chance, upTo, pick } = this.random;
    const person = pick(this.people);

    if (!person.canEdit && chance(0.5)) person.setCanEdit(true);
    else if (!person.page) person.open();
    // Nobody works with rows that are corrected in the next moment.
    else if (this.layoutOf(person) === this.expectedLayout(person)) {
      pick(this.actions.flatMap(([weight, action]) => Array.from({ length: weight }, () => action)))(person);
    }

    await settle(upTo(pick([50, 3_000, 3_000, 12_000])));
  }

  private withWidget(person: Person, action: (widgetId: string) => void) {
    const widgets = rowsOf(person.host).flatMap((row) => row.widgets);

    if (widgets.length > 0) act(() => action(this.random.pick(widgets).id));
  }

  private addWidget(person: Person) {
    const id = `new-${(this.widgetCount += 1)}`;

    this.page.server.addPage(id, { dashboard_owner: DASHBOARD });
    person.change((rows: DashboardRow[]) =>
      addDashboardWidget(rows, createDashboardWidget(id, TASKS, 12, id), { type: 'new_row' }));
  }

  private takeAccess(person: Person) {
    if (!this.network.isQuiet()) this.isBlurred = true;
    person.setCanEdit(false);
  }

  /** From now on nobody looks after the copies of this tab. */
  private closeTab(person: Person) {
    const { created, makers } = this.page.server;

    if (!this.network.isQuiet()) this.isBlurred = true;
    created.forEach(({ viewId }) => { if (makers.get(viewId) === person) this.leftOver.add(viewId); });
    person.closeTab();
    this.watch(person);
    this.network.connect(person);
  }

  // ---- What must be true --------------------------------------------------

  private checkDeletion(viewId: string, by: Person) {
    const isShownBy = (person: Person) => shownViews(person.host).includes(viewId);
    const page = this.page.server.pages.get(viewId);

    if (page && page.extra?.dashboard_owner !== DASHBOARD) this.problems.push(`${viewId} is not ours`);
    if (isShownBy(by) || (this.network.isQuiet() && this.people.some(isShownBy))) {
      this.problems.push(`${viewId} is shown`);
    }
  }

  /** Both come back to a server that works. */
  async finish() {
    this.isHealthy = true;
    await settle(20_000);
    this.people.forEach((person) => person.setCanEdit(true));
    this.people.forEach((person) => person.close());
    this.people[0].open();
    await settle(120_000);
    this.checkRows();
    this.checkViews();
    this.people.forEach((person) => person.close());
    // Everything else remembers the documents.
    jest.clearAllTimers();
    jest.clearAllMocks();
    cleanup();
  }

  private checkRows() {
    const [person, other] = this.people;
    const [layout, expected] = [this.layoutOf(person), this.expectedLayout(person)];

    if (JSON.stringify(rowsOf(other.host)) !== JSON.stringify(rowsOf(person.host))) {
      this.problems.push('they see different rows');
    }

    this.hasLostChange = layout !== expected;
    if (this.hasLostChange && !this.isBlurred) this.problems.push(`a change was lost: ${layout} instead of ${expected}`);
    if (this.automaticWrites > 60) this.problems.push(`${this.automaticWrites} automatic writes`);
  }

  private checkViews() {
    const { pages, created, makers } = this.page.server;
    const [{ host, tasks }] = this.people;
    const shown = shownViews(host);

    shown.forEach((viewId) => {
      if (viewId.startsWith('hidden')) this.problems.push(`${viewId} is still shown`);
      if (!pages.has(viewId) && !this.revived.has(viewId)) this.problems.push(`${viewId} is shown and deleted`);
    });
    created.forEach(({ viewId, isAutomatic }) => {
      const isUnanswered = Array.from(makers.get(viewId)?.unanswered.values() ?? []).includes(viewId);
      const isKnown = shown.includes(viewId) || isUnanswered;

      if (isAutomatic && pages.has(viewId) && !isKnown && !this.leftOver.has(viewId)) {
        this.problems.push(`${viewId} is forgotten`);
      }
    });
    ['tasks', 'hidden-1', 'hidden-2'].forEach((viewId) => {
      if (!pages.has(viewId) || !viewIdsOf(tasks).includes(viewId)) this.problems.push(`${viewId} was deleted`);
    });
  }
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

it(`loses nothing in ${SESSIONS} sessions of two people`, async () => {
  const failed: Record<number, string[]> = {};
  let lost = 0;

  for (let seed = 1; seed <= SESSIONS; seed += 1) {
    const session = new Session(seed);

    for (let step = 0; step < 16; step += 1) await session.step();
    await session.finish();
    if (session.problems.length > 0) failed[seed] = session.problems;
    if (session.hasLostChange) lost += 1;
  }

  expect(failed).toEqual({});
  expect(lost).toBeLessThan(SESSIONS / 100);
}, 300_000);
