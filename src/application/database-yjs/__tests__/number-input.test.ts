import { EnhancedBigStats } from '@/application/database-yjs/fields/number/EnhancedBigStats';
import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';
import { parseDesktopNumberValue } from '@/application/database-yjs/fields/number/parse';

describe('number input and stored decimal parity', () => {
  it.each([
    ['1.234.567,89', '1234567.89'],
    ['1,234,567.89', '1234567.89'],
    ['-1e3', '-1000'],
    ['+2E-3', '0.002'],
    ['.5', '0.5'],
    ['-.75', '-0.75'],
    ['0.5', '0.5'],
    ['1.234', '1.234'],
    ['0,125', '0.125'],
    ['1,234', '1234'],
    ['€-1.234,56', '-1234.56'],
    ['-$1,234.56', '-1234.56'],
    ['1\u202f234,50', '1234.5'],
    ['123456789012345678901.2345', '123456789012345678901.2345'],
    [0, '0'],
  ] as const)('reads %s without changing its value', (input, expected) => {
    expect(EnhancedBigStats.parse(input)).toBe(expected);
    for (const format of [NumberFormat.Num, NumberFormat.USD, NumberFormat.EUR]) {
      expect(parseDesktopNumberValue(input, format)).toBe(expected);
      expect(parseDesktopNumberValue(expected, format)).toBe(expected);
    }
  });

  it.each(['1/2', '1e', '1e3x', '10-2', '12,34,567.89', '1.2.3', '1,2.3', '1 2', '1e999999999'])(
    'rejects the entire invalid input %s',
    (input) => {
      expect(EnhancedBigStats.parse(input)).toBeNull();
      expect(parseDesktopNumberValue(input, NumberFormat.Num)).toBe('');
    }
  );

  it('sums the decoded amounts as decimals', () => {
    const stats = new EnhancedBigStats();

    stats.setParsedData(['1.234.567,89', '-1e3', '.5', '-.75', '1/2']);
    expect(stats.sum().toFixed()).toBe('1233567.64');
  });
});

describe('formatted values and calculated decimals', () => {
  it.each([
    ['€1.234', '1234'],
    ['€-1.234', '-1234'],
    ['1.234 €', '1234'],
    ['CA$1,234.5', '1234.5'],
    ['1 234 RUB', '1234'],
    ['₹12,34,567', '1234567'],
  ])('preserves the amount in %s', (value, expected) => {
    expect(EnhancedBigStats.parse(value)).toBe(expected);
  });

  it('displays a repeating average without validating it as an edit', () => {
    const average = new EnhancedBigStats(['1000000000', '1000000000', '1000000001']).average().toString();

    expect(EnhancedBigStats.formatCalculation(average)).toBe('1000000000.33');
    expect(EnhancedBigStats.parse(average)).toBeNull();
  });

  it('keeps fractional currency above the safe integer limit', () => {
    expect(EnhancedBigStats.parse('9007199254740993.01', NumberFormat.USD)).toBe('$9,007,199,254,740,993.01');
  });
});

it.each(Object.values(NumberFormat).filter((f): f is NumberFormat => typeof f === 'number' && f !== NumberFormat.Percent))(
  'can re-enter formatted amounts for number format %i',
  (format) => {
    for (const amount of ['1234', '-1234567.89']) {
      const displayed = EnhancedBigStats.formatValue(amount, format);

      expect([displayed, EnhancedBigStats.parse(displayed)]).toEqual([displayed, amount]);
    }
  }
);
