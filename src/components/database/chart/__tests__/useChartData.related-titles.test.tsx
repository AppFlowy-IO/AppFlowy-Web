import { act, cleanup } from '@testing-library/react';

import { NO_ACCESS } from '@/application/database-yjs/__tests__/database-documents';
import { link, NAME, openTab, pass, relation, text } from '@/application/database-yjs/__tests__/open-views';
import { DEFAULT_CHART_EXTENDED_SETTINGS } from '@/application/database-yjs/chart-extended-settings';
import { ChartAggregationType, ChartLayoutSettings, ChartType } from '@/application/database-yjs/chart.type';
import { DateGroupCondition } from '@/application/database-yjs/database.type';
import { invalidateDatabaseDependenciesAfterRestore } from '@/application/database-yjs/restore-dependencies';
import { toCategoryItems } from '@/components/database/chart/hooks/chartSeries';
import { useChartData } from '@/components/database/chart/hooks/useChartData';

jest.mock('@/utils/runtime-config', () => ({ getConfigValue: (_key: string, fallback: string) => fallback }));
jest.mock('react-i18next', () => {
  const t = (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key;

  return { useTranslation: () => ({ t }) };
});

/** A chart of projects by their tasks: on its axis, or as the series of its bars. */
const settingsFor = (place: string): ChartLayoutSettings => ({
  chartType: ChartType.Bar,
  xFieldId: place === 'axis' ? 'tasks' : 'name',
  aggregationType: ChartAggregationType.Count,
  showEmptyValues: true,
  cumulative: false,
  dateCondition: DateGroupCondition.Month,
  extended: { ...DEFAULT_CHART_EXTENDED_SETTINGS, ...(place === 'axis' ? {} : { groupByFieldId: 'tasks' }) },
});

function openChart(place: string) {
  let titles: string[] = [];
  const tab = openTab({
    projects: {
      fields: [NAME, relation('tasks')],
      rows: {
        home: { name: text('Home'), tasks: link('clean') },
        shed: { name: text('Shed'), tasks: link('paint') },
      },
    },
    tasks: { fields: [NAME], rows: { clean: { name: text('Clean') }, paint: { name: text('Paint') } } },
  });

  function Chart() {
    const { seriesData } = useChartData({ settings: settingsFor(place) });
    const shown = place === 'axis' ? toCategoryItems(seriesData) : seriesData.series;

    titles = shown.map(({ label }) => label).sort();
    return null;
  }

  return { tab, open: () => tab.open('projects', { children: <Chart /> }), titles: () => titles };
}

describe.each(['axis', 'series'])('the titles of related pages in a chart: %s', (place) => {
  beforeEach(() => {
    invalidateDatabaseDependenciesAfterRestore();
    jest.useFakeTimers();
    jest.setSystemTime(new Date(2026, 11, 27, 12, 0));
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    cleanup();
    await jest.advanceTimersByTimeAsync(30_000);
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('follow a page that is renamed', async () => {
    const { tab, open, titles } = openChart(place);

    open();
    await pass(1_000, 100);
    expect(titles()).toEqual(['Clean', 'Paint']);
    tab.edit('paint', 'name', text('Paint the door'));
    await pass(1_000, 100);
    expect(titles()).toEqual(['Clean', 'Paint the door']);
  });

  it('are there again after a restore', async () => {
    const { open, titles } = openChart(place);

    open();
    await pass(1_000, 100);
    act(() => invalidateDatabaseDependenciesAfterRestore());
    await pass(1_000, 100);
    expect(titles()).toEqual(['Clean', 'Paint']);
  });

  it('come as soon as their database can be opened', async () => {
    const { tab, open, titles } = openChart(place);

    tab.away.tasks = NO_ACCESS;
    open();
    await pass(5_000);
    expect(titles()).toEqual(['Untitled', 'Untitled']);
    delete tab.away.tasks;
    await pass(2_000);
    expect(titles()).toEqual(['Clean', 'Paint']);
  });
});
