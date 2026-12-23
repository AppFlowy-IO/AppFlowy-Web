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
