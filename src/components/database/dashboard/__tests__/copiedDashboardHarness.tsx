/**
 * A copied page with a dashboard, as several people use it. Each of them has an own app with its own documents, and all
 * share one server, which makes and deletes the views. The widgets show views of another database that the original
 * dashboard owns (`hidden-1`, `hidden-2`, …).
 *
 * Keep the `jest.mock` calls in each test file (they are hoisted per file).
 */
import { act, renderHook } from '@testing-library/react';
import * as React from 'react';
import * as Y from 'yjs';

import { AtomicCreationRecord } from '@/application/atomic-creation';
import { ERROR_CODE } from '@/application/constants';
import { DatabaseContextState } from '@/application/database-yjs';
import { DefaultDatabaseViewIntent } from '@/application/database-yjs/creation/create-default-view';
import { readDashboardLayoutSetting, updateDashboardLayoutSetting } from '@/application/database-yjs/dashboard-layout';
import { DashboardRow } from '@/application/database-yjs/dashboard.type';
import {
  DatabaseViewLayout,
  View,
  ViewLayout,
  YDatabase,
  YDatabaseView,
  YDoc,
  YjsDatabaseKey,
  YjsEditorKey,
} from '@/application/types';

import type { DashboardModeStore } from '../hooks/useDashboardModeStore';

export const TASKS = 'tasks-database';
export const DASHBOARD = 'copied-dashboard';
export const HOST = 'copied-database';
const ORIGINAL = 'original-dashboard';

export const databaseOf = (doc: YDoc) => doc.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as YDatabase;
export const rowsOf = (doc: YDoc) => readDashboardLayoutSetting(databaseOf(doc), DASHBOARD).rows;
export const shownViews = (doc: YDoc) => rowsOf(doc).flatMap((row) => row.widgets.map((widget) => widget.viewId));
export const viewIdsOf = (doc: YDoc) => Array.from(databaseOf(doc).get(YjsDatabaseKey.views).keys());

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/**
 * Let the given time pass, with everything that happens in it. (`advanceTimersByTimeAsync` waits a real millisecond for
 * each timer, which is a lot in many sessions.)
 */
export async function settle(ms = 0) {
  const end = Date.now() + ms;
  let isOver = false;

  while (!isOver) {
    await act(async () => {
      await new Promise<void>((resolve) => { process.nextTick(resolve); });
      // The newest timer is the last one of its moment.
      const timer = setTimeout(() => { isOver = true; }, end - Date.now());

      jest.advanceTimersToNextTimer();
      clearTimeout(timer);
    });
  }
}

function addView(doc: YDoc, viewId: string, layout: DatabaseViewLayout, owner?: string) {
  const view = new Y.Map() as YDatabaseView;

  doc.transact(() => {
    databaseOf(doc).get(YjsDatabaseKey.views).set(viewId, view);
    view.set(YjsDatabaseKey.id, viewId);
    view.set(YjsDatabaseKey.name, viewId);
    view.set(YjsDatabaseKey.layout, layout as never);
    if (owner) view.set(YjsDatabaseKey.dashboard_owner, owner);
  });
}

function createDatabase(databaseId: string) {
  const doc = new Y.Doc() as unknown as YDoc;
  const database = new Y.Map() as YDatabase;

  doc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.id, databaseId);
  database.set(YjsDatabaseKey.views, new Y.Map() as never);
  return doc;
}

export function copyDoc(doc: YDoc) {
  const copy = new Y.Doc() as unknown as YDoc;

  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc), 'remote');
  return copy;
}

/** The app keeps some things in variables of its modules, so each person needs these modules once more. */
export function loadApp() {
  let app: ReturnType<typeof requireApp> | undefined;

  jest.isolateModules(() => {
    jest.doMock('react', () => React);
    jest.doMock('yjs', () => Y);
    app = requireApp();
  });
  jest.dontMock('react');
  jest.dontMock('yjs');
  return app as App;
}

type App = ReturnType<typeof requireApp>;

