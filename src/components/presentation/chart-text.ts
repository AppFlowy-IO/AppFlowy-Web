/**
 * The names and numbers of a chart, by the rules of the exported chart (Cloud
 * `render/pptx/chart.rs`), so that the preview and PowerPoint say the same.
 */
import { slideFontFamily } from './font-family';

import type { ChartAxis } from './server-scene';
import type { ChartFormat, ChartItem } from './types';

/** Percentages, multiples and currencies stand in every number. Any other unit is a word. */
const SYMBOL = /^(?:[$€£¥][KkMB]?|%|x|×)$/;

/** The unit as a word, or '' when it stands in every number. */
export function unitWord(unit: string) {
  return SYMBOL.test(unit.trim()) ? '' : unit.trim();
}

/** Whether the text says the phrase as whole words, ignoring case. */
function says(text: string, phrase: string) {
  const words = text.toLowerCase();
  const wanted = phrase.trim().toLowerCase();

  for (let at = wanted ? words.indexOf(wanted) : -1; at >= 0; at = words.indexOf(wanted, at + 1)) {
    const before = /[\p{L}\p{N}]$/u.test(words.slice(0, at));
    const after = /^[\p{L}\p{N}]/u.test(words.slice(at + wanted.length));

    if (!before && !after) return true;
  }

  return false;
}

/**
 * Prints the numbers of one chart with thousands separators and one precision: the fewest
 * decimal places at which every value is exact. A chart with a calculated share has at most
 * two, because a share that does not end is rounded to two.
 */
export function chartNumbers(unit: string, items: ChartItem[]) {
  const symbol = unitWord(unit) ? '' : unit.trim();
  const prefix = /^[$€£¥]/.test(symbol) ? symbol[0] : '';
  const suffix = symbol.slice(prefix.length).replace('x', '×');
  const exact = [0, 1, 2, 3, 4, 5, 6].find((digits) => items.every(({ value }) => {
    const scaled = value * 10 ** digits;

    // Calculated values carry the noise of floating point, such as 0.30000000000000004.
    return Math.abs(scaled - Math.round(scaled)) <= 2 * Number.EPSILON * Math.abs(scaled);
  }));
  const share = items.some(({ calculation }) => calculation?.some(({ operation }) => operation === 'share_with'));
  const places = share ? Math.min(exact ?? 2, 2) : exact;
  // Outside a share chart a value with more places keeps all of its digits.
  const number = new Intl.NumberFormat('en-US', { minimumFractionDigits: places ?? 0, maximumFractionDigits: places ?? 20 });

  return (value: number) => (value < 0 ? '-' : '') + prefix + number.format(Math.abs(value)) + suffix;
}

/** The numbers of a value axis from its start, without the noise of floating point: 0.55 + 0.05 is 0.6000000000000001. */
export function axisNumbers({ from, to, step }: ChartAxis) {
  return Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => Number((from + i * step).toPrecision(12)));
}

/**
 * One series is named by the title, with its unit unless the name already says it. The legend
 * names several series, which leaves only a unit that their numbers do not show.
 */
export function chartHeading({ name, series }: ChartFormat, unit: string) {
  const word = unitWord(unit);

  if (series.length) return word;
  return word && !says(name, word) ? `${name} (${word})` : name;
}

/**
 * A table cell is captured as "row · column". Its category is the row alone when the legend,
 * the title or the unit already names the column.
 */
export function chartCategories({ name, series }: ChartFormat, unit: string, items: ChartItem[]) {
  const cells = items.map(({ label }) => {
    const split = label.lastIndexOf(' · ');

    return split > 0 ? { row: label.slice(0, split), column: label.slice(split + 3) } : { row: label };
  });
  const column = cells[0]?.column;
  const shared = !!column && cells.every((cell) => cell.column === column) && (says(name, column) || says(unit, column));

  return series.length || shared ? cells.map((cell) => cell.row) : items.map((item) => item.label);
}

/**
 * A last line that repeats one source number at every category is a limit, not a measurement.
 * Measurements that happen to be equal have a source each.
 */
export function isThreshold({ kind, series }: ChartFormat) {
  const items = series[series.length - 1]?.items ?? [];
  const [first] = items;

  return (kind === 'column_line' || kind === 'line') && !!first && items.every((item) =>
    !item.calculation?.length && item.sourceId === first.sourceId && item.value === first.value && item.label === first.label);
}

/** The legend prints the number of a threshold, because its line has no labels. */
export function thresholdName(name: string, number: string) {
  return says(name, number) ? name : `${name}: ${number}`;
}

/** Widths in em that differ from most characters. East Asian characters are square, or 2% wider on a Mac. */
const WIDTHS: [RegExp, number][] = [[/[\u2E80-\uFFEF]/, 1.03], [/[%M]/, 1.08], [/\d/, 0.65], [/[.,]/, 0.45]];

/** Undefined before the first text, and null where there is no canvas (jsdom). */
let canvas: CanvasRenderingContext2D | null | undefined;

/** Inside of the page, because its language chooses the font where the one of the slide is missing. */
function hiddenCanvas() {
  if (typeof CanvasRenderingContext2D === 'undefined') return null;
  const element = document.createElement('canvas');

  element.style.display = 'none';
  document.body.append(element);
  return element.getContext('2d');
}

/** Width in em, with 2% to spare, because the layout can need a little more than the canvas says. */
export function textWidth(text: string, font: string, weight = 400) {
  if (canvas === undefined) canvas = hiddenCanvas();
  if (!canvas) {
    // Estimated for the wider of the fonts that slides use, such as Verdana and Courier.
    const width = Array.from(text).reduce((sum, char) => sum + (WIDTHS.find(([chars]) => chars.test(char))?.[1] ?? 0.6), 0);

    return weight > 400 ? width * 1.15 : width;
  }

  // Safari keeps a font that stays set, also when the language of the page changes.
  canvas.save();
  // The usual size in a chart. Some fonts set small text wider.
  canvas.font = `${weight} 16px ${slideFontFamily(font)}`;
  const { width } = canvas.measureText(text);

  canvas.restore();
  return (width / 16) * 1.02;
}

/**
 * Lines that a text takes when each has room for `width` em. As in a browser, it wraps between
 * words and between East Asian characters, but not before a comma or another mark.
 */
export function textLines(text: string, width: number, font: string) {
  let lines = 0;
  let room = 0;

  for (const word of text.match(/[\u2E80-\uFFEF]\p{P}*\s*|[^\s\u2E80-\uFFEF]+\s*/gu) ?? []) {
    const size = textWidth(word, font);

    if (size > room) {
      // A word longer than a line breaks inside.
      const needed = Math.ceil(size / width);

      lines += needed;
      room = needed * width;
    }

    room -= size;
  }

  return lines;
}
