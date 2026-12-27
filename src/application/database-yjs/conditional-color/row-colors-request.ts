/** The question which colors some rows of a view have, with everything that the answer depends on. */
import type {
  ColorRequestRow,
  ColorRequestView,
  ComputedColorValue,
  RowColorsRequest,
} from '@/application/services/js-services/http/conditional-color-api';
import { YDatabaseField, YDatabaseRow } from '@/application/types';

import { storedRow } from './request-parts';

/** What the colors of one row depend on besides the view. */
export interface RowQuestion {
  row: ColorRequestRow;
  computed?: Record<string, ComputedColorValue>;
}

/** `computed` has the values of rollups and formulas, as far as they are known. */
export function rowQuestion(
  rowId: string,
  row: YDatabaseRow,
  fields: readonly (readonly [string, YDatabaseField])[],
  computed: ReadonlyMap<string, ComputedColorValue>
): RowQuestion {
  const values = fields.flatMap(([id]) => {
    const value = computed.get(id);

    return value ? [[id, value] as const] : [];
  });

  return {
    row: storedRow(rowId, row, fields),
    ...(values.length > 0 ? { computed: Object.fromEntries(values) } : {}),
  };
}

export function rowColorsRequest(
  view: ColorRequestView,
  rows: readonly RowQuestion[],
  moment: Pick<RowColorsRequest, 'now' | 'timezone'>
): RowColorsRequest {
  const computed = rows.flatMap(({ row, computed: values }) => (values ? [[row.id, values] as const] : []));

  return {
    ...moment,
    ...view,
    rows: rows.map(({ row }) => row),
    ...(computed.length > 0 ? { computed: Object.fromEntries(computed) } : {}),
  };
}
