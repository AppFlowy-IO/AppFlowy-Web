/**
 * R-FORMAT (WP10 §1.2): the one formatter for every number a chart prints
 * (axis ticks, data labels, tooltips, the donut centre and the Number card).
 * Desktop has the same function in `chart_format.dart`; both are driven by
 * `dashboard-parity/format-vectors.json`, so change the fixture first.
 *
 * Pure and dependency free (relative imports only): playwright steps import it
 * to compute the text a chart must show.
 */

import { toIntlLocale } from '../../i18n/intl-locale';

import { CHART_MAX_DECIMAL_PLACES, ChartAggregationType } from './chart-enums';
import { CURRENCIES } from './fields/number/currencies';

export type ChartValueMode = 'axis' | 'label' | 'tooltip' | 'center' | 'card';

/** `format(value, mode)` for one chart: R-FORMAT with that chart's aggregation, Y field, decimals and locale. */
export type ChartValueFormatter = (value: number, mode: ChartValueMode) => string;

/** The Y field as the formatter needs it; ids are the shared `NumberFormat` / `DateFormat` ints. */
export interface ChartFormatYField {
  type: 'number' | 'checkbox' | 'date' | 'other';
  numberFormat?: number | null;
  dateFormat?: number | null;
}

export interface ChartFormatContext {
  /** The effective aggregation (0 when a non-Count aggregation has no Y field). */
  aggregation: number;
  yField?: ChartFormatYField | null;
  mode: ChartValueMode;
  /** `decimal_places`: 0–5, or null / absent for auto. */
  decimalPlaces?: number | null;
  /** The Number chart's `numberFormat`, read only in `card` mode. */
  numberFormat?: 'auto' | 'compact' | 'percent';
  /** A BCP-47 tag from `resolveChartLocale`. */
  locale: string;
  /** Only for date aggregations; local time when absent. */
  timeZone?: string;
  /** Localized "N days" for the date-range aggregation. */
  labels?: { days: (count: number) => string };
}

// Shared `NumberFormat` id (web `fields/number/number.type.ts`, desktop `NumberFormatPB`).
const NUMBER_FORMAT_PERCENT = 36;

// The branches for 7–15 are WP11's aggregations, which charts compute through
// `effectiveChartAggregation`; the shared vectors drive them on both clients.
/** Count, Count unique, and WP11's Count not empty / Count empty. */
const COUNT_AGGREGATIONS: ReadonlySet<number> = new Set([
  ChartAggregationType.Count,
  ChartAggregationType.CountUnique,
  ChartAggregationType.CountNotEmpty,
  ChartAggregationType.CountEmpty,
]);
/** WP11's percent aggregations; the value is in percentage points (0–100). */
const PERCENT_AGGREGATIONS: ReadonlySet<number> = new Set([
  ChartAggregationType.PercentEmpty,
  ChartAggregationType.PercentNotEmpty,
  ChartAggregationType.PercentChecked,
  ChartAggregationType.PercentUnchecked,
]);
/** WP11's earliest and latest date; the value is days since the Unix epoch. */
const DATE_AGGREGATIONS: ReadonlySet<number> = new Set([ChartAggregationType.Earliest, ChartAggregationType.Latest]);
/** WP11's date range; the value is a number of days. */
const DATE_RANGE_AGGREGATION: number = ChartAggregationType.DateRange;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether `aggregation` charts whole numbers (a count of rows or of values). */
export function isCountAggregation(aggregation: number): boolean {
  return COUNT_AGGREGATIONS.has(aggregation);
}

// Constructing an Intl formatter is the expensive part, so each one is built
// once. The keys are joined primitives: a formatter is looked up for every
// tick and label, and serializing an options object each time costs more than
// the lookup it guards.
const numberFormatters = new Map<string, Intl.NumberFormat>();
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

function cachedNumberFormatter(key: string, locale: string, options: () => Intl.NumberFormatOptions) {
  let formatter = numberFormatters.get(key);

  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, options());
    numberFormatters.set(key, formatter);
  }

  return formatter;
}

/** Grouped decimal with `minDigits`–`maxDigits` fraction digits. */
function plainFormatter(locale: string, minDigits: number, maxDigits: number) {
  return cachedNumberFormatter(`plain|${locale}|${minDigits}|${maxDigits}`, locale, () => ({
    useGrouping: true,
    minimumFractionDigits: minDigits,
    maximumFractionDigits: maxDigits,
  }));
}

/** Compact notation ("12.3K") with at most `maxDigits` fraction digits. */
function compactFormatter(locale: string, maxDigits: number) {
  return cachedNumberFormatter(`compact|${locale}|${maxDigits}`, locale, () => ({
    notation: 'compact',
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDigits,
  }));
}

/** The numeric year, month and day parts of a date, read in `timeZone` (local when absent). */
function datePartsFormatter(timeZone: string | undefined) {
  const key = `parts|${timeZone ?? ''}`;
  let formatter = dateFormatters.get(key);

  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dateFormatters.set(key, formatter);
  }

  return formatter;
}

