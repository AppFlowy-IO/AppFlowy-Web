import Big from 'big.js';

import { CURRENCIES } from './currencies';
import { NumberFormat } from './number.type';

export const formats = [
  {
    label: 'Number',
    value: NumberFormat.Num,
  },
  {
    label: 'US dollar',
    value: NumberFormat.USD,
  },
  {
    label: 'Canadian dollar',
    value: NumberFormat.CanadianDollar,
  },
  {
    label: 'Euro',
    value: NumberFormat.EUR,
  },
  {
    label: 'Pound',
    value: NumberFormat.Pound,
  },
  {
    label: 'Yen',
    value: NumberFormat.Yen,
  },
  {
    label: 'Ruble',
    value: NumberFormat.Ruble,
  },
  {
    label: 'Rupee',
    value: NumberFormat.Rupee,
  },
  {
    label: 'Won',
    value: NumberFormat.Won,
  },
  {
    label: 'Yuan',
    value: NumberFormat.Yuan,
  },
  {
    label: 'Real',
    value: NumberFormat.Real,
  },
  {
    label: 'Lira',
    value: NumberFormat.Lira,
  },
  {
    label: 'Rupiah',
    value: NumberFormat.Rupiah,
  },
  {
    label: 'Franc',
    value: NumberFormat.Franc,
  },
  {
    label: 'Hong Kong dollar',
    value: NumberFormat.HongKongDollar,
  },
  {
    label: 'New Zealand dollar',
    value: NumberFormat.NewZealandDollar,
  },
  {
    label: 'Krona',
    value: NumberFormat.Krona,
  },
  {
    label: 'Norwegian krone',
    value: NumberFormat.NorwegianKrone,
  },
  {
    label: 'Mexican peso',
    value: NumberFormat.MexicanPeso,
  },
  {
    label: 'Rand',
    value: NumberFormat.Rand,
  },
  {
    label: 'New Taiwan dollar',
    value: NumberFormat.NewTaiwanDollar,
  },
  {
    label: 'Danish krone',
    value: NumberFormat.DanishKrone,
  },
  {
    label: 'Baht',
    value: NumberFormat.Baht,
  },
  {
    label: 'Forint',
    value: NumberFormat.Forint,
  },
  {
    label: 'Koruna',
    value: NumberFormat.Koruna,
  },
  {
    label: 'Shekel',
    value: NumberFormat.Shekel,
  },
  {
    label: 'Chilean peso',
    value: NumberFormat.ChileanPeso,
  },
  {
    label: 'Philippine peso',
    value: NumberFormat.PhilippinePeso,
  },
  {
    label: 'Dirham',
    value: NumberFormat.Dirham,
  },
  {
    label: 'Colombian peso',
    value: NumberFormat.ColombianPeso,
  },
  {
    label: 'Riyal',
    value: NumberFormat.Riyal,
  },
  {
    label: 'Ringgit',
    value: NumberFormat.Ringgit,
  },
  {
    label: 'Leu',
    value: NumberFormat.Leu,
  },
  {
    label: 'Argentine peso',
    value: NumberFormat.ArgentinePeso,
  },
  {
    label: 'Uruguayan peso',
    value: NumberFormat.UruguayanPeso,
  },
  {
    label: 'Percent',
    value: NumberFormat.Percent,
  },
  {
    label: 'Number with commas',
    value: NumberFormat.NumWithCommas,
  },
];

/** From here on, the first 15 digits of a number do not reach its second decimal. */
const MAX_WITH_NOISE = 1e13;

/** `value` without the digits that a double does not keep, as in 0.1 + 0.2 = 0.30000000000000004. */
export function withoutNoise(value: Big): Big {
  return value.abs().lt(MAX_WITH_NOISE) ? value.prec(15) : value;
}

/** Puts commas between the thousands of a plain decimal. */
function groupThousands(value: string): string {
  const [integer, decimals] = value.split('.');
  const grouped = integer.replace(/\B(?=(?:\d{3})+$)/g, ',');

  return decimals === undefined ? grouped : `${grouped}.${decimals}`;
}

/**
 * The text that a Number field shows for a stored decimal, as in Notion. Only
 * the decimals of a currency are fixed; the other formats show all of them.
 */
export function formatDecimal(value: string, format: NumberFormat): string {
  if (format === NumberFormat.Percent) return `${groupThousands(new Big(value).times(100).toFixed())}%`;
  if (format === NumberFormat.NumWithCommas) return groupThousands(value);
  const currency = CURRENCIES[format];

  if (!currency) return value;
  const amount = groupThousands(new Big(value).toFixed(currency.decimals));

  return amount.startsWith('-') ? `-${currency.sign}${amount.slice(1)}` : `${currency.sign}${amount}`;
}

/**
 * The text of a calculated value, such as a total or an average. It has at most
 * two decimals, but in the plain format as many as the numbers need.
 */
export function formatCalculated(value: Big, format: NumberFormat): string {
  const number = withoutNoise(value);

  if (format === NumberFormat.Num && value.abs().lt(MAX_WITH_NOISE)) return number.toFixed();
  const decimals = CURRENCIES[format]?.decimals ?? (format === NumberFormat.Percent ? 4 : 2);

  return formatDecimal(number.round(decimals).toFixed(), format);
}
