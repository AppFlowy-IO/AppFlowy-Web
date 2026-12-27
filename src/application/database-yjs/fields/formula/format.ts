import Big from 'big.js';

import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { stringifyDesktopNumberValue } from '@/application/database-yjs/fields/number/parse';
import { DateFormat, TimeFormat } from '@/application/types';
import { getDateFormat, getTimeFormat, renderDate } from '@/utils/time';

import { formatNumberPlain } from './coerce';
import { joinText } from './styled-text';
import { FormulaDate, FormulaTextValue, FormulaValue, text } from './values';

export interface FormulaFormatOptions {
  numberFormat?: NumberFormat;
  dateFormat?: DateFormat;
  timeFormat?: TimeFormat;
}

export function formatFormulaNumber(value: number, numberFormat: NumberFormat = NumberFormat.Num): string {
  const plain = formatNumberPlain(value);

  if (numberFormat === NumberFormat.Num || !plain) return plain;
  // Currency input parsing accepts decimal text; exponent digits would become
  // part of the amount (for example, "1e+21" would be parsed as "121").
  const decimal = /e/i.test(plain) ? new Big(plain).toFixed() : plain;
  const formatted = stringifyDesktopNumberValue(decimal, numberFormat);

  return formatted || plain;
}

export function formatFormulaDate(value: FormulaDate, options: FormulaFormatOptions = {}): string {
  const pattern = [getDateFormat(options.dateFormat ?? DateFormat.Local)];

  if (value.includeTime) pattern.push(getTimeFormat(options.timeFormat ?? TimeFormat.TwelveHour));
  const format = pattern.join(' ');
  const start = renderDate(value.start, format);

  if (value.end === undefined) return start;
  return `${start} → ${renderDate(value.end, format)}`;
}

/** Display text of a formula result, using the field's number/date settings. */
export function formatFormulaValue(value: FormulaValue, options: FormulaFormatOptions = {}): string {
  switch (value.type) {
    case 'empty':
      return '';
    case 'page':
    case 'text':
      return value.value;
    case 'number':
      return formatFormulaNumber(value.value, options.numberFormat);
    case 'boolean':
      return value.value ? 'Yes' : 'No';
    case 'date':
      return formatFormulaDate(value.value, options);
    case 'list':
      return value.items.map((item) => formatFormulaValue(item, options)).join(', ');
  }
}

/** Styled cell/preview text shares exactly the plain display formatting above. */
export function formatFormulaText(value: FormulaValue, options: FormulaFormatOptions = {}): FormulaTextValue {
  if (value.type === 'text') return value;
  if (value.type === 'list')
    return joinText(
      value.items.map((item) => formatFormulaText(item, options)),
      text(', ')
    );
  return text(formatFormulaValue(value, options));
}
