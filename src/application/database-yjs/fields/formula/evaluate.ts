import { FieldType } from '@/application/database-yjs/database.type';
import { YDatabaseField, YDatabaseRow } from '@/application/types';

import { FormulaEvaluationBudget } from './budget';
import { PENDING, readFieldFormulaValue, ReadFieldValueContext } from './cell-values';
import { compileFormula } from './compile';
import { FormulaError, SourcePosition, unknownRelatedProperty } from './errors';
import { evaluateFormula } from './evaluator';
import { formatFormulaText, FormulaFormatOptions } from './format';
import { FORMULA_MAX_DEPTH, FormulaCellResult } from './formula.type';
import { parseFormulaTypeOption } from './parse';
import { withFormulaResultCache } from './result-cache';
import { FormulaFieldSchema, refreshFormulaSchema, resolveFormulaField } from './schema';
import { EMPTY, FormulaPage, FormulaTextValue, FormulaValue } from './values';

export interface EvaluateFormulaCellOptions extends ReadFieldValueContext {
  schema: FormulaFieldSchema[];
  /** The formula field being evaluated (its type option holds the expression and formats). */
  field: YDatabaseField;
  fieldId: string;
  row: YDatabaseRow;
  rowId: string;
  now?: () => number;
  format?: FormulaFormatOptions;
  /** Formula fields already on the evaluation stack (cycle guard). */
  visiting?: ReadonlySet<string>;
}

/** Per top-level evaluation, shared by nested formulas and all related rows. */
class EvaluationSession {
  readonly budget = new FormulaEvaluationBudget();
  readonly relatedChain = new Set<string>();
  readonly relatedValues = new Map<YDatabaseRow, Map<string, FormulaValue>>();
  readonly schemas = new Map<string, FormulaFieldSchema[]>();
}

function describeError(error: unknown): string {
  if (error instanceof FormulaError) return error.displayMessage;
  return error instanceof Error ? error.message : 'Formula failed';
}

function withRaw(
  value: FormulaValue,
  resultType: FormulaCellResult['resultType'],
  display: FormulaTextValue
): FormulaCellResult {
  const result: FormulaCellResult = { value, resultType, text: display.value };

  if (display.runs) result.runs = display.runs;

  switch (value.type) {
    case 'number':
      result.rawNumeric = value.value;
      break;
    case 'boolean':
      result.rawBoolean = value.value;
      break;
    case 'date':
      result.rawDate = {
        start: Math.floor(value.value.start / 1000),
        end: value.value.end === undefined ? undefined : Math.floor(value.value.end / 1000),
        includeTime: value.value.includeTime,
      };
      break;
    default:
      break;
  }

  return result;
}

/**
 * Evaluates one formula cell synchronously from the row and its related snapshots.
 * Never throws: parse, type and runtime failures come back as `error`.
 */
export function evaluateFormulaCell(options: EvaluateFormulaCellOptions): FormulaCellResult {
  const current = refreshEvaluationSchema(options);

  return withFormulaResultCache(current, (values) =>
    evaluateFormulaCellWithCache(current, values, new EvaluationSession())
  );
}

function refreshEvaluationSchema<T extends EvaluateFormulaCellOptions>(options: T): T {
  const schema = refreshFormulaSchema(options.schema);
  const field = schema.find((entry) => entry.id === options.fieldId)?.field ?? options.field;

  return { ...options, schema, field };
}

function evaluateFormulaCellWithCache(
  options: EvaluateFormulaCellOptions,
  values: Map<string, FormulaValue>,
  session: EvaluationSession
): FormulaCellResult {
  const typeOption = parseFormulaTypeOption(options.field);

  return evaluateFormulaExpressionWithCache(
    {
      ...options,
      expression: typeOption.formula,
      format: { numberFormat: typeOption.format, ...options.format },
    },
    values,
    session
  );
}

export interface EvaluateFormulaExpressionOptions extends EvaluateFormulaCellOptions {
  /** Storage-form expression to evaluate instead of the field's saved one (editor previews). */
  expression: string;
}

/** Evaluates an arbitrary expression as if it were `field`'s formula (used for live previews). */
export function evaluateFormulaExpression(options: EvaluateFormulaExpressionOptions): FormulaCellResult {
  return evaluateFormulaExpressionWithCache(refreshEvaluationSchema(options), new Map(), new EvaluationSession());
}

