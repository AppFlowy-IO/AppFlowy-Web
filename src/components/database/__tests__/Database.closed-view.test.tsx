import { act, cleanup, render } from '@testing-library/react';
import { ReactNode, useEffect, useRef } from 'react';
import * as Y from 'yjs';

import {
  cellsIn,
  DATABASE_ID,
  databaseDoc,
  databaseIn,
  Failure,
  NO_ACCESS,
  rowDoc,
  VIEW_ID,
} from '@/application/database-yjs/__tests__/database-documents';
import { formula, link, NAME, pass, relation, rollup, text } from '@/application/database-yjs/__tests__/open-views';
import { DEFAULT_CHART_EXTENDED_SETTINGS } from '@/application/database-yjs/chart-extended-settings';
import { ChartAggregationType, ChartLayoutSettings, ChartType } from '@/application/database-yjs/chart.type';
import { useDatabaseContext } from '@/application/database-yjs/context';
import { plainToYCondition } from '@/application/database-yjs/dashboard-private';
import { DateGroupCondition, FieldType } from '@/application/database-yjs/database.type';
import { invalidateDatabaseDependenciesAfterRestore } from '@/application/database-yjs/restore-dependencies';
import { useCellSelector, useGridGroupingSelector } from '@/application/database-yjs/selector';
import { YDoc, YjsDatabaseKey } from '@/application/types';
import { toCategoryItems } from '@/components/database/chart/hooks/chartSeries';
import { useChartData } from '@/components/database/chart/hooks/useChartData';
import {
  DashboardLoadSchedulerProvider,
  useWidgetLoadStart,
} from '@/components/database/dashboard/DashboardLoadScheduler';
import Database, { Database2Props } from '@/components/database/Database';

/** The rows of all databases by their id, as the browser has stored them. */
const mockPages = new Map<string, YDoc>();
const mockPageOf = (rowKey: string) => mockPages.get(rowKey.split('_rows_')[1]);
/** From when on a download has rows, and when it ends. */
const mockDownload = { rowsAt: 0, endsAt: 0 };
/** Stands in for the layouts of a view. */
let mockLayout: (viewId: string) => ReactNode = () => null;

jest.mock('react-i18next', () => {
  const t = (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key;

  return { useTranslation: () => ({ t }) };
});
jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (_key: string, fallback: string) => fallback,
  isDevelopmentOrTestEnvironment: () => true,
}));
jest.mock('@/components/app/view-actions/useViewActionPermissions', () => ({
  useViewActionPermissions: () => ({ canWrite: false, canShare: false }),
}));
jest.mock('@/application/database-blob', () => ({
  getDatabaseRowDocFromSeed: (rowKey: string) => (Date.now() >= mockDownload.rowsAt ? mockPageOf(rowKey) ?? null : null),
  holdsDatabaseSourceRows: () => false,
  isDatabaseSourceResident: () => false,
  peekDatabaseRowDocSeed: () => null,
  prefetchDatabaseBlobDiff: async (
    _workspaceId: string,
    _databaseId: string,
    options: { onSeedsProgress?: () => void; onSeedsReady?: () => void }
  ) => {
    const until = (time: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, time - Date.now())));

    await until(mockDownload.rowsAt);
    options.onSeedsProgress?.();
    await until(mockDownload.endsAt);
    options.onSeedsReady?.();
  },
  releaseDatabaseRowDocSeedCache: () => undefined,
  retainDatabaseRowDocSeedCache: () => undefined,
  subscribeToDatabaseSourceResidency: () => () => undefined,
}));
jest.mock('@/application/services/js-services/cache', () => ({
  getCachedRowDoc: () => undefined,
  openRowDoc: async (rowKey: string) => mockPageOf(rowKey),
}));
jest.mock('@/components/database/DatabaseRow', () => ({ DatabaseRow: () => null }));
jest.mock('@/components/database/DatabaseRowModal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/database/DatabaseViews', () => ({
  __esModule: true,
  default: ({ activeViewId }: { activeViewId: string }) => <>{mockLayout(activeViewId)}</>,
}));

const OTHER_VIEW = 'other-view';
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => from + index);

const CHART: ChartLayoutSettings = {
  chartType: ChartType.Bar,
  xFieldId: 'tasks',
  aggregationType: ChartAggregationType.Count,
  showEmptyValues: true,
  cumulative: false,
  dateCondition: DateGroupCondition.Month,
  extended: { ...DEFAULT_CHART_EXTENDED_SETTINGS, xSort: 'label_asc' },
};
const BY_TASK = [{ id: 'g1', field_id: 'tasks', ty: FieldType.Relation, content: '', groups: [] }];

