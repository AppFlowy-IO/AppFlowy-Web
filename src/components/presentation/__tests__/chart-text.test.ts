import { axisNumbers, chartCategories, chartHeading, chartNumbers, isThreshold, textLines, textWidth } from '../chart-text';

import type { ChartFormat, ChartItem } from '../types';

const item = (label: string, value = 1, sourceId = label): ChartItem => ({ label, value, sourceId });
const format = (kind: ChartFormat['kind'], name: string, series: ChartFormat['series'] = []): ChartFormat => ({ kind, name, series });
const lost = { name: 'Lost', items: [item('Q1')] };

describe('numbers of a chart', () => {
  test.each([
    ['', [1250000, 980000], ['1,250,000', '980,000']],
    ['accounts', [1250], ['1,250']],
    ['%', [12, 14.5], ['12.0%', '14.5%']],
    ['x', [1.5], ['1.5×']],
    ['$', [1250000, -90000], ['$1,250,000', '-$90,000']],
    ['€M', [1.25, 0.5], ['€1.25M', '€0.50M']],
    ['$k', [3], ['$3k']],
    // One currency sign only: "R$" and "US$" are words.
    ['US$', [3], ['3']],
    // The noise of a calculation is not a digit of the source.
    ['', [0.1 + 0.2, 1.1 * 3], ['0.3', '3.3']],
    // More than six places: every digit stays.
    ['', [0.12345678, 1200], ['0.12345678', '1,200']],
    ['', [0, 0], ['0', '0']],
  ])('unit %p prints %p as %p', (unit, values, expected) => {
    expect(values.map(chartNumbers(unit, values.map((value) => item('Q1', value))))).toEqual(expected);
  });

  test.each([
    // 13 of 32 are exactly 40.625%. 42 of 130 never end, so they are rounded to 32.31%.
    [[40.625, 32.31], ['40.63%', '32.31%']],
    [[62.5, 70], ['62.5%', '70.0%']],
    [[100 / 3, 200 / 3], ['33.33%', '66.67%']],
  ])('the shares %p are %p', (values, expected) => {
    const shares = values.map((value) => ({ ...item('Q1', value), calculation: [{ operation: 'share_with' as const, sourceId: 'rest' }] }));

    // One share among the numbers is enough.
    expect(values.map(chartNumbers('%', shares))).toEqual(expected);
    expect(values.map(chartNumbers('%', [item('Q1', values[0]), shares[1]]))).toEqual(expected);
  });

  test('those of an axis have no noise of a calculation', () => {
    expect(axisNumbers({ from: 0.55, to: 0.75, step: 0.05 })).toEqual([0.55, 0.6, 0.65, 0.7, 0.75]);
    expect(axisNumbers({ from: 1100000, to: 1300000, step: 100000 })).toEqual([1100000, 1200000, 1300000]);
  });
});

describe('heading of a chart', () => {
  test.each([
    ['one series is named by its title', format('column', 'Won'), '', 'Won'],
    ['a word unit follows the name', format('column', 'Won'), 'deals', 'Won (deals)'],
    ['a unit that the name says is not repeated', format('bar', 'Accounts reporting each issue'), 'accounts', 'Accounts reporting each issue'],
    ['a part of a word does not name the unit', format('bar', 'Accountability'), 'account', 'Accountability (account)'],
    ['a symbol stands in the numbers', format('column', 'Revenue'), '$M', 'Revenue'],
    ['several series leave only the unit', format('column', 'Won', [lost]), 'deals', 'deals'],
    ['several series with a symbol leave nothing', format('column', 'Won', [lost]), '%', ''],
  ])('%s', (_, chart, unit, expected) => {
    expect(chartHeading(chart, unit)).toBe(expected);
  });
});

describe('categories of a chart', () => {
  const cells = [item('Delivery · Support tickets'), item('Billing · Support tickets')];

  test.each([
    ['the legend names the column of several series', format('column', 'Won', [lost]), '', cells, ['Delivery', 'Billing']],
    ['the title names the shared column', format('bar', 'Open support tickets by topic'), '', cells, ['Delivery', 'Billing']],
    ['the unit names the shared column', format('bar', 'Main topics'), 'Support tickets', cells, ['Delivery', 'Billing']],
    ['a column that nothing names stays', format('bar', 'Main topics'), 'accounts', cells, cells.map((cell) => cell.label)],
    ['different columns stay', format('bar', 'W1 and W2'), '', [item('Week · W1'), item('Week · W2')], ['Week · W1', 'Week · W2']],
    ['a plain name stays', format('bar', 'Won', [lost]), '', [item('East'), item('West')], ['East', 'West']],
  ])('%s', (_, chart, unit, items, expected) => {
    expect(chartCategories(chart, unit, items)).toEqual(expected);
  });
});

