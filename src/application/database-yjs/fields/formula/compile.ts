import { FieldType } from '@/application/database-yjs/database.type';
import { parseRollupTypeOption } from '@/application/database-yjs/fields/rollup/parse';

import { FormulaNode } from './ast';
import { FormulaRelatedContext, formulaTypeOfField } from './cell-values';
import { inferFormulaType } from './checker';
import { FormulaError, SourcePosition, unknownRelatedProperty } from './errors';
import { FORMULA_MAX_DEPTH } from './formula.type';
import { parseFormulaTypeOption } from './parse';
import { parseFormula } from './parser';
import { FormulaFieldSchema, formulaSchemaSignature, refreshFormulaSchema, resolveFormulaField } from './schema';
import { formulaScope, FormulaType, isListType, isPageType, relationPath, scopedPath } from './values';

export interface CompiledFormula {
  /** Parsed expression, or null when the source is blank or failed to parse. */
  ast: FormulaNode | null;
  /** Inferred result type; `any` when the formula is invalid. */
  resultType: FormulaType;
  error?: FormulaError;
  /** Related database ids and property names/ids needed by this expression, including nested formulas. */
  relatedAccesses?: Map<string, Set<string>>;
  /** Same accesses indexed by the receiver's path, for bounded row loading. */
  relatedPaths?: Map<string, Set<string>>;
}

interface CachedCompilation {
  result: CompiledFormula;
  /** Validate cached types against exactly the target schemas used for this compilation. */
  relatedSignatures?: Map<string, string | undefined>;
  /** Transitive formula references, excluding this expression's own field. */
  dependencies: Set<string>;
  /** Longest downstream chain, not including this expression's own field. */
  depth: number;
  /** Cycle/depth failures depend on the caller and cannot enter the shared cache. */
  contextualError?: boolean;
}

const cache = new Map<string, CachedCompilation>();
const CACHE_LIMIT = 500;

function remember(key: string, value: CachedCompilation): CachedCompilation {
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;

    if (oldest !== undefined) cache.delete(oldest);
  }

  cache.set(key, value);
  return value;
}

function compilationError(error: unknown, position?: SourcePosition): FormulaError {
  if (error instanceof FormulaError) return error;
  return new FormulaError(error instanceof RangeError ? 'Formula is too complex' : String(error), position);
}

/** Cached formulas describe paths relative to their own row. */
function prefixPagePaths(type: FormulaType, prefix: string): FormulaType {
  if (isListType(type)) return { list: prefixPagePaths(type.list, prefix) };
  if (!isPageType(type)) return type;
  return { page: type.page.map(({ databaseId, path }) => ({ databaseId, path: scopedPath(prefix, path) })) };
}

function fieldType(entry: FormulaFieldSchema, parent = ''): FormulaType {
  const type = formulaTypeOfField(entry);

  return entry.type === FieldType.Relation ? prefixPagePaths(type, relationPath(parent, entry.id)) : type;
}

/**
 * Parses and type-checks an expression against the database schema.
 * `visiting` carries the formula fields being compiled so a formula that
 * references itself (directly or through other formulas) is reported instead
 * of recursing forever; the chain is also capped at FORMULA_MAX_DEPTH.
 */
