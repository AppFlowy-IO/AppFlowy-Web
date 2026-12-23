import Big from 'big.js';

import { FieldType } from '@/application/database-yjs/database.type';
import { YDatabaseField } from '@/application/types';

import { getTypeOptions } from '../type_option';

import { formatDecimal, parseCurrencyDisplay } from './format';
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

// Only remove separators that form a complete group. A single dot always
// denotes a decimal in stored values, even when the view displays euros.
function decimalCandidate(input: string): string | null {
  // A currency marker disambiguates a grouped integer such as €1.234.
  // Unmarked stored decimals remain locale-independent.
  const text = /[^0-9.,+eE\s-]/u.test(input) ? parseCurrencyDisplay(input) ?? input : input;

  const match = /^([+-]?)(\p{Sc}?)\s*([+-]?)([\d., \u00a0\u202f]+?)([eE][+-]?\d+)?\s*(\p{Sc}?)$/u.exec(text.trim());

  if (!match) return null;
  const [, sign, prefix, innerSign, mantissa, exponent = '', suffix] = match;

  if ((sign && innerSign) || (prefix && suffix)) return null;

  let digits = mantissa;

  if (/^\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/.test(digits)) {
    digits = digits.replace(/[ \u00a0\u202f]/g, '').replace(',', '.');
  } else if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(digits)) {
    digits = digits.replace(/,/g, '');
  } else if (/^\d{1,3}(?:\.\d{3})+,\d+$/.test(digits) || /^\d{1,3}(?:\.\d{3}){2,}$/.test(digits)) {
    digits = digits.replace(/\./g, '').replace(',', '.');
  } else if (/^\d*,\d+$/.test(digits)) {
    digits = digits.replace(',', '.');
  } else if (!/^(?:\d+\.?\d*|\.\d+)$/.test(digits)) {
    return null;
  }

  return ((sign || innerSign) === '-' ? '-' : '') + digits + exponent;
}

/** Validate before expanding exponents, and reject lossy edits before writing. */
export function parseNumberInput(input: string | number): string | null {
  const candidate = decimalCandidate(String(input));

  if (!candidate) return null;
  const decimal = normalizeRustDecimal(candidate);

  return decimal && new Big(candidate).eq(decimal) ? decimal : null;
}

/** Stored values use the same decimal syntax in every display format. */
export function parseDesktopNumberValue(input: string | number, _format: NumberFormat): string {
  const candidate = decimalCandidate(String(input));

  return candidate ? normalizeRustDecimal(candidate) : '';
}

/** Match Desktop's 96-bit rust_decimal range and half-up precision reduction. */
function normalizeRustDecimal(candidate: string): string {
  const scientific = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))e([+-]?\d+)$/i.exec(candidate);

  if (scientific) {
    const exponent = Number(scientific[2]);

    if (!Number.isSafeInteger(exponent)) return '';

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