describe('threshold', () => {
  const line = (items: ChartItem[]) => [{ name: 'Minimum', items }];
  const repeated = [item('Minimum', 100, 'limit'), item('Minimum', 100, 'limit')];
  const calculated = repeated.map((point) => ({ ...point, calculation: [{ operation: 'add' as const, sourceId: 'extra' }] }));

  test.each([
    ['one source number at every category', format('column_line', 'Stock', line(repeated)), true],
    ['the same in a line chart', format('line', 'Stock', line(repeated)), true],
    ['equal measurements with their own sources', format('column_line', 'Stock', line([item('Q1', 100), item('Q2', 100)])), false],
    ['a calculated number', format('column_line', 'Stock', line(calculated)), false],
    ['a chart that draws no line', format('column', 'Stock', line(repeated)), false],
    ['one series', format('line', 'Stock'), false],
  ])('%s', (_, chart, expected) => {
    expect(isThreshold(chart)).toBe(expected);
  });
});

describe('width of a text', () => {
  // Measured in Chromium, in em, in the widest of Arial, Georgia, Verdana and Courier New.
  test.each([
    ['$1,250,000,000', 8.4],
    ['-$90,000', 4.8],
    ['45.5%', 3.35],
    ['100%', 2.98],
    ['$12.5M', 3.75],
    ['Average revenue per account 2025', 19.2],
    // On a Mac a Chinese character is a little wider than it is high.
    ['每个账户的平均收入（二〇二二年）', 16.31],
  ])('the estimate without a canvas has room for %s', (text, measured) => {
    expect(textWidth(text, 'Arial')).toBeGreaterThanOrEqual(measured);
  });

  test('a browser measures it in the font and the weight of the chart', () => {
    const measured: string[] = [];
    let font = 'the font before';
    const context = {
      save: jest.fn(),
      restore: () => { font = 'the font before'; },
      set font(value: string) { font = value; },
      // Every character is half as wide as it is high.
      measureText: (text: string) => ({ width: measured.push(font) && text.length * 8 }),
    };
    const getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);

    Object.defineProperty(window, 'CanvasRenderingContext2D', { configurable: true, value: class {} });
    try {
      jest.isolateModules(() => {
        const browser = jest.requireActual<typeof import('../chart-text')>('../chart-text');

        expect(browser.textWidth('$1,250', 'Source Serif 4')).toBeCloseTo(3 * 1.02);
        expect(browser.textWidth('收入', 'Arial', 600)).toBeCloseTo(1.02);
      });
      expect(measured).toEqual(['400 16px "Source Serif 4", serif', '600 16px "Arial", sans-serif']);
      // Safari keeps a font that stays set, also when the language of the page changes.
      expect(font).toBe('the font before');

      const [canvas] = getContext.mock.contexts as HTMLCanvasElement[];

      expect(getContext).toHaveBeenCalledTimes(1);
      // Only inside of the page does it have the language of the page.
      expect(document.body.contains(canvas)).toBe(true);
      expect(canvas.style.display).toBe('none');
      canvas.remove();
    } finally {
      getContext.mockRestore();
      Reflect.deleteProperty(window, 'CanvasRenderingContext2D');
    }
  });
});

// The estimate gives a letter 0.6 em, a digit 0.65 em and a Chinese character 1.03 em.
test.each([
  ['', 10, 0],
  ['Revenue 2025', 10, 1],
  ['Revenue per account', 10, 2],
  // Its words would fill less than two lines, but no two of them fit on one.
  ['Infrastructure programme revenue', 10, 3],
  ['Kundenzufriedenheitsindex', 10, 2],
  ['每个账户的平均收入', 5, 3],
  // No line begins with a comma, so "区" goes down with it.
  ['华北地区，华东区', 4.2, 3],
])('%p takes lines of %p em: %p', (text, width, lines) => {
  expect(textLines(text, width, 'Arial')).toBe(lines);
});
