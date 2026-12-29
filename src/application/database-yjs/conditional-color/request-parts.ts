/** What the server is told about a view, its properties and rows, in the form in which the documents have them. */
import { getCellFieldTypeContext } from '@/application/database-yjs/cell.field-type';
import { parseYDatabaseCellToCell, parseYDatabaseCommonCellToCell } from '@/application/database-yjs/cell.parse';
import { CalculationType, FieldType, RollupDisplayMode } from '@/application/database-yjs/database.type';
import {
  collectFormulaExternalReferences,
  parseFormulaTypeOption,
  readFormulaSchema,
} from '@/application/database-yjs/fields/formula';
import { parseRollupTypeOption } from '@/application/database-yjs/fields/rollup/parse';
import { formulaPredicateFieldType } from '@/application/database-yjs/formula/filter';
import {
  resolvedRollupSourceType,
  resolvedRollupTarget,
  rollupResultType,
} from '@/application/database-yjs/rollup/filter';
import { unknownViewSettings } from '@/application/database-yjs/unknown-view-settings';
import {
  ColorRequestField,
  ColorRequestRow,
  ColorRequestView,
  stringifyStored,
} from '@/application/services/js-services/http/conditional-color-api';
import {
  YDatabaseCell,
  YDatabaseField,
  YDatabaseFields,
  YDatabaseRow,
  YDatabaseView,
  YjsDatabaseKey,
} from '@/application/types';

/** When a row was made and changed, and by whom: these properties show it, and have no cells. */
const ROW_KEYS = new Map<number, 'created_at' | 'last_modified' | 'created_by' | 'last_edited_by'>([
  [FieldType.CreatedTime, YjsDatabaseKey.created_at],
  [FieldType.LastEditedTime, YjsDatabaseKey.last_modified],
  [FieldType.CreatedBy, YjsDatabaseKey.created_by],
  [FieldType.LastEditedBy, YjsDatabaseKey.last_edited_by],
]);

function toJson(value: unknown): unknown {
  const shared = value as { toJSON?: () => unknown } | null | undefined;

  return typeof shared?.toJSON === 'function' ? shared.toJSON() : value;
}

export function fieldTypeOf(field: YDatabaseField): FieldType {
  return Number(field.get(YjsDatabaseKey.type)) as FieldType;
}

/** Whether the values of a property are computed, so that its cells hold none. */
export function isComputedType(type: FieldType): boolean {
  return type === FieldType.Formula || type === FieldType.Rollup;
}

/** The types of what computed properties give, by id, where only related databases can tell them. */
export type ValueTypes = ReadonlyMap<string, FieldType>;

const NONE_KNOWN: ValueTypes = new Map();

/** The type of what a formula returns. Undefined if it reads related pages, whose properties decide too. */
export function formulaValueType(formula: YDatabaseField): FieldType | undefined {
  const schema = readFormulaSchema((formula.parent as YDatabaseFields | null) ?? undefined);

  return collectFormulaExternalReferences(formula, schema).pages ? undefined : formulaPredicateFieldType(formula);
}

/**
 * The type of the values that a rollup finds in the property it collects: what that one returns if it is
 * computed itself.
 */
export function collectedValueType(target: YDatabaseField): FieldType | undefined {
  const type = fieldTypeOf(target);

  if (type === FieldType.Formula) return formulaValueType(target);
  if (type !== FieldType.Rollup) return type;
  const option = parseRollupTypeOption(target);

  return rollupResultType(
    {
      show_as: option?.show_as ?? RollupDisplayMode.Calculated,
      calculation_type: option?.calculation_type ?? CalculationType.Count,
    },
    resolvedRollupSourceType(target)
  );
}

/** The parts of a property that decide what its cells mean. */
function storedField(id: string, field: YDatabaseField): ColorRequestField {
  const options = toJson(field.get(YjsDatabaseKey.type_option)) as Record<string, unknown> | undefined;

  return { id, ty: fieldTypeOf(field), type_option: options ?? {} };
}

/** Those of the properties `ids` that are there. */
export function pickFields(ids: readonly string[], fields: YDatabaseFields): [string, YDatabaseField][] {
  return ids.flatMap((id) => {
    const field = fields.get(id);

    return field ? [[id, field]] : [];
  });
}

/**
 * A cell as it is stored, but with the value that the app reads from it and shows. Reading can take more
 * than one entry, and the server only sees this.
 */
