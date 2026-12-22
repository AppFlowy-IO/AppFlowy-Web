import { render } from '@testing-library/react';

import { CompositeChart } from '../CompositeChart';

import type { SceneElement } from '../server-scene';
import type { ChartFormat, ChartItem } from '../types';

type Chart = Extract<SceneElement, { kind: 'chart' }>;

const point = (label: string, value: number, sourceId = label + value): ChartItem => ({ label, value, sourceId });

function draw(kind: ChartFormat['kind'], options: {
  unit?: string; names?: string[]; categories?: string[]; rows: number[][]; limit?: [string, number]; width?: number; height?: number;
}) {
  const { unit = '', names = ['Won', 'Lost', 'Open', 'Paused'], rows, limit, width = 480, height = 300 } = options;
  const categories = options.categories ?? rows[0].map((_, index) => 'Q' + (index + 1));
  const [items, ...more] = rows.map((row) => row.map((value, index) => point(categories[index], value)));
  const series = more.map((values, index) => ({ name: names[index + 1], items: values }));

  if (limit) series.push({ name: limit[0], items: categories.map(() => point(limit[0], limit[1], 'limit')) });
  const format: ChartFormat = { kind, name: names[0], series };
  const chart: Chart = {
    id: 'chart', kind: 'chart', format, unit, items, bounds: { x: 0, y: 0, width, height }, font: 'Arial', color: '243B53',
    accent: '454D85', palette: ['454D85', 'B4532A', '2F7D77', '7A5BB5', 'A8466D', '5B7BA6'],
  };
  const { container } = render(<CompositeChart chart={chart} format={format} />);
  const svg = container.querySelector('svg')!;
  const texts = [...svg.querySelectorAll('text, div, span')].filter((node) => !node.children.length).map((node) => node.textContent);

  return { svg, texts, name: svg.getAttribute('aria-label') };
}

test('several series are named by the legend, not by a title of the first one', () => {
  const { texts, name } = draw('column', { unit: 'deals', rows: [[120, 98], [40, 35]] });

  expect(texts).not.toContain('Won (deals)');
  expect(texts).toEqual(expect.arrayContaining(['deals', 'Won', 'Lost']));
  expect(name).toBe('Won, Lost (deals). Q1 120, 40. Q2 98, 35');
});

test('one series keeps its title', () => {
  const { texts, name } = draw('column', { unit: 'deals', rows: [[120, 98]] });

  expect(texts).toContain('Won (deals)');
  expect(name).toBe('Won (deals). Q1 120. Q2 98');
});

test.each(['bar', 'column', 'line', 'stacked_bar', 'column_line'] as const)(
  'a %s chart prints every number as the exported chart does', (kind) => {
    const { svg, name } = draw(kind, { unit: '$', rows: [[1250000, 1410000], [980000, 0]] });

    for (const text of ['$1,250,000', '$1,410,000', '$980,000', '$0']) {
      expect(svg.textContent).toContain(text);
      expect(name).toContain(text);
    }

    expect(svg.textContent).not.toContain('1250000');
  }
);

test('a pie lists its shares with their unit', () => {
  const { svg } = draw('pie', { unit: '$M', rows: [[1.25, 0.5]] });

  expect(svg.textContent).toContain('$1.25M');
  expect(svg.textContent).toContain('$0.50M');
});

test('a threshold is a dashed line without points, and its number is printed once', () => {
  const { svg, texts } = draw('column_line', { rows: [[120, 98, 143]], limit: ['Minimum', 100] });
  const line = svg.querySelector('polyline')!;

  expect(line.getAttribute('stroke')).toBe('#243B53');
  expect(line.getAttribute('stroke-dasharray')).toBeTruthy();
  expect(svg.querySelectorAll('circle')).toHaveLength(0);
  expect(texts.filter((text) => text?.includes('100'))).toEqual(['Minimum: 100']);
});

test('a measured line keeps its colour and points', () => {
  const { svg } = draw('column_line', { rows: [[120, 98, 143], [100, 100, 100]] });
  const line = svg.querySelector('polyline')!;

  expect(line.getAttribute('stroke')).toBe('#B4532A');
  expect(line.getAttribute('stroke-dasharray')).toBeNull();
  expect(svg.querySelectorAll('circle')).toHaveLength(3);
});

describe('long category names', () => {
  const names = ['Security review took longer than the procurement window allowed', 'Price', 'Missing feature', 'No decision', 'Competitor', 'Other'];

  test.each(['bar', 'column', 'line', 'stacked_bar', 'column_line'] as const)('a %s chart shortens the name and never the number', (kind) => {
    const rows = [[15, 12, 7, 4, 3, 1], [5, 2, 6, 8, 9, 10]];
    const { svg } = draw(kind, { categories: names, rows: kind === 'line' ? rows.slice(0, 1) : rows });
    const label = svg.querySelector<HTMLElement>('[title="' + names[0] + '"]')!;

    expect(label.textContent).toBe(names[0]);
    expect(label.style.overflow).toBe('hidden');
    expect(svg.textContent).toContain('15');
  });
});

test('numbers stand at their columns while they fit there, and else under the category', () => {
  const six = [1, 2, 3, 4, 5, 6];
  const narrow = draw('column', { rows: [six.map((n) => n * 10), six.map((n) => n * 5)] });
  const wide = draw('column', { rows: [six.map((n) => n * 1000000), six.map((n) => n * 500000)] });

  expect([...narrow.svg.querySelectorAll('text')].map((node) => node.textContent)).toEqual(expect.arrayContaining(['60', '30']));
  expect([...wide.svg.querySelectorAll('text')].map((node) => node.textContent)).not.toContain('6,000,000');
  expect(wide.svg.querySelector('[title="Q6"]')?.closest('foreignObject')?.textContent).toContain('5,000,0006,000,000');
});
