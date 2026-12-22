import { createRoot } from 'react-dom/client';

import { CompositeChart } from '@/components/presentation/CompositeChart';

import type { SceneElement } from '@/components/presentation/server-scene';
import type { ChartFormat } from '@/components/presentation/types';

const regions = [
  'Northern region',
  'Southern region',
  'Eastern region',
  'Western region',
  'Security review took longer than the procurement window allowed',
  'Other',
];
const names = ['Revenue', 'Cost', 'Marketing', 'Legal'];
const kinds: [ChartFormat['kind'], number][] = [
  ['column', 1],
  ['column', 2],
  ['column', 4],
  ['bar', 1],
  ['bar', 3],
  ['stacked_bar', 3],
  ['line', 1],
  ['line', 3],
  ['column_line', 2],
  ['doughnut', 1],
];
const frames = [
  { width: 480, height: 300 },
  { width: 405, height: 214 },
];

/** Half-width charts with six categories, as a slide with text beside the chart has them. */
function charts() {
  return frames.flatMap((frame) =>
    kinds.map(([kind, count]) => {
      const series = names.slice(0, count).map((name, row) => ({
        name,
        items: regions.map((label, index) => ({
          label,
          value: (index + 1) * 180000 * (row + 1),
          sourceId: `${name}-${index}`,
        })),
      }));
      const [{ name, items }, ...more] = series;
      const format: ChartFormat = { kind, name, series: more };
      const chart: Extract<SceneElement, { kind: 'chart' }> = {
        id: `${kind}-${count}-${frame.width}`,
        kind: 'chart',
        bounds: { x: 0, y: 0, ...frame },
        unit: '$',
        items,
        format,
        font: 'Arial',
        color: '243B53',
        accent: '454D85',
      };

      return { chart, format };
    })
  );
}

createRoot(document.getElementById('root')!).render(
  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 24, background: '#FFFFFF' }}>
    {charts().map(({ chart, format }) => (
      <div key={chart.id} data-chart={chart.id} style={{ width: chart.bounds.width, height: chart.bounds.height }}>
        <CompositeChart chart={chart} format={format} />
      </div>
    ))}
  </div>
);