function monthNameFormatter(locale: string, timeZone: string | undefined, month: 'short' | 'long') {
  const key = `month|${locale}|${timeZone ?? ''}|${month}`;
  let formatter = dateFormatters.get(key);

  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { timeZone, month });
    dateFormatters.set(key, formatter);
  }

  return formatter;
}

/**
 * Rounds half away from zero on the shortest round-trip decimal string of the
 * double (what `Number#toString` and Dart's `double#toString` print), with
 * string arithmetic, so `1.005 → 1.01`, `-1.125 → -1.13` and `2.675 → 2.68`
 * on both clients. A result of zero is never negative.
 */
export function roundHalfAwayFromZero(value: number, digits: number): number {
  if (!Number.isFinite(value) || value === 0) return value === 0 ? 0 : value;
  const negative = value < 0;
  const [mantissa, exponentText] = Math.abs(value).toString().split('e');
  const [integerPart, fractionPart = ''] = mantissa.split('.');
  let all = integerPart + fractionPart;
  // Position of the decimal point inside `all`.
  let point = integerPart.length + Number(exponentText ?? 0);
  const leadingZeros = all.length - all.replace(/^0+/, '').length;

  all = all.slice(leadingZeros);
  point -= leadingZeros;
  if (all === '') return 0;
  const keep = point + digits;

  if (keep >= all.length) return value;
  if (keep < 0) return 0;
  let kept = all.slice(0, keep);

  if (all.charCodeAt(keep) >= 53 /* '5' */) kept = incrementDigits(kept);
  if (kept === '' || /^0*$/.test(kept)) return 0;
  const rounded = Number(`${kept}e-${digits}`);

  return negative ? -rounded : rounded;
}

/** `"129" → "130"`, `"99" → "100"`, `"" → "1"`. */
function incrementDigits(digits: string): string {
  const chars = digits.split('');
  let index = chars.length - 1;

  while (index >= 0) {
    if (chars[index] === '9') {
      chars[index] = '0';
      index -= 1;
    } else {
      chars[index] = String(Number(chars[index]) + 1);
      return chars.join('');
    }
  }

  return `1${chars.join('')}`;
}

/**
 * The chart locale for an app language: `toIntlLocale` (`en → en-US`,
 * `hin → hi`, `zh → zh-CN`, `pt → pt-BR`; unsupported → `en-US`), so charts,
 * board calculations and chart date labels share one mapping.
 */
export function resolveChartLocale(appLanguage: string | null | undefined): string {
  return toIntlLocale(appLanguage);
}

/** A donut slice's share of the total: one decimal unless it rounds to an integer (`4/12 → 33.3%`). */
export function formatShare(value: number, total: number): string {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return '0%';
  const share = roundHalfAwayFromZero((value / total) * 100, 1);

  return `${Number.isInteger(share) ? share.toFixed(0) : share.toFixed(1)}%`;
}

/** An amount with the sign before the currency, the way the cells of a Number field print it. */
function formatAmount(value: number, format: number, print: (magnitude: number) => string): string {
  return `${value < 0 ? '-' : ''}${CURRENCIES[format]?.sign ?? ''}${print(Math.abs(value))}`;
}

/**
 * A Number field's currency the way its cells print it, with fixed fraction
 * digits. The value is rounded half away from zero first, so the platform
 * formatter never rounds again.
 */
export function formatFieldCurrency(value: number, format: number, minDigits: number, maxDigits: number): string {
  return formatAmount(roundHalfAwayFromZero(value, maxDigits), format, (magnitude) =>
    formatPlain(magnitude, minDigits, maxDigits, 'en-US')
  );
}

function normalizeDecimalPlaces(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= CHART_MAX_DECIMAL_PLACES
    ? value
    : null;
}

function isCompactEligible(x: number, ctx: ChartFormatContext): boolean {
  const magnitude = Math.abs(x);

  switch (ctx.mode) {
    case 'axis':
    case 'label':
      return magnitude >= 1000;
    case 'center':
      return magnitude >= 10000;
    case 'card':
      return ctx.numberFormat === 'compact' && magnitude >= 1000;
    default:
      return false;
  }
}

function formatCompact(x: number, locale: string, decimalPlaces: number | null): string {
  return compactFormatter(locale, decimalPlaces === 0 ? 0 : 1).format(x);
}

/** Whether the short form of `x` has a unit. German, for example, has none for thousands. */
function hasCompactUnit(x: number, locale: string, decimalPlaces: number | null): boolean {
  const parts = compactFormatter(locale, decimalPlaces === 0 ? 0 : 1).formatToParts(x);

  return parts.some(({ type }) => type === 'compact');
}

/** Fraction digits of the non-compact path (§1.2 step 8). */
function fractionDigits(x: number, mode: ChartValueMode, decimalPlaces: number | null, currencyDecimals?: number) {
  if (decimalPlaces !== null) return { min: decimalPlaces, max: decimalPlaces };
  if (mode === 'axis') return { min: 0, max: 2 };
  if (Math.abs(x) >= 1000) return { min: 0, max: 0 };
  return { min: currencyDecimals ?? 0, max: currencyDecimals ?? 2 };
}