function requireApp() {
  const { DashboardProvider, useDashboardContext, useDashboardSourceRegistry } =
    jest.requireActual<typeof import('../DashboardContext')>('../DashboardContext');
  const { DatabaseContext } =
    jest.requireActual<typeof import('@/application/database-yjs/context')>('@/application/database-yjs/context');
  const { getOrCreateDatabaseHistoryManager } =
    jest.requireActual<typeof import('@/application/database-yjs/history')>('@/application/database-yjs/history');
  const { AtomicCreationPendingError } =
    jest.requireActual<typeof import('@/application/atomic-creation')>('@/application/atomic-creation');
  const { ViewService } =
    jest.requireActual<typeof import('@/application/services/domains')>('@/application/services/domains');
  const { createDefaultDatabaseView } = jest.requireMock<
    typeof import('@/application/database-yjs/creation/create-default-view')
  >('@/application/database-yjs/creation/create-default-view');
  const { abandonViewCreation } = jest.requireMock<typeof import('@/application/atomic-creation/refusal')>(
    '@/application/atomic-creation/refusal'
  );

  return {
    DashboardProvider, useDashboardContext, useDashboardSourceRegistry, DatabaseContext, ViewService,
    getOrCreateDatabaseHistoryManager, AtomicCreationPendingError,
    createDefaultDatabaseView: jest.mocked(createDefaultDatabaseView),
    abandonViewCreation: jest.mocked(abandonViewCreation),
  };
}

/** How the server handles a request: when, when its answer is there, and what becomes of it. */
export interface ServerReply {
  serverMs?: number;
  answerMs?: number;
  /** `lost`: the server did it, but no answer came. `failed`: it never heard of it. */
  outcome?: 'done' | 'refused' | 'lost' | 'failed';
}

export interface ViewRequest {
  viewId: string;
  sourceViewId?: string;
  owner?: string;
  /** The app made the copy by itself. */
  isAutomatic: boolean;
}

export class FakeServer {
  readonly pages = new Map<string, View>();

  readonly reads: string[] = [];

  readonly requests: ViewRequest[] = [];

  readonly created: ViewRequest[] = [];

  /** Who asked for a view. Not in the request: Jest could not report a failed comparison of it. */
  readonly makers = new Map<string, Person>();

  readonly deleted: string[] = [];

  private readonly known = new Set<string>();

  /** Asked for every request: a test can slow the server down, or make it refuse. */
  reply: (kind: 'create' | 'delete' | 'read') => ServerReply = () => ({});

  addPage(viewId: string, extra: Partial<NonNullable<View['extra']>> = {}, layout = ViewLayout.Grid) {
    this.pages.set(viewId, {
      view_id: viewId, name: viewId, icon: null, layout, children: [],
      parent_view_id: [TASKS, DASHBOARD].includes(viewId) ? '' : TASKS,
      extra: { database_id: TASKS, ...extra },
    } as unknown as View);
  }

  async read(viewId: string): Promise<View> {
    const { serverMs = 0 } = this.reply('read');

    this.reads.push(viewId);
    if (serverMs) await wait(serverMs);
    const page = this.pages.get(viewId);

    if (!page) throw Object.assign(new Error('View not found'), { code: ERROR_CODE.RECORD_NOT_FOUND });
    return page;
  }

  async create(request: ViewRequest, by: Person): Promise<ServerReply['outcome']> {
    const { serverMs = 0, answerMs = 0, outcome = 'done' } = this.reply('create');
    const isRepeated = this.known.has(request.viewId);

    this.requests.push(request);
    this.makers.set(request.viewId, by);
    if (outcome !== 'failed') this.known.add(request.viewId);
    if (serverMs) await wait(serverMs);
    if (outcome === 'failed' || (outcome === 'refused' && !isRepeated)) return outcome;
    // The answer to a repeated request is the view that is there already.
    if (!this.created.some(({ viewId }) => viewId === request.viewId)) {
      this.addPage(request.viewId, { dashboard_owner: request.owner });
      this.created.push(request);
    }

    if (answerMs) await wait(answerMs);
    return outcome === 'lost' ? outcome : 'done';
  }

  async delete(viewId: string, by: Person): Promise<void> {
    const { serverMs = 0, outcome = 'done' } = this.reply('delete');

    if (serverMs) await wait(serverMs);
    if (!by.canEdit || outcome !== 'done') throw new Error('The view was not deleted');
    if (!this.pages.has(viewId)) throw new Error('View not found');
    this.pages.delete(viewId);
    this.deleted.push(viewId);
  }
}

/** An open browser tab. Nothing that it was about to do is done after it was closed. */
class BrowserTab {
  isClosed = false;

  /** The requests for a view that are on their way. */
  readonly running = new Set<string>();

  private stop: (error: Error) => void = () => undefined;

  private readonly closed = new Promise<never>((_, reject) => { this.stop = reject; });

  constructor() {
    this.closed.catch(() => undefined);
  }