interface Content {
  /** The rows of the view, by their number. */
  rows: number[];
  shows?: 'cells' | 'chart' | 'groups';
  fields?: string[];
}

interface AppOptions {
  projects: number;
  /** How long the browser takes to open a page for the first time. It opens one after the other. */
  pageTakes?: number;
  /** The same for the database of the tasks. */
  tasksTake?: number;
  isGrouped?: boolean;
}

let apps = 0;

/** An app with a database of projects. Every project has a task of its own, which a relation leads to. */
function openApp({ projects, pageTakes = 8, tasksTake = 0, isGrouped }: AppOptions) {
  apps += 1;
  const id = (kind: string, index: number) => `${kind}-${apps}-${index}`;
  const rowIds = range(0, projects).map((index) => id('project', index));
  const taskIds = range(0, projects).map((index) => id('task', index));
  const contents: Record<string, Content> = {};
  const shown = new Map<string, unknown>();
  const app: { tasksAway?: Failure } = {};

  mockPages.clear();
  rowIds.forEach((rowId, index) => {
    mockPages.set(rowId, rowDoc({ id: rowId, cells: { tasks: link(taskIds[index]) } }));
    mockPages.set(taskIds[index], rowDoc({ id: taskIds[index], cells: { name: text(`Task ${index}`) } }));
  });

  const fields = [
    relation('tasks'),
    rollup('work', 'tasks'),
    formula('tenfold', 'prop("work") * 10'),
    formula('names', 'prop("tasks").join(" and ")'),
  ];
  const doc = databaseDoc({
    fields: Object.fromEntries(fields.map((field) => [field.id, field])),
    view: isGrouped ? { groups: BY_TASK } : {},
  });
  const tasks = databaseDoc({ fields: { name: NAME } });
  const views = databaseIn(doc).get(YjsDatabaseKey.views) as unknown as Y.Map<unknown>;

  doc.guid = DATABASE_ID;
  views.set(OTHER_VIEW, plainToYCondition({ id: OTHER_VIEW, layout: 0 }));

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  /** What was opened once is in memory. */
  const openedPages = new Map<string, Promise<YDoc>>();
  let storage: Promise<unknown> = Promise.resolve();
  const createRow = async (rowKey: string) => {
    const opened = openedPages.get(rowKey) ?? storage.then(() => sleep(pageTakes)).then(() => mockPageOf(rowKey)!);

    if (!openedPages.has(rowKey)) storage = opened;
    openedPages.set(rowKey, opened);
    return opened;
  };

  let openedTasks: Promise<YDoc> | undefined;
  const loadView = async () => {
    if (app.tasksAway) {
      const { error, takes } = app.tasksAway;

      await sleep(takes);
      if (app.tasksAway) throw error;
    }

    return (openedTasks ??= sleep(tasksTake).then(() => tasks));
  };

  function Cell({ viewId, rowId, fieldId }: { viewId: string; rowId: string; fieldId: string }) {
    shown.set(`${viewId}:${rowId}:${fieldId}`, String(useCellSelector({ rowId, fieldId })?.data ?? ''));
    return null;
  }

  function Row({ viewId, rowId }: { viewId: string; rowId: string }) {
    const { ensureRow } = useDatabaseContext();

    // As a row of a grid does.
    useEffect(() => void ensureRow?.(rowId), [ensureRow, rowId]);
    return (
      <>
        {contents[viewId].fields?.map((fieldId) => (
          <Cell fieldId={fieldId} key={fieldId} rowId={rowId} viewId={viewId} />
        ))}
      </>
    );
  }

  function Chart({ viewId }: { viewId: string }) {
    const { seriesData } = useChartData({ settings: CHART });

    shown.set(
      viewId,
      toCategoryItems(seriesData).map(({ label }) => label)
    );
    return null;
  }

  function Groups({ viewId }: { viewId: string }) {
    shown.set(
      viewId,
      useGridGroupingSelector().groups.map(({ label }) => label)
    );
    return null;
  }

  mockLayout = (viewId) => {
    const { rows, shows } = contents[viewId];

    if (shows === 'chart') return <Chart viewId={viewId} />;
    if (shows === 'groups') return <Groups viewId={viewId} />;
    return rows.map((index) => <Row key={rowIds[index]} rowId={rowIds[index]} viewId={viewId} />);
  };

  /** Gives a view its content, and returns what the page shows. */
  const database = (viewId: string, content: Content, props: Partial<Database2Props> = {}) => {
    const orders = content.rows.map((index) => ({ id: rowIds[index], height: 36 }));

    contents[viewId] = content;
    (views.get(viewId) as Y.Map<unknown>).set(YjsDatabaseKey.row_orders, Y.Array.from(orders));
    return (
      <Database
        {...props}
        activeViewId={viewId}
        createRow={createRow}
        databaseName=''
        databasePageId={viewId}
        doc={doc}
        getViewIdFromDatabaseId={async (databaseId) => databaseId}
        key={viewId}
        loadView={loadView}
        onChangeView={() => undefined}
        readOnly={false}
        workspaceId='workspace'
      />
    );
  };

  return Object.assign(app, {
    database,
    open: (viewId: string, content: Content) => render(database(viewId, content)),
    /** What a view shows for a property, each value only once. */
    values: (viewId: string, fieldId: string) => [
      ...new Set(contents[viewId].rows.map((index) => shown.get(`${viewId}:${rowIds[index]}:${fieldId}`))),
    ],
    shown: (viewId: string) => shown.get(viewId),
    renameTask: (index: number, name: string) =>
      act(() => void cellsIn(mockPages.get(taskIds[index])!).get('name')!.set('data', name)),
  });
}

