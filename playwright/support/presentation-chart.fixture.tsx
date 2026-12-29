import { createRoot } from 'react-dom/client';

import { CompositeChart } from '@/components/presentation/CompositeChart';
import ServerSlideCanvas, { ServerSlideSceneProvider } from '@/components/presentation/ServerSlideCanvas';

import type { PresentationScope } from '@/components/presentation/server-contract';
import type { DeckScene, SceneElement } from '@/components/presentation/server-scene';
import type { ChartFormat, SavedDeck } from '@/components/presentation/types';

import '@/components/presentation/presentation.css';

type Chart = Extract<SceneElement, { kind: 'chart' }>;

/** One font for all charts, instead of the usual fonts of slides. */
const font = new URLSearchParams(window.location.search).get('font');

const regions = [
  'Northern region',
  'Southern region',
  'Eastern region',
  'Western region',
  'Security review took longer than the procurement window allowed',
  'Other',
];
const names = ['Revenue', 'Cost', 'Marketing', 'Legal'];
const kinds: [ChartFormat['kind'], number, ('years' | 'shares' | 'limit' | 'axis')?][] = [
  ['column', 1],
  ['column', 2],
  ['column', 4],
  // Series names that differ only at their end.
  ['column', 4, 'years'],
  ['bar', 1],
  ['bar', 3],
  ['bar', 4],
  ['stacked_bar', 3],
  // Percentages have wide signs.
  ['stacked_bar', 3, 'shares'],
  ['line', 1],
  ['line', 3],
  // The number of a limit stands only in the legend.
  ['line', 2, 'limit'],
  // Far above zero, with the axis that the server states.
  ['line', 1, 'axis'],
  ['line', 3, 'axis'],
  ['column_line', 2],
  ['doughnut', 1],
];
const frames = [
  { width: 480, height: 300 },
  { width: 405, height: 214 },
  // The smallest frames for these sizes of the labels.
  { width: 576, height: 240, labelSize: 16 },
  { width: 864, height: 360, labelSize: 24 },
];

/** Half-width charts with six categories, as a slide with text beside the chart has them. */
function charts() {
  return frames.flatMap(({ labelSize, ...frame }) =>
    kinds.map(([kind, count, variant]) => {
      const axis = variant === 'axis';
      const shares = variant === 'shares' || axis;
      const series = names.slice(0, count).map((name, row) => ({
        name: variant === 'years' ? `Average revenue per account ${2022 + row}` : name,
        items: regions.map((label, index) => ({
          label,
          value: shares ? (axis ? 75.5 : 45.5) - 10 * row - index : (index + 1) * 180000 * (row + 1),
          sourceId: `${name}-${index}`,
        })),
      }));

      if (variant === 'limit') {
        const limit = { label: 'Minimum', value: 1000000, sourceId: 'limit' };

        series.push({ name: 'Minimum revenue agreed with the bank in the contract', items: regions.map(() => limit) });
      }

      const [{ name, items }, ...more] = series;
      const format: ChartFormat = { kind, name, series: more };
      const chart: Chart = {
        id: [kind, count, variant, frame.width].filter(Boolean).join('-'),
        kind: 'chart',
        bounds: { x: 0, y: 0, ...frame },
        unit: shares ? '%' : '$',
        items,
        format,
        font: font ?? 'Arial',
        color: '243B53',
        accent: '454D85',
        value_axis: axis ? { from: 40, to: 80, step: 10 } : undefined,
        label_size: labelSize,
      };

      return { chart, format };
    })
  );
}

/** Charts without a format, as decks from a template have them, in frames that the server gives them. */
const plain = [
  { font: 'Georgia', unit: '$', first: 12500000, height: 270 },
  // A name that needs one line more than the server reserved.
  { font: 'Courier New', unit: '$', first: 1250000, height: 345, labels: regions.slice(4) },
  { font: 'Verdana', unit: '$', first: 1250000, height: 300, horizontal: true },
  // A number and a unit that need three lines in a low row.
  { font: 'Georgia', unit: 'active accounts', first: 12500, height: 240, horizontal: true },
];
const elements = plain.map(
  ({ first, height, labels = [...regions.slice(0, 4), 'Other'], ...chart }, index): SceneElement => ({
    ...chart,
    ...(font && { font }),
    id: 'plain-' + index,
    kind: 'chart',
    bounds: { x: (index % 2) * 640, y: Math.floor(index / 2) * 360, width: 480, height },
    items: labels.map((label, row) => ({ label, value: first + (row * first) / 10, sourceId: 'region-' + row })),
    color: '243B53',
    accent: '454D85',
  })
);
const scene = {
  schemaVersion: 1,
  width: 1280,
  height: 720,
  theme: { font: 'Arial' },
  slides: [{ id: 'slide', background: 'FFFFFF', elements }],
} as unknown as DeckScene;
const deck = { id: 'deck', version: 1, scene: { workspaceId: 'workspace', id: 'deck', version: 1, value: scene } };

createRoot(document.getElementById('root')!).render(
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, background: '#FFFFFF' }}>
    {charts().map(({ chart, format }) => (
      <div key={chart.id} data-chart={chart.id} style={{ width: chart.bounds.width, height: chart.bounds.height }}>
        <CompositeChart chart={chart} format={format} />
      </div>
    ))}
    <div data-chart='plain' style={{ width: 1280 }}>
      <ServerSlideSceneProvider
        scope={{ workspaceId: 'workspace' } as PresentationScope}
        deck={deck as unknown as SavedDeck}
      >
        <ServerSlideCanvas />
      </ServerSlideSceneProvider>
    </div>
  </div>
);