function storedCell(cell: YDatabaseCell, field: YDatabaseField): unknown {
  const { storedType, targetType } = getCellFieldTypeContext(cell, field);

  // The property had another type when this was written. Reading it as a checklist makes new ids every time.
  if (storedType !== targetType && targetType !== FieldType.Checklist) {
    return { field_type: targetType, data: toJson(parseYDatabaseCellToCell(cell, field).data) };
  }

  const stored = toJson(cell) as Record<string, unknown>;
  const { data } =
    targetType === FieldType.Number
      ? parseYDatabaseCellToCell(cell, field)
      : parseYDatabaseCommonCellToCell(cell, targetType);

  // Notes of the app about the tags in `data`.
  delete stored._ms_base;
  delete stored._ms_data;

  return {
    ...stored,
    // Older versions of the app have the type of the data in an entry that only the app reads.
    ...(stored.source_field_type === undefined ? {} : { field_type: storedType, source_field_type: undefined }),
    ...(data === undefined ? {} : { data: toJson(data) }),
  };
}

/**
 * What `fields` show of a row. Every edit of a row changes when it was edited, so that is only part of it
 * if one of them shows it.
 */
export function storedRow(
  id: string,
  row: YDatabaseRow,
  fields: Iterable<readonly [string, YDatabaseField]>
): ColorRequestRow {
  const cells = row.get(YjsDatabaseKey.cells);
  const stored: ColorRequestRow = { id, cells: {} };

  for (const [fieldId, field] of fields) {
    const cell = cells?.get(fieldId);
    const key = ROW_KEYS.get(fieldTypeOf(field));
    const value: unknown = key && row.get(key as YjsDatabaseKey.created_at);

    if (cell) stored.cells[fieldId] = storedCell(cell, field);
    if (key && value !== undefined && value !== null) stored[key] = value;
  }

  return stored;
}

/** The layout of a view, and its settings that this version does not know. */
function describedView(view: YDatabaseView): ColorRequestView['view'] {
  return { ...unknownViewSettings(view), [YjsDatabaseKey.layout]: Number(view.get(YjsDatabaseKey.layout)) };
}

/** The properties that the settings of a view name anywhere, which may be too many, but never too few. */
export function namedFieldIds(view: YDatabaseView, fields: YDatabaseFields): string[] {
  const text = stringifyStored(unknownViewSettings(view));

  // An id is escaped like all the text around it.
  return [...fields.keys()].filter((id) => text.includes(JSON.stringify(id).slice(1, -1)));
}

/**
 * The property that a rollup collects, as far as it is known. One that is computed itself is described as
 * a property of the type of its values. `valueType` is that type if only related databases can tell it.
 */
function collectedField(rollup: YDatabaseField, valueType: FieldType | undefined): ColorRequestField | undefined {
  const target = resolvedRollupTarget(rollup);
  const id = parseRollupTypeOption(rollup)?.target_field_id;

  if (!target || !id) return undefined;
  const type = fieldTypeOf(target);

  if (!isComputedType(type)) return storedField(id, target);
  const ty = collectedValueType(target) ?? valueType;

  if (ty === undefined) return undefined;
  const isFormattedNumber = type === FieldType.Formula && ty === FieldType.Number;

  return { id, ty, type_option: isFormattedNumber ? { [ty]: { format: parseFormulaTypeOption(target).format } } : {} };
}

/** What only the client knows about the rollups and formulas among the properties `ids`, as far as it does. */
export function computedFieldParts(
  ids: readonly string[],
  fields: YDatabaseFields,
  valueTypes = NONE_KNOWN
): Pick<ColorRequestView, 'rollup_targets' | 'formula_types'> {
  const ofType = (type: FieldType) => pickFields(ids, fields).filter(([, field]) => fieldTypeOf(field) === type);
  const targets = ofType(FieldType.Rollup).flatMap(([id, field]) => {
    const target = collectedField(field, valueTypes.get(id));

    return target ? [[id, target] as const] : [];
  });
  const types = ofType(FieldType.Formula).flatMap(([id, field]) => {
    const type = formulaValueType(field) ?? valueTypes.get(id);

    return type === undefined ? [] : [[id, type] as const];
  });

  return {
    ...(targets.length > 0 ? { rollup_targets: Object.fromEntries(targets) } : {}),
    ...(types.length > 0 ? { formula_types: Object.fromEntries(types) } : {}),
  };
}

/** What the colors of the rows of a view depend on. `ids` are the properties that its settings name. */
export function colorsQuestion(
  view: YDatabaseView,
  ids: readonly string[],
  fields: YDatabaseFields,
  valueTypes = NONE_KNOWN
): ColorRequestView {
  return {
    view: describedView(view),
    fields: ids.map((id) => storedField(id, fields.get(id))),
    ...computedFieldParts(ids, fields, valueTypes),
  };
}

/** What the color settings of a view depend on: all properties, but only the settings of rollups. */
export function settingsQuestion(
  view: YDatabaseView,
  fields: YDatabaseFields,
  valueTypes = NONE_KNOWN
): ColorRequestView {
  const ids = [...fields.keys()];
  const question = colorsQuestion(view, ids, fields, valueTypes);

  return {
    ...question,
    fields: question.fields.map((field) => (field.ty === FieldType.Rollup ? field : { ...field, type_option: {} })),
  };
}