  close() {
    this.isClosed = true;
    this.stop(new Error('This tab is closed'));
  }

  /** Ask the server. The answer comes only as long as the tab is open. */
  ask<T>(request: () => Promise<T>): Promise<T> {
    return this.isClosed ? this.closed : Promise.race([request(), this.closed]);
  }
}

export interface OpenOptions {
  modeStore?: DashboardModeStore;
  isStrict?: boolean;
  /** Whether the other database is open. A widget that nobody scrolled to has not opened it yet. */
  isSourceOpen?: boolean;
}

/** Somebody who has the copied page in the own app. */
export class Person {
  /** The browser keeps the requests for a view that got no answer. They are repeated with the same id. */
  readonly unanswered = new Map<string, string>();

  page: ReturnType<Person['openPage']> | null = null;

  canEdit = true;

  private tab = new BrowserTab();

  constructor(readonly server: FakeServer, readonly app: App, public host: YDoc, public tasks: YDoc) {
    app.createDefaultDatabaseView.mockImplementation((intent) => this.createView(intent));
    app.abandonViewCreation.mockImplementation(async (error) => this.abandonView(error));
    jest.spyOn(app.ViewService, 'getMultiple').mockImplementation(async (_workspaceId, viewIds) => {
      const { tab } = this;
      const pages = await Promise.all(viewIds.map((viewId) => tab.ask(() => server.read(viewId)).catch(() => null)));

      return pages.filter((page): page is View => page !== null);
    });
  }

  get history() {
    return this.app.getOrCreateDatabaseHistoryManager(this.host);
  }

  open(options: OpenOptions = {}) {
    this.page = this.openPage(options);
    return this.page;
  }

  close() {
    this.page?.unmount();
    this.page = null;
  }

  /** The next page is opened in another tab, which reads the documents from the browser. */
  closeTab() {
    this.tab.close();
    this.close();
    this.tab = new BrowserTab();
    this.host = copyDoc(this.host);
    this.tasks = copyDoc(this.tasks);
  }

  setCanEdit(canEdit: boolean) {
    this.canEdit = canEdit;
    this.page?.rerender();
  }

  change(update: (rows: DashboardRow[]) => DashboardRow[]) {
    act(() => { this.page?.dashboard.updateRows(update); });
  }

  edit(isEditing: boolean) {
    act(() => { this.page?.dashboard.setEditing(isEditing); });
  }

  private openPage({ modeStore, isStrict = false, isSourceOpen = true }: OpenOptions) {
    const { server, host, tasks, tab } = this;
    const { DashboardProvider, DatabaseContext, useDashboardContext, useDashboardSourceRegistry } = this.app;
    const services = {
      databaseDoc: host, databasePageId: DASHBOARD, activeViewId: DASHBOARD, rowMap: {}, workspaceId: 'workspace',
      updatePage: async () => undefined,
      loadView: jest.fn(async () => tasks),
      loadViewMeta: (viewId: string) => tab.ask(() => server.read(viewId)),
      deletePage: (viewId: string) => tab.ask(() => server.delete(viewId, this)),
    };
    const Mode = isStrict ? React.StrictMode : React.Fragment;
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <Mode>
        <DatabaseContext.Provider value={{ ...services, readOnly: !this.canEdit } as unknown as DatabaseContextState}>
          <DashboardProvider modeStore={modeStore}>{children}</DashboardProvider>
        </DatabaseContext.Provider>
      </Mode>
    );
    const { result, rerender, unmount } = renderHook(
      () => ({ dashboard: useDashboardContext(), registry: useDashboardSourceRegistry() }),
      { wrapper }
    );

