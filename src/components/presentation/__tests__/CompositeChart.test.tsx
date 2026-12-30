import { render } from '@testing-library/react';

import { CompositeChart } from '../CompositeChart';

import type { ChartAxis, SceneElement } from '../server-scene';
import type { ChartFormat, ChartItem } from '../types';

type Chart = Extract<SceneElement, { kind: 'chart' }>;

const point = (label: string, value: number, sourceId = label + value): ChartItem => ({ label, value, sourceId });

function draw(kind: ChartFormat['kind'], options: {
  unit?: string; names?: string[]; categories?: string[]; rows: number[][]; limit?: [string, number]; width?: number; height?: number;
  axis?: ChartAxis; labelSize?: number;
}) {
  const { unit = '', names = ['Won', 'Lost', 'Open', 'Paused'], rows, limit, width = 480, height = 300, axis, labelSize } = options;
  const categories = options.categories ?? rows[0].map((_, index) => 'Q' + (index + 1));
  const [items, ...more] = rows.map((row) => row.map((value, index) => point(categories[index], value)));
  const series = more.map((values, index) => ({ name: names[index + 1], items: values }));

  if (limit) series.push({ name: limit[0], items: categories.map(() => point(limit[0], limit[1], 'limit')) });
  const format: ChartFormat = { kind, name: names[0], series };
  const chart: Chart = {
    id: 'chart', kind: 'chart', format, unit, items, bounds: { x: 0, y: 0, width, height }, font: 'Arial', color: '243B53',
    accent: '454D85', palette: ['454D85', 'B4532A', '2F7D77', '7A5BB5', 'A8466D', '5B7BA6'], value_axis: axis, label_size: labelSize,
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

test('a title that wraps early has room for all of its lines', () => {
  const title = 'Enterprise infrastructure modernisation requirements programme';
  const { svg } = draw('column', { names: [title], rows: [[120, 98]], width: 380 });

  // The letters fill 1.9 lines, but "programme" stands on a third one. A line is 21.5 px high.
  expect(Number(svg.querySelector('foreignObject')!.getAttribute('height'))).toBeGreaterThanOrEqual(3 * 21.5);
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

describe('shares of a pie or doughnut', () => {
  const shapes = (svg: Element) => [...svg.querySelectorAll('path')].map((path) => ({
    fill: path.getAttribute('fill'),
    // Numbers of "M x y A r r 0 large 1 x y L x y A r r 0 large 0 x y Z", rounded to a tenth of a pixel.
    path: path.getAttribute('d')!.match(/-?[\d.]+(?:e-?\d+)?/g)!.map((value) => Math.round(Number(value) * 10) / 10),
  }));

  // At 480 x 300 the center is (108, 168) and the outer radius 94.9.
  test('every share is one filled shape from the top clockwise', () => {
    const { svg } = draw('pie', { rows: [[25, 75]] });
    const [first, second] = shapes(svg);

    expect(first.fill).toBe('#454D85');
    expect(first.path).toEqual([108, 73.1, 94.9, 94.9, 0, 0, 1, 202.9, 168, 108, 168, 0, 0, 0, 0, 0, 108, 168]);
    expect(second.fill).toBe('#B4532A');
    expect(second.path.slice(0, 9)).toEqual([202.9, 168, 94.9, 94.9, 0, 1, 1, 108, 73.1]);
    expect(svg.querySelectorAll('[stroke-dasharray]')).toHaveLength(0);
  });

  test('a doughnut keeps its hole', () => {
    const { svg } = draw('doughnut', { rows: [[25, 75]] });

    expect(shapes(svg)[0].path).toEqual([108, 73.1, 94.9, 94.9, 0, 0, 1, 202.9, 168, 163, 168, 55, 55, 0, 0, 0, 108, 113]);
  });

  test('one share of everything is still drawn', () => {
    const [none, all] = shapes(draw('pie', { rows: [[0, 40]] }).svg);

    // An arc that ends where it starts would be left out.
    expect(none.path.slice(0, 2)).toEqual(none.path.slice(7, 9));
    expect(all.path.slice(0, 9)).toEqual([108, 73.1, 94.9, 94.9, 0, 1, 1, 107.9, 73.1]);
  });
});

test('a threshold is a dashed line without points, and its number is printed once', () => {
  const { svg, texts } = draw('column_line', { rows: [[120, 98, 143]], limit: ['Minimum', 100] });
  const line = svg.querySelector('polyline')!;

  expect(line.getAttribute('stroke')).toBe('#243B53');
  expect(line.getAttribute('stroke-dasharray')).toBeTruthy();
  expect(svg.querySelectorAll('circle')).toHaveLength(0);
  expect(texts.filter((text) => text?.includes('100'))).toEqual([': 100']);
  expect(svg.textContent).toContain('Minimum: 100');
});

test('the name of a threshold is cut before its number', () => {
  const name = 'Minimum stock agreed with the logistics partner in the contract';
  const { svg } = draw('line', { rows: [[120, 98, 143]], limit: [name, 100], width: 427 });
  const label = svg.querySelector<HTMLElement>('[title="' + name + '"]')!;
  const number = label.nextElementSibling as HTMLElement;

  expect(label.textContent).toBe(name);
  expect(number.textContent).toBe(': 100');
  // The name shrinks in this row and the number does not.
  expect(label.parentElement!.style.display).toBe('flex');
  expect(number.style.flexShrink).toBe('0');
});

test('a name that says the number of its threshold is not given it twice', () => {
  const { svg } = draw('line', { rows: [[120, 98, 143]], limit: ['At least 100 units', 100] });

  expect(svg.querySelector('[title="At least 100 units"]')!.closest('foreignObject')!.textContent).toBe('At least 100 units');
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

test('numbers stand at their bars while they are readable there, and else beside the category', () => {
  const thick = draw('bar', { rows: [[10, 20], [5, 15]] });
  const thin = draw('bar', { rows: [10, 11, 12, 13].map((step) => [1, 2, 3, 4, 5, 6].map((n) => n * step)), width: 427, height: 243 });
  const category = thin.svg.querySelector<HTMLElement>('[title="Q6"]')!;

  expect([...thick.svg.querySelectorAll('text')].map((node) => node.textContent)).toEqual(['10', '5', '20', '15']);
  expect(thin.svg.querySelectorAll('text')).toHaveLength(0);
  expect(category.parentElement!.textContent).toBe('Q660667278');
  expect(parseFloat((category.nextElementSibling as HTMLElement).style.fontSize)).toBeGreaterThanOrEqual(12);
});

test.each([
  { kind: 'column', rows: [[420000, 455000, 470000, 512000, 530000, 545000]], width: 380, height: 290 },
  { kind: 'bar', rows: [1, 2, 3, 4].map((n) => [n * 121500000, n * 98000000, n * 84100000]), width: 405, height: 214 },
] as const)('a $kind chart does not list numbers that would be smaller in the list', ({ kind, rows, width, height }) => {
  const { svg } = draw(kind, { unit: '$', rows: rows.map((row) => [...row]), width, height });
  const sizes = [...svg.querySelectorAll('text')].map((number) => Number(number.getAttribute('font-size')));

  expect(sizes).toHaveLength(rows.flat().length);
  expect(Math.min(...sizes)).toBeGreaterThan(11.5);
});

test('a line chart lists wide numbers, which its line could cross', () => {
  const { svg, texts } = draw('line', { unit: '$', rows: [[420000, 955000, 470000, 912000, 130000, 545000]], width: 380, height: 290 });

  expect(svg.querySelectorAll('text')).toHaveLength(0);
  expect(texts).toContain('$955,000');
});

describe('a line chart with a value axis', () => {
  const place = (node: Element, attribute: string) => Number(node.getAttribute(attribute));

  test('starts where the scene says and has a number at every step', () => {
    const { svg } = draw('line', { unit: '%', rows: [[62, 66, 71, 74]], axis: { from: 55, to: 75, step: 5 } });
    const numbers = [...svg.querySelectorAll('text[text-anchor="end"]')];
    const [start, end] = [numbers[0], numbers[4]].map((number) => place(number, 'y'));
    const points = [...svg.querySelectorAll('circle')].map((point) => place(point, 'cy'));
    const lines = [...svg.querySelectorAll('line')];
    const names = svg.querySelector('[title="Q1"]')!.closest('foreignObject')!;

    expect(numbers.map((number) => number.textContent)).toEqual(['55%', '60%', '65%', '70%', '75%']);
    // The axis takes all of the plot, from the names up to the room for a number below the title.
    expect(start).toBeCloseTo(place(names, 'y') - 6);
    expect(end).toBeCloseTo(36 + 26);
    [62, 66, 71, 74].forEach((value, index) => expect(points[index]).toBeCloseTo(start + ((value - 55) / 20) * (end - start)));
    // The points have their numbers, so there is no grid.
    expect(svg.textContent).toContain('62%');
    expect(lines.map((line) => place(line, 'y1'))).toEqual([start]);
    // The names stand below the plot and not below the numbers of the axis.
    expect(place(names, 'x')).toBe(place(lines[0], 'x1'));
    expect(place(lines[0], 'x1')).toBeGreaterThan(place(numbers[0], 'x'));
    // Each point is above the middle of its name.
    [...svg.querySelectorAll('circle')].forEach((point, index) =>
      expect(place(point, 'cx')).toBeCloseTo(place(names, 'x') + (place(names, 'width') * (index + 0.5)) / 4));
  });

  test('has the number of a point between two higher ones below its steep line', () => {
    const rows = [[74, 62, 75, 63, 70]];
    // Whether each number is below its point.
    const below = (axis?: ChartAxis) => {
      const { svg } = draw('line', { unit: '%', rows, axis });
      const points = [...svg.querySelectorAll('circle')].map((point) => place(point, 'cy'));

      return [...svg.querySelectorAll('text[text-anchor="middle"]')].map((number, index) => place(number, 'y') > points[index]);
    };

    expect(below({ from: 55, to: 80, step: 5 })).toEqual([false, true, false, true, false]);
    expect(below()).toEqual([false, false, false, false, false]);
  });

  test.each([
    { rows: [[62, 66, 71, 74], [58, 63, 64, 69]], axis: { from: 50, to: 75, step: 5 }, numbers: ['50', '55', '60', '65', '70', '75'] },
    // These are too wide for their points.
    { rows: [[2620000, 2650000, 2710000, 2640000, 2690000, 2740000]], axis: { from: 2500000, to: 2800000, step: 100000 },
      numbers: ['2,500,000', '2,600,000', '2,700,000', '2,800,000'] },
  ])('has a grid instead of a list when its points have no numbers: $numbers', ({ rows, axis, numbers }) => {
    const { svg } = draw('line', { rows, axis, width: 380 });

    expect([...svg.querySelectorAll('text')].map((text) => text.textContent)).toEqual(numbers);
    expect(svg.querySelectorAll('line')).toHaveLength(numbers.length);
    expect(svg.querySelector('[title="Q1"]')!.closest('foreignObject')!.textContent).toMatch(/^(Q\d)+$/);
  });
});

test.each([
  { kind: 'line', rows: [[62, 66, 71, 74]], axis: { from: 55, to: 75, step: 5 } },
  { kind: 'column_line', rows: [[62, 66, 71, 74], [60, 65, 70, 75]], axis: undefined },
] as const)('larger labels enlarge all of a $kind chart but its thin lines', ({ kind, rows, axis }) => {
  const options = { rows: rows.map((row) => [...row]), axis };
  const usual = draw(kind, { ...options, width: 480, height: 300, labelSize: 16 }).svg;
  const large = draw(kind, { ...options, width: 720, height: 450, labelSize: 24 }).svg;
  const thin = [...large.querySelectorAll('line[stroke-width="' + 16 / 24 + '"]')];

  expect(large.getAttribute('viewBox')).toBe('0 0 480 300');
  expect(thin).toHaveLength(1);
  thin.forEach((line) => line.setAttribute('stroke-width', '1'));
  expect(large.innerHTML).toBe(usual.innerHTML);
});

test.each([
  { names: ['Paid', 'Trial', 'Free'], width: 427, height: 243 },
  { names: ['Paid', 'Trial', 'Free'], width: 405, height: 214 },
  { names: ['New customers', 'Renewals', 'Upgrades', 'Partners'], width: 405, height: 214 },
  { names: ['Paid', 'Trial', 'Free'], width: 480, height: 240, labelSize: 16 },
  { names: ['New customers', 'Renewals', 'Upgrades', 'Partners'], width: 960, height: 480, labelSize: 24 },
])('the numbers beside a stacked bar leave a line for its name: $names, $width px', ({ names, width, height, labelSize }) => {
  const rows = names.map(() => [1, 2, 3, 4, 5, 6].map(() => 24.5));
  const { svg } = draw('stacked_bar', { unit: '%', names, rows, width, height, labelSize });
  const name = svg.querySelector<HTMLElement>('[title="Q1"]')!;
  const row = name.closest('foreignObject')!;
  const line = parseFloat(name.parentElement!.style.lineHeight);
  const size = parseFloat((name.nextElementSibling as HTMLElement).style.fontSize);
  // jsdom has no layout. "24.5%" takes 3.35 em in Verdana, and its color key and the gap 1.25 em.
  const numbersInLine = Math.floor((Number(row.getAttribute('width')) - 16 + 0.5 * size) / (4.6 * size));

  expect((1 + Math.ceil(names.length / numbersInLine)) * line).toBeLessThanOrEqual(Number(row.getAttribute('height')) + 0.01);
});

describe('the space for names in a chart with a label size', () => {
  const height = (labelSize?: number, categories?: string[], rows = [[120, 98]]) => {
    const { svg } = draw(rows.length > 1 ? 'line' : 'column', { rows, categories, labelSize });

    return Number(svg.querySelector('[title^="Q"], [title^="Security"]')!.closest('foreignObject')!.getAttribute('height'));
  };

  test('is as high as their lines, and never higher than without the size', () => {
    const long = ['Security review took longer than the procurement window allowed for this kind of contract in every region', 'Price'];

    expect(height(16)).toBeCloseTo(16 * 1.15);
    expect(height(16, ['Security review of the new contract', 'Price'])).toBeCloseTo(2 * 16 * 1.15);
    // The numbers of two lines are listed below the name.
    expect(height(16, undefined, [[120, 98], [40, 35]])).toBeCloseTo(3 * 16 * 1.15);
    // 30% of the plot.
    expect(height()).toBeCloseTo(73.2);
    expect(height(16, long)).toBeCloseTo(73.2);
  });

  test('ends near the widest name beside bars, which fill the rest', () => {
    const ends = (labelSize?: number, categories?: string[]) => {
      const bar = draw('bar', { rows: [[120, 98]], categories, labelSize }).svg.querySelector('rect')!;
      const [start, length] = ['x', 'width'].map((attribute) => Number(bar.getAttribute(attribute)));

      return [start, start + length].map(Math.round);
    };

    expect(ends(16)).toEqual([38, 434]);
    expect(ends()).toEqual([202, 434]);
    expect(ends(16, ['Security review took longer than the procurement window allowed', 'Price'])).toEqual([202, 434]);
  });
});

const years = [2022, 2023, 2024, 2025].map((year) => 'Average revenue per account ' + year);

test.each([
  { names: ['Won', 'Lost', 'Open', 'Paused'], width: 427, rows: 1 },
  { names: ['Professional', 'Infrastructure', 'Support', 'Other'], width: 427, rows: 2 },
  { names: years, width: 752, rows: 2 },
  { names: years, width: 427, rows: 4 },
])('the legend has $rows rows for $names at $width px', ({ names, width, rows }) => {
  const { svg } = draw('column', { names, rows: names.map(() => [1, 2]), width });
  const entries = names.map((name) => svg.querySelector('[title="' + name + '"]')!.closest('foreignObject')!);
  const tops = entries.map((entry) => entry.parentElement!.getAttribute('transform')!.split(' ')[1]);

  expect(new Set(tops).size).toBe(rows);
  // In Courier New, the widest of the usual fonts for names, every character takes 0.6 em.
  entries.forEach((entry, index) => {
    expect(Number(entry.getAttribute('width'))).toBeGreaterThanOrEqual(names[index].length * 0.6 * 16);
  });
});
