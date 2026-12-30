import type { TFunction } from 'i18next';

import { formats } from '@/application/database-yjs/fields/number/format';
import { NumberFormat } from '@/application/database-yjs/fields/number/number.type';

/** Both property menus search the labels they display. Keep the stored format IDs unchanged. */
export function numberFormatOptions(t: TFunction) {
  const labels: Partial<Record<NumberFormat, string>> = {
    [NumberFormat.MexicanPeso]: t('grid.numberFormats.mexicanPeso'),
    [NumberFormat.Rand]: t('grid.numberFormats.rand'),
    [NumberFormat.NewTaiwanDollar]: t('grid.numberFormats.newTaiwanDollar'),
    [NumberFormat.ChileanPeso]: t('grid.numberFormats.chileanPeso'),
    [NumberFormat.NumWithCommas]: t('grid.numberFormats.numWithCommas'),
  };

  return formats.map(({ label, value }) => ({ value, label: labels[value] ?? label }));
}
