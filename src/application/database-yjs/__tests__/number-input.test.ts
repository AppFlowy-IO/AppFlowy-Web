import { CURRENCIES } from '@/application/database-yjs/fields/number/currencies';
import { EnhancedBigStats } from '@/application/database-yjs/fields/number/EnhancedBigStats';
import { formats } from '@/application/database-yjs/fields/number/format';
import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { parseDesktopNumberValue, parseNumberInput } from '@/application/database-yjs/fields/number/parse';

import { loadParityFixture } from './dashboard-parity-helpers';

interface NumberFormats {
  shown: Record<string, Record<string, string>>;
  calculated: Record<string, Record<string, string>>;
  typed: Record<string, Record<string, string | null>>;
}

const { shown, calculated, typed } = loadParityFixture<NumberFormats>('number-formats.json');
const formatNames = Object.keys(shown) as (keyof typeof NumberFormat)[];

describe('number formats (dashboard-parity/number-formats.json)', () => {
  it('covers every format, and the menu offers each of them once', () => {
    const ids = formatNames.map((name) => NumberFormat[name]);

    expect(ids).toEqual(Object.values(NumberFormat).filter((value) => typeof value === 'number'));
    expect(formats.map(({ value }) => value).sort((a, b) => a - b)).toEqual(ids);
  });

  it.each(formatNames)('shows and reads the amounts of %s', (name) => {
    const format = NumberFormat[name];

    for (const [stored, text] of Object.entries(shown[name])) {
      expect(EnhancedBigStats.parse(stored, format)).toBe(text);
      // Currencies round the text, but what it says is read as it is shown.
      const read = parseNumberInput(text, format);

      expect(read === null ? null : EnhancedBigStats.formatValue(read, format)).toBe(text);
      if (!CURRENCIES[format]) expect(read).toBe(stored);
    }
  });

  it.each(Object.keys(calculated) as (keyof typeof NumberFormat)[])('writes the calculated values of %s', (name) => {
    for (const [value, text] of Object.entries(calculated[name])) {
      expect([value, EnhancedBigStats.formatCalculation(value, NumberFormat[name])]).toEqual([value, text]);
    }
  });

  it.each(formatNames)('reads what is typed into a cell in %s', (name) => {
    const texts = { ...typed.everywhere, ...typed[name] };

    for (const [text, number] of Object.entries(texts)) {
      expect([text, parseNumberInput(text, NumberFormat[name])]).toEqual([text, number]);
    }
  });

  it('writes the currencies like US English', () => {
    for (const [format, currency] of Object.entries(CURRENCIES)) {
      const intl = new Intl.NumberFormat('en-US', { style: 'currency', currency: currency!.code });

      for (const amount of [0, 2500, -1234.567, 0.005, 999999.995]) {
        expect(EnhancedBigStats.formatValue(amount, Number(format))).toBe(intl.format(amount));
      }
    }
  });
});

describe('stored numbers', () => {
  it.each([
    ['1.234.567,89', '1234567.89'],
    ['-1e3', '-1000'],
    ['€-1.234,56', '-1234.56'],
    ['123456789012345678901.2345', '123456789012345678901.2345'],
    [0, '0'],
  ] as const)('reads %s without changing its value', (input, expected) => {
    expect(EnhancedBigStats.parse(input)).toBe(expected);
    for (const format of [NumberFormat.Num, NumberFormat.USD, NumberFormat.EUR]) {
      expect(parseDesktopNumberValue(input, format)).toBe(expected);
      expect(parseDesktopNumberValue(expected, format)).toBe(expected);
    }
  });

  it.each(['1/2', '12,34,567.89', '1e999999999'])('rejects the entire invalid input %s', (input) => {
    expect(EnhancedBigStats.parse(input)).toBeNull();
    expect(parseDesktopNumberValue(input, NumberFormat.Num)).toBe('');
  });

  it('sums the decoded amounts as decimals', () => {
    const stats = new EnhancedBigStats();

    stats.setParsedData(['1.234.567,89', '-1e3', '.5', '-.75', '1/2']);
    expect(stats.sum().toFixed()).toBe('1233567.64');
  });

  it('displays a repeating average without validating it as an edit', () => {
    const average = new EnhancedBigStats(['1000000000', '1000000000', '1000000001']).average().toString();

    expect(EnhancedBigStats.formatCalculation(average)).toBe('1000000000.33333');
    expect(EnhancedBigStats.parse(average)).toBeNull();
  });

  it.each([
    ['0.125', NumberFormat.Percent, '12.5%'],
    ['0.333333333333', NumberFormat.Percent, '33.33%'],
    ['2500', NumberFormat.NorwegianKrone, 'NOK\u00a02,500.00'],
    ['1234.5', NumberFormat.Yen, '¥1,235'],
    ['1234.496', NumberFormat.Yen, '¥1,234'],
    ['1234.567', NumberFormat.NumWithCommas, '1,234.57'],
    ['1234.567', NumberFormat.Num, '1234.567'],
    // The decimals of a number this large are not reliable.
    ['12345678901234.567', NumberFormat.Num, '12345678901234.57'],
  ])('shows the calculated %s in format %i as %s', (value, format, expected) => {
    expect(EnhancedBigStats.formatCalculation(value, format)).toBe(expected);
  });
});