export function compileFormula(
  expression: string,
  sourceSchema: FormulaFieldSchema[],
  fieldId?: string,
  visiting: ReadonlySet<string> = new Set(),
  context: FormulaRelatedContext = {}
): CompiledFormula {
  const relatedSchemas = new Map<string, FormulaFieldSchema[] | undefined>();
  const relatedChain = new Set<string>();
  const relatedSchema = (databaseId: string) => {
    if (!relatedSchemas.has(databaseId)) {
      const target = context.getRelatedSchema?.(databaseId);

      relatedSchemas.set(databaseId, target && refreshFormulaSchema(target));
    }

    return relatedSchemas.get(databaseId);
  };

  const relatedSignature = (databaseId: string) => {
    const target = relatedSchema(databaseId);

    return target && formulaSchemaSignature(target);
  };

  // Keep shared results for this whole pass even when a wide graph evicts
  // entries from the bounded cross-call cache.
  const memo = new Map<string, CachedCompilation>();
  const compile = (
    source: string,
    ownerId: string | undefined,
    ancestors: ReadonlySet<string>,
    schema: FormulaFieldSchema[]
  ): CachedCompilation => {
    const key = JSON.stringify([formulaSchemaSignature(schema), ownerId, source]);
    const chain = new Set(ancestors);

    if (ownerId) chain.add(ownerId);
    const cached = memo.get(key) ?? cache.get(key);

    if (
      cached &&
      (!cached.relatedSignatures ||
        Array.from(cached.relatedSignatures).every(([id, signature]) => relatedSignature(id) === signature))
    ) {
      const cycle = Array.from(cached.dependencies).find((id) => chain.has(id));
      let error: FormulaError | undefined;

      if (cycle) {
        error = new FormulaError(
          `Property "${resolveFormulaField(schema, cycle)?.name ?? cycle}" would reference itself`,
          cached.result.ast?.position
        );
      } else if (chain.size + cached.depth > FORMULA_MAX_DEPTH) {
        error = new FormulaError(
          `Formulas can only reference each other ${FORMULA_MAX_DEPTH} levels deep`,
          cached.result.ast?.position
        );
      }

      if (error) {
        return { ...cached, result: { ...cached.result, resultType: 'any', error }, contextualError: true };
      }

      memo.set(key, cached);
      return cached;
    }

    const dependencies = new Set<string>();
    const relatedAccesses = new Map<string, Set<string>>();
    const relatedPaths = new Map<string, Set<string>>();
    const recordAccess = (index: Map<string, Set<string>>, key: string, ref: string) => {
      const refs = index.get(key) ?? new Set<string>();

      refs.add(ref);
      index.set(key, refs);
    };

    let depth = 0;
    let contextualError = false;
    const finish = (result: CompiledFormula): CachedCompilation => {
      const compiled: CachedCompilation = { result, dependencies, depth, contextualError };

      if (relatedAccesses.size) {
        result.relatedAccesses = relatedAccesses;
        result.relatedPaths = relatedPaths;
        compiled.relatedSignatures = new Map(Array.from(relatedAccesses.keys(), (id) => [id, relatedSignature(id)]));
      }

      // The same recursive relation can be reached along many paths in this
      // pass. Reuse its guarded type here without retaining it for other roots.
      if (!contextualError || !result.error) memo.set(key, compiled);
      if (!contextualError) remember(key, compiled);

      return compiled;
    };

    if (source === '') return finish({ ast: null, resultType: 'empty' });
    let ast: FormulaNode;

    try {
      ast = parseFormula(source);
    } catch (error) {
      return finish({ ast: null, resultType: 'any', error: compilationError(error) });
    }

    const includeAccesses = (nested: CachedCompilation, prefix = '') => {
      contextualError ||= Boolean(nested.contextualError);
      nested.result.relatedAccesses?.forEach((refs, id) =>
        refs.forEach((ref) => recordAccess(relatedAccesses, id, ref))
      );
      nested.result.relatedPaths?.forEach((refs, path) =>
        refs.forEach((ref) => recordAccess(relatedPaths, scopedPath(prefix, path), ref))
      );
    };

    const getPagePropType = (databaseId: string, ref: string, position: SourcePosition, path: string): FormulaType => {
      recordAccess(relatedAccesses, databaseId, ref);
      recordAccess(relatedPaths, path, ref);
      const target = relatedSchema(databaseId);

      if (!target) return 'any';
      const entry = resolveFormulaField(target, ref);

      if (!entry) throw unknownRelatedProperty(ref, position);
      if (entry.type !== FieldType.Formula) return fieldType(entry, path);
      const id = formulaScope(databaseId, entry.id);

      // A relation can point back to the same field on another row. Only
      // evaluation knows whether the actual row graph contains a cycle.
      if (relatedChain.has(id) || relatedChain.size >= FORMULA_MAX_DEPTH) {
        contextualError = true;
        return 'any';
      }

      relatedChain.add(id);
      try {
        const nested = compile(parseFormulaTypeOption(entry.field).formula.trim(), entry.id, new Set(), target);

        includeAccesses(nested, id);
        if (nested.result.error) {
          throw new FormulaError(
            {
              key: 'grid.formula.related.invalidFormula',
              message: `Property "${entry.name}" of the related page has an invalid formula: ${nested.result.error.message}`,
              args: { name: entry.name, reason: nested.result.error.message },
              cause: nested.result.error.issue,
            },
            position
          );
        }

        return prefixPagePaths(nested.result.resultType, id);
      } finally {
        relatedChain.delete(id);
      }
    };

    const getPropType = (ref: string, position: SourcePosition): FormulaType => {
      const entry = resolveFormulaField(schema, ref);

      if (!entry) throw new FormulaError(`Unknown property "${ref}"`, position, ref);
      if (entry.type === FieldType.Rollup) {
        const relationId = parseRollupTypeOption(entry.field)?.relation_field_id;

        if (relationId && resolveFormulaField(schema, relationId)?.id !== relationId) {
          throw new FormulaError(
            `Property "${entry.name}" uses a missing relation property "${relationId}"`,
            position,
            relationId
          );
        }
      }

      if (entry.type !== FieldType.Formula) return fieldType(entry);
      if (chain.has(entry.id)) {
        contextualError = true;
        throw new FormulaError(`Property "${entry.name}" would reference itself`, position);
      }

      if (chain.size >= FORMULA_MAX_DEPTH) {
        contextualError = true;
        throw new FormulaError(`Formulas can only reference each other ${FORMULA_MAX_DEPTH} levels deep`, position);
      }

      const nested = compile(parseFormulaTypeOption(entry.field).formula.trim(), entry.id, chain, schema);

      includeAccesses(nested);
      dependencies.add(entry.id);
      nested.dependencies.forEach((id) => dependencies.add(id));
      depth = Math.max(depth, 1 + nested.depth);
      if (nested.result.error) {
        throw new FormulaError(
          {
            key: 'grid.formula.dependency.invalidFormula',
            message: `Property "${entry.name}" has an invalid formula: ${nested.result.error.message}`,
            args: { name: entry.name, reason: nested.result.error.message },
            cause: nested.result.error.issue,
          },
          position,
          nested.result.error.missingPropertyRef
        );
      }

      return nested.result.resultType;
    };

    try {
      return finish({ ast, resultType: inferFormulaType(ast, { getPropType, getPagePropType }) });
    } catch (error) {
      return finish({ ast, resultType: 'any', error: compilationError(error, ast.position) });
    }
  };

  return compile(expression.trim(), fieldId, visiting, refreshFormulaSchema(sourceSchema)).result;
}

/** Test hook. */
export function clearFormulaCompileCache() {
  cache.clear();
}