    if (isSourceOpen) act(() => { result.current.registry.registerSourceDoc(TASKS, tasks); });
    return { services, get dashboard() { return result.current.dashboard; }, rerender, unmount };
  }

  /** `createDefaultDatabaseView` */
  private async createView(intent: DefaultDatabaseViewIntent): Promise<string> {
    const { tab, unanswered, server } = this;
    const id = intent.recoveryKey ?? '';
    const failure = (cause: unknown) =>
      new this.app.AtomicCreationPendingError({ id, requestId: id, state: 'pending' } as AtomicCreationRecord, cause);

    if (tab.running.has(id)) throw failure(new Error('Creation is already in progress'));
    const viewId = unanswered.get(id) ?? `view-${server.requests.length + 1}`;
    const { sourceViewId, dashboardOwner: owner } = intent;
    // People pick other views, and they duplicate widgets.
    const isAutomatic = Boolean(sourceViewId?.startsWith('hidden')) && id.includes('dashboard-pick');
    const request = { viewId, sourceViewId, owner, isAutomatic };

    unanswered.set(id, viewId);
    tab.running.add(id);
    try {
      const outcome = await tab.ask(() => server.create(request, this));

      if (outcome === 'lost' || outcome === 'failed') throw failure(new Error('No answer'));
      unanswered.delete(id);
      if (outcome === 'refused') throw failure({ code: ERROR_CODE.NOT_HAS_PERMISSION });
      addView(intent.databaseDoc, viewId, intent.layout, owner);
      return viewId;
    } finally {
      tab.running.delete(id);
    }
  }

  /** `abandonViewCreation` */
  private abandonView(error: unknown) {
    const id = error instanceof this.app.AtomicCreationPendingError ? error.recordId : '';
    const viewId = this.unanswered.get(id);

    this.unanswered.delete(id);
    return { viewIds: viewId ? [viewId] : [], restoreId: 'original' };
  }
}

interface Message {
  /** Which of the documents of a person it is for. */
  index: number;
  update: Uint8Array;
}

/** What one person changes arrives at the others: later, and in the same order. */
export class Network {
  private readonly last = new Map<Person, { sent: number; arrival: number }>();

  private readonly onTheWay = new Map<Person, Message[]>();

  constructor(
    private readonly people: Person[],
    private readonly documentsOf: (person: Person) => Y.Doc[],
    private readonly options: { delay: () => number; isJoined?: () => boolean }
  ) {
    people.forEach((person) => this.connect(person));
  }

  isQuiet(person?: Person) {
    return Array.from(this.onTheWay).every(([by, messages]) => (person && by !== person) || messages.length === 0);
  }

  /** Call it again when the person has new documents. */
  connect(person: Person) {
    this.documentsOf(person).forEach((doc, index) => {
      doc.on('update', (update: Uint8Array, _origin: unknown, _doc: Y.Doc, { local }: Y.Transaction) => {
        if (local && this.documentsOf(person)[index] === doc) this.send(person, { index, update });
      });
    });
  }

  private send(person: Person, message: Message) {
    const messages = this.onTheWay.get(person) ?? [];
    const sent = Date.now();
    const last = this.last.get(person) ?? { sent: 0, arrival: 0 };
    const arrival = last.sent === sent ? last.arrival : Math.max(last.arrival, sent + this.options.delay());

    messages.push(message);
    this.onTheWay.set(person, messages);
    this.last.set(person, { sent, arrival });
    setTimeout(() => {
      // After a gap, everything that waits arrives as one change.
      const arrived = messages.splice(0, this.options.isJoined?.() ? messages.length : 1);

      this.people.filter((other) => other !== person).forEach((other) => this.deliver(other, arrived));
    }, arrival - sent);
  }

  private deliver(to: Person, messages: Message[]) {
    this.documentsOf(to).forEach((doc, index) => {
      const updates = messages.flatMap((message) => (message.index === index ? [message.update] : []));

      if (updates.length > 0) Y.applyUpdate(doc, Y.mergeUpdates(updates), 'remote');
    });
  }
}

/** The copied page right after the server made it. `widgets` name the view that each widget shows. */
export function createCopiedPage(widgets: Record<string, string>) {
  const host = createDatabase(HOST);
  const tasks = createDatabase(TASKS);
  const server = new FakeServer();

  server.addPage(TASKS, { is_database_container: true });
  server.addPage('tasks');
  server.addPage(DASHBOARD, { database_id: HOST }, ViewLayout.Dashboard);
  addView(tasks, 'tasks', DatabaseViewLayout.Grid);
  addView(host, DASHBOARD, DatabaseViewLayout.Dashboard);
  Object.values(widgets).forEach((viewId) => {
    if (server.pages.has(viewId)) return;
    const owner = viewId.startsWith('hidden') ? ORIGINAL : DASHBOARD;

    server.addPage(viewId, { dashboard_owner: owner });
    addView(tasks, viewId, DatabaseViewLayout.Board, owner);
  });
  host.transact(() => updateDashboardLayoutSetting(databaseOf(host).get(YjsDatabaseKey.views).get(DASHBOARD), {
    rows: Object.entries(widgets).map(([id, viewId]) => ({
      id: `row-${id}`, height: 360, widgets: [{ id, viewId, databaseId: TASKS, width: 12 }],
    })),
  }));
  return { server, host, tasks };
}
