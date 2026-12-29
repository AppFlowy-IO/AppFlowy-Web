/**
 * The currency formats of a Number field, by their shared `NumberFormat` id.
 *
 * Every currency is written the same way as in Notion, whatever its country or
 * the app language is: the sign or the ISO code first, commas between the
 * thousands and a point before the decimals. This is the US English text of
 * `Intl.NumberFormat`. Desktop has the same table.
 *
 * No imports: the chart formatter and playwright steps use it, too.
 */
export interface Currency {
  code: string;
  /** What stands before the digits. `\u00a0` is a no-break space. */
  sign: string;
  decimals: number;
}

const currency = (code: string, sign = `${code}\u00a0`, decimals = 2): Currency => ({ code, sign, decimals });

export const CURRENCIES: Readonly<Record<number, Currency | undefined>> = {
  1: currency('USD', '$'),
  2: currency('CAD', 'CA$'),
  4: currency('EUR', '€'),
  5: currency('GBP', '£'),
  6: currency('JPY', '¥', 0),
  7: currency('RUB'),
  8: currency('INR', '₹'),
  9: currency('KRW', '₩', 0),
  10: currency('CNY', 'CN¥'),
  11: currency('BRL', 'R$'),
  12: currency('TRY'),
  13: currency('IDR'),
  14: currency('CHF'),
  15: currency('HKD', 'HK$'),
  16: currency('NZD', 'NZ$'),
  17: currency('SEK'),
  18: currency('NOK'),
  19: currency('MXN', 'MX$'),
  20: currency('ZAR'),
  21: currency('TWD', 'NT$'),
  22: currency('DKK'),
  23: currency('THB'),
  24: currency('HUF'),
  25: currency('CZK'),
  26: currency('ILS', '₪'),
  27: currency('CLP', undefined, 0),
  28: currency('PHP', '₱'),
  29: currency('AED'),
  30: currency('COP'),
  31: currency('SAR'),
  32: currency('MYR'),
  33: currency('RON'),
  34: currency('ARS'),
  35: currency('UYU'),
};
