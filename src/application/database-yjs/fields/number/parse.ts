import Big from 'big.js';

import { FieldType } from '@/application/database-yjs/database.type';
import { YDatabaseField } from '@/application/types';

import { getTypeOptions } from '../type_option';

import { formatDecimal } from './format';
import { NumberFormat } from './number.type';

const RUST_DECIMAL_MAX_COEFFICIENT = 79_228_162_514_264_337_593_543_950_335n;
const RUST_DECIMAL_MAX_SCALE = 28;

export function parseNumberTypeOptions(field: YDatabaseField, fieldType?: FieldType) {
  const numberTypeOption = getTypeOptions(field, fieldType)?.toJSON();

  if (!numberTypeOption) {
    return {
      format: NumberFormat.Num,
    };
  }

  const format = Number.parseInt(String(numberTypeOption.format), 10);

  return {
    format: NumberFormat[format] === undefined ? NumberFormat.Num : (format as NumberFormat),
  };
}

/** Signs keep their case (5 Ft is an amount, but 5 ft is a length), codes do not. */
const inAnyCase = (codes: string) =>
  codes.replace(/[a-z]/gi, (letter) => `[${letter.toUpperCase()}${letter.toLowerCase()}]`);

// Countries with these currencies write a decimal comma. A single point before
// three digits then separates thousands, too: €1.234 is 1234, but $1.234 is not.
const COMMA_CURRENCIES = `€|₺|₽|R\\$|Kč|Ft|Rp|${inAnyCase(
  'kr\\.?|lei|ARS|BRL|CLP|COP|CZK|DKK|EUR|HUF|IDR|NOK|RON|RUB|SEK|TRY|UYU|ZAR'
)}`;
const POINT_CURRENCIES = `(?:AU?|CA?|HK|HZ|MX|NT|NZ|SG?|US)?\\$|CN¥|RM|\\p{Sc}|${inAnyCase(
  'AED|CAD|CHF|CNY|GBP|HKD|ILS|INR|JPY|KRW|MXN|MYR|NZD|PHP|SAR|THB|TWD|USD'
)}`;
const CURRENCY = `${COMMA_CURRENCIES}|${POINT_CURRENCIES}`;
const NUMBER = new RegExp(
  `^(?:([+-])\\s*)?(?:(${CURRENCY})\\s*)?(?:([+-])\\s*)?([\\d.,' ]*[\\d.,])(?:[eE]([+-]?\\d+))?(?:\\s*(${CURRENCY}|%))?$`,
  'u'
);
const IS_COMMA_CURRENCY = new RegExp(`^(?:${COMMA_CURRENCIES})$`, 'u');
const PLAIN = /^(?:\d+\.?\d*|\.\d+)$/;
const STORED = /^-?\d+(?:\.\d+)?$/;
const UNFINISHED = /^[+-]?\s*(?:\p{Sc}\s*)?[+-]?(?:[\d.,' ]*|[\d.,' ]*\d\.?e[+-]?\d*)$/iu;
// Separators count only if they form complete groups.
const POINT_GROUPS = /^(?!0+\.)\d{1,3}(?:\.\d{3})+$/;
const INDIAN_GROUPS = /^(?!0+,\d+$)\d{1,2}(?:,\d{2})*,\d{3}(?:\.\d*)?$/;
const GROUPS: [separator: string, groups: RegExp][] = [
  [' ', /^\d{1,3}(?: \d{3})+(?:[.,]\d*)?$/],
  ["'", /^\d{1,3}(?:'\d{3})+(?:[.,]\d*)?$/],
  [',', /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d*)?$/],
  ['.', /^(?:\d{1,3}(?:\.\d{3})+,\d*|\d{1,3}(?:\.\d{3}){2,})$/],
];

/** The app stores numbers like this, and lists read many of them. */
export function isStoredNumber(text: string): boolean {
  return STORED.test(text);
}

function normalizeTyped(input: string): string {
  return input
    .replace(/[\uff01-\uff5e]/g, (wide) => String.fromCharCode(wide.charCodeAt(0) - 0xfee0))
    .replace(/\p{Cf}/gu, '')
    .replace(/\p{Zs}/gu, ' ')
    .replace(/\u2212/g, '-')
    .replace(/\u2019/g, "'")
    .trim();
}

/** A text that can become a number while somebody types it, such as "-", "$" or "2,5". */
export function isUnfinishedNumber(text: string): boolean {
  return UNFINISHED.test(normalizeTyped(text));
}

/** The character between the thousands of `mantissa`. `unit` is the currency or percent sign next to it. */
function groupSeparator(mantissa: string, unit: string | undefined, format: NumberFormat): string | undefined {
  const isRupee = unit ? /^(?:₹|INR)$/i.test(unit) : format === NumberFormat.Rupee && !/^\d+,\d*$/.test(mantissa);

  if (isRupee && INDIAN_GROUPS.test(mantissa)) return ',';
  if (unit && IS_COMMA_CURRENCY.test(unit) && POINT_GROUPS.test(mantissa)) return '.';
  return GROUPS.find(([, groups]) => groups.test(mantissa))?.[0];
}

/**
 * Reads a text that is one complete number, as JavaScript writes it. A comma
 * before three digits separates thousands in every currency, as in the texts
 * that the cells show: `2,500 NOK` is 2500. Desktop has the same rules, and
 * both are tested against `number-formats.json`.
 */
function decimalCandidate(input: string, format: NumberFormat): string | null {
  if (isStoredNumber(input)) return input;
  const text = normalizeTyped(input);
  const match = NUMBER.exec(/^\(.*\)$/.test(text) ? `-${text.slice(1, -1).trim()}` : text);

  if (!match) return null;
  const [, sign, prefix, innerSign, mantissa, exponent, suffix] = match;
  const isPercentage = suffix === '%';

  if ((sign && innerSign) || (prefix && suffix) || (isPercentage && format !== NumberFormat.Percent)) return null;
  // €1.234e3 is not how a price list writes an amount.
  const separator = exponent
    ? groupSeparator(mantissa, undefined, NumberFormat.Num)
    : groupSeparator(mantissa, prefix ?? suffix, format);
  const digits = (separator ? mantissa.split(separator).join('') : mantissa).replace(/,/g, '.');

  if (!PLAIN.test(digits)) return null;
  const power = Number(exponent ?? 0) - (isPercentage ? 2 : 0);

  if (!Number.isSafeInteger(power)) return null;
  return `${(sign || innerSign) === '-' ? '-' : ''}${digits}${power ? `e${power}` : ''}`;
}

/** Validate before expanding exponents, and reject lossy edits before writing. */
export function parseNumberInput(input: string | number, format: NumberFormat = NumberFormat.Num): string | null {
  const candidate = decimalCandidate(String(input), format);

  if (!candidate) return null;
  const decimal = normalizeRustDecimal(candidate);

  if (!decimal || !new Big(candidate).eq(decimal)) return null;
  // The cell has to show a hundred times the number.
  const shown = new Big(decimal).abs().times(format === NumberFormat.Percent ? 100 : 1);

  return shown.lte(String(RUST_DECIMAL_MAX_COEFFICIENT)) ? decimal : null;
}

/** The number of a cell. A text in it, for example of a former Text property, is read as if it were typed. */
export function parseDesktopNumberValue(input: string | number, format: NumberFormat): string {
  const candidate = decimalCandidate(String(input), format);

  return candidate ? normalizeRustDecimal(candidate) : '';
}

/** Match Desktop's 96-bit rust_decimal range and half-up precision reduction. */
function normalizeRustDecimal(candidate: string): string {
  const scientific = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))e([+-]?\d+)$/i.exec(candidate);

  if (scientific) {
    const exponent = Number(scientific[2]);
    const baseScale = scientific[1].split('.')[1]?.length ?? 0;

    // Decimal::from_scientific adjusts the parsed base scale directly; it
    // rejects exponents that cannot fit rather than silently underflowing.
    if (exponent < 0 && baseScale - exponent > RUST_DECIMAL_MAX_SCALE) return '';
    if (exponent > RUST_DECIMAL_MAX_SCALE) return '';
  }

  const value = new Big(candidate);
  const absolute = value.abs();
  const integerDigits = absolute.lt(1) ? 0 : absolute.round(0, Big.roundDown).toFixed().length;
  let decimalPlaces = Math.min(RUST_DECIMAL_MAX_SCALE, Math.max(0, 29 - integerDigits));

  while (decimalPlaces >= 0) {
    const rounded = value.round(decimalPlaces, Big.roundHalfUp);
    const normalized = rounded.toFixed();
    const coefficient = BigInt(normalized.replace('-', '').replace('.', '') || '0');

    if (coefficient <= RUST_DECIMAL_MAX_COEFFICIENT) return normalized;
    if (decimalPlaces === 0) return '';
    decimalPlaces -= 1;
  }

  return '';
}

export function stringifyDesktopNumberValue(input: string | number, format: NumberFormat): string {
  const value = parseDesktopNumberValue(input, format);

  if (!value || format === NumberFormat.Num) return value;

  return formatDecimal(value, format);
}