function formatPlain(x: number, minDigits: number, maxDigits: number, locale: string): string {
  const rounded = roundHalfAwayFromZero(x, maxDigits);

  return plainFormatter(locale, minDigits, maxDigits).format(rounded === 0 ? 0 : rounded);
}

function formatPlainValue(x: number, ctx: ChartFormatContext, decimalPlaces: number | null): string {
  const digits = fractionDigits(x, ctx.mode, decimalPlaces);

  return formatPlain(x, digits.min, digits.max, ctx.locale);
}

const DATE_PATTERNS: Record<number, string> = {
  0: 'MM/DD/YYYY',
  1: 'YYYY/MM/DD',
  2: 'YYYY-MM-DD',
  3: 'MMM DD, YYYY',
  4: 'DD/MM/YYYY',
  5: 'MMMM DD, YYYY',
};

/** Days since the Unix epoch as a date in the Y field's date format. */
function formatEpochDays(days: number, ctx: ChartFormatContext): string {
  const date = new Date(days * DAY_MS);
  const timeZone = ctx.timeZone;
  const parts = Object.fromEntries(
    datePartsFormatter(timeZone)
      .formatToParts(date)
      .map((part) => [part.type, part.value])
  );
  const pattern = DATE_PATTERNS[ctx.yField?.dateFormat ?? 0] ?? DATE_PATTERNS[2];
  const monthName = (month: 'short' | 'long') => monthNameFormatter(ctx.locale, timeZone, month).format(date);

  return pattern.replace(/MMMM|MMM|MM|DD|YYYY/g, (token) => {
    switch (token) {
      case 'MMMM':
        return monthName('long');
      case 'MMM':
        return monthName('short');
      case 'MM':
        return parts.month;
      case 'DD':
        return parts.day;
      default:
        return parts.year;
    }
  });
}

function englishDays(count: number) {
  return `${count} ${Math.abs(count) === 1 ? 'day' : 'days'}`;
}

/** R-FORMAT: `value` as a chart prints it in `ctx.mode` (WP10 §1.2, in this order). */
export function formatChartValue(value: number, ctx: ChartFormatContext): string {
  if (!Number.isFinite(value)) return '0';
  const decimalPlaces = normalizeDecimalPlaces(ctx.decimalPlaces);
  const { aggregation, yField, locale } = ctx;

  // 2. Percent scales fractional values; percentage aggregations already use points.
  if (ctx.mode === 'card' && ctx.numberFormat === 'percent' && !PERCENT_AGGREGATIONS.has(aggregation)) {
    return `${formatPlainValue(value * 100, ctx, decimalPlaces)}%`;
  }

  // 3. Counts are whole numbers; decimal places do not apply.
  if (isCountAggregation(aggregation)) {
    const count = roundHalfAwayFromZero(value, 0);

    if (isCompactEligible(count, ctx)) return formatCompact(count, locale, null);
    return formatPlain(count, 0, 0, locale);
  }

  // 4. Percent aggregations, already in percentage points.
  if (PERCENT_AGGREGATIONS.has(aggregation)) {
    const digits = decimalPlaces ?? (Number.isInteger(roundHalfAwayFromZero(value, 1)) ? 0 : 1);

    return `${formatPlain(value, digits, digits, locale)}%`;
  }

  // 5. Dates and date ranges.
  if (DATE_AGGREGATIONS.has(aggregation) && yField?.type === 'date') return formatEpochDays(value, ctx);
  if (aggregation === DATE_RANGE_AGGREGATION) {
    return (ctx.labels?.days ?? englishDays)(roundHalfAwayFromZero(value, 0));
  }

  // 6. Field-driven formats.
  if (yField?.type === 'number' && yField.numberFormat === NUMBER_FORMAT_PERCENT) {
    const percent = value * 100;

    if (isCompactEligible(percent, ctx)) return `${formatCompact(percent, locale, decimalPlaces)}%`;
    return `${formatPlainValue(percent, ctx, decimalPlaces)}%`;
  }

  const currency = yField?.type === 'number' ? CURRENCIES[yField.numberFormat ?? 0] : undefined;

  if (yField && currency) {
    const format = Number(yField.numberFormat);

    // Without a unit, €48.500 would be the short form in German, but €48,500 the amount.
    if (isCompactEligible(value, ctx) && hasCompactUnit(value, locale, decimalPlaces)) {
      return formatAmount(value, format, (magnitude) => formatCompact(magnitude, locale, decimalPlaces));
    }

    const digits = fractionDigits(value, ctx.mode, decimalPlaces, currency.decimals);

    return formatFieldCurrency(value, format, digits.min, digits.max);
  }

  // 7, 8, 11. The plain path.
  if (isCompactEligible(value, ctx)) return formatCompact(value, locale, decimalPlaces);
  return formatPlainValue(value, ctx, decimalPlaces);
}