describe('a view beside another one of the same database that is closed', () => {
  beforeEach(() => {
    invalidateDatabaseDependenciesAfterRestore();
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 27, 12, 0));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    Object.assign(mockDownload, { rowsAt: 0, endsAt: 0 });
  });

  afterEach(async () => {
    cleanup();
    await jest.advanceTimersByTimeAsync(30_000);
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const CELLS: Content = { rows: range(0, 20), fields: ['work', 'tenfold'] };

  const expectCells = (app: ReturnType<typeof openApp>) =>
    expect([app.values(VIEW_ID, 'work'), app.values(VIEW_ID, 'tenfold')]).toEqual([['1'], ['10']]);

  it.each([20, 100, 300, 500, 1_000])('keeps its rollups: after %s ms', async (closedAfter) => {
    const app = openApp({ projects: 60 });

    app.open(VIEW_ID, CELLS);
    await pass(10_000);
    expectCells(app);
    // It has forty other rows first, and then the same ones.
    const other = app.open(OTHER_VIEW, { ...CELLS, rows: [...range(20, 60), ...range(0, 20)] });

    await pass(closedAfter, 10);
    other.unmount();
    await pass(5_000, 100);
    expectCells(app);
    await pass(30 * 60_000, 10_000);
    expectCells(app);
  });

  it.each([20, 100, 300, 500, 1_000])('gets its rollups: after %s ms', async (closedAfter) => {
    const app = openApp({ projects: 20, pageTakes: 20 });

    app.open(VIEW_ID, CELLS);
    const other = app.open(OTHER_VIEW, CELLS);

    await pass(closedAfter, 10);
    other.unmount();
    await pass(5_000, 100);
    expectCells(app);
  });

  describe('on a dashboard that is scrolled', () => {
    const { IntersectionObserver } = window;
    let report: (visible: string[]) => void;

    beforeEach(() => {
      const targets = new Set<HTMLElement>();

      window.IntersectionObserver = class {
        constructor(callback: IntersectionObserverCallback) {
          report = (visible) =>
            act(() =>
              callback(
                [...targets].map((target) => ({ target, isIntersecting: visible.includes(target.id) })) as never,
                this as never
              )
            );
        }

        observe = (target: HTMLElement) => targets.add(target);
        unobserve = (target: HTMLElement) => targets.delete(target);
        disconnect = () => targets.clear();
      } as never;
    });

    afterEach(() => {
      window.IntersectionObserver = IntersectionObserver;
    });

    /** A database that is mounted when it is its turn, and tells when it is gone. */
    function Loaded({ report, children }: { report: (state: 'opened' | 'suspended') => void; children: ReactNode }) {
      useEffect(() => {
        report('opened');
        return () => queueMicrotask(() => queueMicrotask(() => report('suspended')));
      }, [report]);
      return <>{children}</>;
    }

    function Widget({ id, children }: { id: string; children: (report: never) => ReactNode }) {
      const boxRef = useRef<HTMLDivElement>(null);

      return (
        <div id={id} ref={boxRef}>
          <Content boxRef={boxRef} id={id}>
            {children}
          </Content>
        </div>
      );
    }

    function Content({
      id,
      boxRef,
      children,
    }: {
      id: string;
      boxRef: React.RefObject<HTMLDivElement>;
      children: (report: never) => ReactNode;
    }) {
      const { started, report } = useWidgetLoadStart({ widgetId: id, sourceId: DATABASE_ID, boxRef, resume: false });

      return started ? <Loaded report={report}>{children(report as never)}</Loaded> : null;
    }

    function Dashboard({ order, children }: { order: string[]; children: (id: string, report: never) => ReactNode }) {
      const scrollRef = useRef<HTMLDivElement>(null);

      return (
        <DashboardLoadSchedulerProvider hostSourceId='host' order={order} scrollRef={scrollRef}>
          <div ref={scrollRef}>
            {order.map((id) => (
              <Widget id={id} key={id}>
                {(report) => children(id, report)}
              </Widget>
            ))}
          </div>
        </DashboardLoadSchedulerProvider>
      );
    }

    it.each([
      ['above', 600, 100],
      ['above', 800, 100],
      ['above', 3_050, 3_000],
      ['below', 700, 100],
      ['below', 800, 100],
      ['below', 3_050, 3_000],
    ])('gets its rollups: %s it, after %s ms, a download of %s ms', async (place, closedAfter, download) => {
      const app = openApp({ projects: 20, pageTakes: 20 });
      const order = place === 'below' ? [VIEW_ID, OTHER_VIEW] : [OTHER_VIEW, VIEW_ID];

      Object.assign(mockDownload, { rowsAt: Date.now() + 100, endsAt: Date.now() + download });
      const databases = Object.fromEntries(
        order.map((viewId) => [
          viewId,
          (report: never) =>
            app.database(viewId, CELLS, { isDashboardWidget: true, isDocumentBlock: true, onLoadStateChange: report }),
        ])
      );

      render(<Dashboard order={order}>{(viewId, report) => databases[viewId](report)}</Dashboard>);
      report([VIEW_ID, OTHER_VIEW]);
      await pass(closedAfter, 10);
      report([VIEW_ID]);
      await pass(10_000, 100);
      expectCells(app);
    });
  });

  const TITLES = ['Task 0', 'Task 1', 'Task 2'];
  const TITLED: [string, Content][] = [
    ['cells with the same titles', { rows: range(0, 3), fields: ['names'] }],
    ['a chart', { rows: range(0, 3), shows: 'chart' }],
    ['groups', { rows: range(0, 3), shows: 'groups' }],
  ];

  it.each(TITLED)(
    'has the titles of its chart although it follows one that asked for them: %s',
    async (_kind, content) => {
      const app = openApp({ projects: 3, tasksTake: 3_000, isGrouped: content.shows === 'groups' });
      const other = app.open(VIEW_ID, content);

      await pass(1_000, 20);
      other.unmount();
      app.open(OTHER_VIEW, { rows: range(0, 3), shows: 'chart' });
      await pass(4_000, 100);
      expect(app.shown(OTHER_VIEW)).toEqual(TITLES);
    }
  );

  describe.each(TITLED)('keeps the titles of its chart: %s', (_kind, content) => {
    const openBoth = async () => {
      const app = openApp({ projects: 60, isGrouped: content.shows === 'groups' });

      app.open(OTHER_VIEW, { rows: range(0, 3), shows: 'chart' });
      await pass(5_000, 100);
      expect(app.shown(OTHER_VIEW)).toEqual(TITLES);
      return { app, open: () => app.open(VIEW_ID, { ...content, rows: [...range(3, 60), ...range(0, 3)] }) };
    };

    it.each([20, 100, 300, 1_000])('after %s ms', async (closedAfter) => {
      const { app, open } = await openBoth();
      const other = open();

      await pass(closedAfter, 10);
      other.unmount();
      await pass(20 * 60_000, 10_000);
      expect(app.shown(OTHER_VIEW)).toEqual(TITLES);
    });

    it('during an outage', async () => {
      const { app, open } = await openBoth();

      app.tasksAway = NO_ACCESS;
      const other = open();

      await pass(27_000, 500);
      other.unmount();
      await pass(10_000, 500);
      app.tasksAway = undefined;
      await pass(20 * 60_000, 10_000);
      expect(app.shown(OTHER_VIEW)).toEqual(TITLES);
    });
  });

  it('shows a new title in its chart', async () => {
    const app = openApp({ projects: 3 });

    app.open(OTHER_VIEW, { rows: range(0, 3), shows: 'chart' });
    await pass(3_000, 100);
    app.renameTask(1, 'Task 1b');
    await pass(3_000, 100);
    expect(app.shown(OTHER_VIEW)).toEqual(['Task 0', 'Task 1b', 'Task 2']);
  });
});