/** Share raw property values only within this synchronous evaluation of one row. */
function evaluateFormulaExpressionWithCache(
  options: EvaluateFormulaExpressionOptions,
  values: Map<string, FormulaValue>,
  session: EvaluationSession
): FormulaCellResult {
  const { schema, fieldId, row, rowId, now, expression } = options;
  const formatOptions: FormulaFormatOptions = { ...options.format };
  const compiled = compileFormula(expression, schema, fieldId, options.visiting, options);

  if (compiled.error) {
    return {
      value: EMPTY,
      resultType: 'any',
      text: '',
      error: compiled.error.displayMessage,
      issue: compiled.error.issue,
      missingPropertyRef: compiled.error.missingPropertyRef,
    };
  }

  if (!compiled.ast) return { value: EMPTY, resultType: 'empty', text: '' };

  const visiting = new Set(options.visiting);

  visiting.add(fieldId);

  // A title predicate may skip the subsequent page.prop() altogether. During
  // hydration an unknown title must not silently exclude that row from a sum.
  const requirePageTitles = (value: FormulaValue): FormulaValue => {
    if (compiled.relatedAccesses && value.type === 'list') {
      for (const page of value.items) {
        if (
          page.type === 'page' &&
          !page.value &&
          compiled.relatedAccesses.has(page.databaseId) &&
          options.getRelatedRow?.(page.databaseId, page.rowId) === undefined
        ) {
          throw PENDING;
        }
      }
    }

    return value;
  };

  const getProp = (ref: string, position: SourcePosition): FormulaValue => {
    const entry = resolveFormulaField(schema, ref);

    if (!entry) throw new FormulaError(`Unknown property "${ref}"`, position, ref);
    if (entry.type !== FieldType.Formula) {
      const value = values.get(entry.id) ?? requirePageTitles(readFieldFormulaValue(entry, row, options));

      values.set(entry.id, value);
      return value;
    }

    if (visiting.has(entry.id)) throw new FormulaError(`Property "${entry.name}" would reference itself`, position);
    if (visiting.size >= FORMULA_MAX_DEPTH) {
      throw new FormulaError(`Formulas can only reference each other ${FORMULA_MAX_DEPTH} levels deep`, position);
    }

    const cached = values.get(entry.id);

    if (cached !== undefined) return cached;
    const nested = evaluateFormulaCellWithCache(
      {
        ...options,
        field: entry.field,
        fieldId: entry.id,
        visiting,
        format: undefined,
      },
      values,
      session
    );

    if (nested.pending) throw PENDING;
    if (nested.error) {
      throw new FormulaError(
        {
          key: 'grid.formula.dependency.propertyError',
          message: `Property "${entry.name}" has an error: ${nested.error}`,
          args: { name: entry.name, reason: nested.error },
          cause: nested.issue,
        },
        position,
        nested.missingPropertyRef
      );
    }

    values.set(entry.id, requirePageTitles(nested.value));
    return nested.value;
  };

  const getPageProp = (page: FormulaPage, ref: string, position: SourcePosition) =>
    requirePageTitles(readRelatedProperty(session, options, page, ref, position));

  try {
    const value = evaluateFormula(compiled.ast, { getProp, getPageProp, now, rowId, budget: session.budget });

    return withRaw(value, compiled.resultType, formatFormulaText(value, formatOptions));
  } catch (error) {
    if (error === PENDING) return { value: EMPTY, resultType: compiled.resultType, text: '', pending: true };
    return {
      value: EMPTY,
      resultType: compiled.resultType,
      text: '',
      error: describeError(error),
      issue: error instanceof FormulaError ? error.issue : undefined,
      missingPropertyRef: error instanceof FormulaError ? error.missingPropertyRef : undefined,
    };
  }
}

/** Resolve a property in its own row and schema, with a separate cache and rollup lookup. */
function readRelatedProperty(
  session: EvaluationSession,
  options: EvaluateFormulaCellOptions,
  page: FormulaPage,
  ref: string,
  position: SourcePosition
): FormulaValue {
  const { databaseId, rowId: targetId } = page;
  const targetRow = options.getRelatedRow?.(databaseId, targetId);

  if (targetRow === null) return EMPTY;
  if (!targetRow) throw PENDING;
  let target = session.schemas.get(databaseId);

  if (!target) {
    const snapshot = options.getRelatedSchema?.(databaseId);

    if (!snapshot) throw PENDING;
    target = refreshFormulaSchema(snapshot);
    session.schemas.set(databaseId, target);
  }

  const entry = resolveFormulaField(target, ref);

  if (!entry) throw unknownRelatedProperty(ref, position);
  let cache = session.relatedValues.get(targetRow);

  if (!cache) {
    cache = new Map();
    session.relatedValues.set(targetRow, cache);
  }

  const cached = cache.get(entry.id);

  if (cached) return cached;
  const getRollupValue = (id: string) => {
    const result = options.getRelatedRollupValue?.(databaseId, targetId, id);

    if (result === undefined) throw PENDING;
    if (result.error) throw new FormulaError(result.error, position);
    return result;
  };

  if (entry.type !== FieldType.Formula) {
    const value = readFieldFormulaValue(entry, targetRow, { ...options, getRollupValue });

    cache.set(entry.id, value);
    return value;
  }

  const key = JSON.stringify([databaseId, targetId, entry.id]);

  if (session.relatedChain.has(key)) {
    throw new FormulaError(
      {
        key: 'grid.formula.related.circular',
        message: `Property "${entry.name}" of a related page would reference itself`,
        args: { name: entry.name },
      },
      position
    );
  }

  if (session.relatedChain.size >= FORMULA_MAX_DEPTH) {
    throw new FormulaError(
      {
        key: 'grid.formula.related.depth',
        message: `Relations can only be followed ${FORMULA_MAX_DEPTH} levels deep`,
        args: { depth: FORMULA_MAX_DEPTH },
      },
      position
    );
  }

  session.relatedChain.add(key);
  try {
    const nested = evaluateFormulaCellWithCache(
      {
        ...options,
        field: entry.field,
        fieldId: entry.id,
        schema: target,
        row: targetRow,
        rowId: targetId,
        getRollupValue,
        visiting: undefined,
        format: undefined,
      },
      cache,
      session
    );

    if (nested.pending) throw PENDING;
    if (nested.error) {
      throw new FormulaError(
        {
          key: 'grid.formula.related.propertyError',
          message: `Property "${entry.name}" of a related page has an error: ${nested.error}`,
          args: { name: entry.name, reason: nested.error },
          cause: nested.issue,
        },
        position
      );
    }

    cache.set(entry.id, nested.value);
    return nested.value;
  } finally {
    session.relatedChain.delete(key);
  }
}
