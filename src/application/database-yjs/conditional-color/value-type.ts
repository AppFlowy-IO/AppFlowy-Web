/** Finds out what rollups and formulas give if only related databases can tell it. */
import { waitForDatabaseHydration } from '@/application/database-yjs/database.hydration';
import { FieldType } from '@/application/database-yjs/database.type';
import {
  collectFormulaExternalReferences,
  compileFormula,
  parseFormulaTypeOption,
  readFormulaSchema,
} from '@/application/database-yjs/fields/formula';
import { predicateFieldTypeForResult } from '@/application/database-yjs/formula/filter';
import { resolveFormulaPages } from '@/application/database-yjs/formula/related-pages';
import {
  openRelatedDatabase,
  RelatedLoaders,
  waitForRelatedDatabase,
} from '@/application/database-yjs/related-databases';
import { loadRollupTarget } from '@/application/database-yjs/rollup/target';
import { YDatabaseField, YDatabaseFields, YDoc, YjsDatabaseKey } from '@/application/types';
import { Log } from '@/utils/log';

import { fieldTypeOf, formulaValueType, isComputedType, pickFields } from './request-parts';
import { fieldsOf } from './view-parts';

interface LoadedType {
  /** Undefined if the property tells it without other databases, or as long as nobody can tell it. */
  type?: FieldType;
  /** The databases that it takes and that cannot be opened. */
  missing: string[];
  /** One of them is gone, or this person may not read it. */
  isUnreadable?: boolean;
}

const NOTHING: LoadedType = { missing: [] };

/** The type of what a formula returns that reads related pages. */
async function loadFormulaType(formula: YDatabaseField, loaders: RelatedLoaders): Promise<LoadedType> {
  const schema = readFormulaSchema((formula.parent as YDatabaseFields | null) ?? undefined);
  const references = collectFormulaExternalReferences(formula, schema);
  const missing: string[] = [];
  let isUnreadable = false;
  // Without pages, only the properties of the related databases are read.
  const context = await resolveFormulaPages(references, [], {
    getViewIdFromDatabaseId: async (databaseId) => databaseId,
    loadView: async (databaseId) => {
      const related = await openRelatedDatabase(databaseId, loaders);

      if (related.doc) {
        await waitForDatabaseHydration(related.doc);
      } else {
        missing.push(databaseId);
        isUnreadable ||= related.reason === 'source';
      }

      return related.doc;
    },
    computeRollup: async () => ({ value: '' }),
  });
  const id = formula.get(YjsDatabaseKey.id);
  const { formula: expression } = parseFormulaTypeOption(formula);
  const { resultType, relatedAccesses } = compileFormula(expression, schema, id, undefined, context);
  // Without one of the databases, the result can look like something else.
  const areKnown = [...(relatedAccesses?.keys() ?? [])].every((databaseId) => context.getRelatedSchema?.(databaseId));

  return areKnown ? { type: predicateFieldTypeForResult(resultType), missing } : { missing, isUnreadable };
}

/**
 * Loads the property that a rollup collects. If it takes related databases to tell what the values of the
 * rollup or formula are, this loads them as well. `fields` are the properties next to `field`.
 */
export async function loadValueType(
  field: YDatabaseField,
  fields: YDatabaseFields,
  loaders: RelatedLoaders
): Promise<LoadedType> {
  const formula = fieldTypeOf(field) === FieldType.Rollup ? await loadRollupTarget(field, fields, loaders) : field;

  if (!formula || fieldTypeOf(formula) !== FieldType.Formula || formulaValueType(formula) !== undefined) return NOTHING;
  return loadFormulaType(formula, loaders);
}

/**
 * The types of what the rollups and formulas of a database give, as far as only related databases can tell
 * them. They depend on properties that can change at any time, so whoever needs them loads them again after
 * every change, which takes no request while the databases are open.
 */
export class RelatedValueTypes {
  /** By the id of the rollup or formula. */
  readonly known = new Map<string, FieldType>();
  /** The rollups and formulas that nobody can tell it for, because a database is gone or may not be read. */
  readonly unreadable = new Set<string>();
  private readonly loads = new Map<string, unknown>();
  private readonly waits = new Map<string, () => void>();

  /** `onChange` hears when something else is known. */
  constructor(private readonly doc: YDoc, private readonly onChange: () => void) {}

  /** Looks at the rollups and formulas among the properties `ids`, and again as soon as a missing database is there. */
  async load(ids: readonly string[], loaders: RelatedLoaders): Promise<void> {
    const fields = fieldsOf(this.doc);

    if (!fields) return;
    const loads = pickFields(ids, fields).map(async ([id, field]) => {
      if (!isComputedType(fieldTypeOf(field))) return;
      const load = {};

      this.loads.set(id, load);
      const { type, missing, isUnreadable } = await loadValueType(field, fields, loaders).catch((error) => {
        Log.warn('[ConditionalColor] Nobody can tell what a property gives', error);
        return NOTHING;
      });

      // Another load has begun later, or nobody needs it any more.
      if (this.loads.get(id) !== load) return;
      this.waitFor(id, missing, loaders);
      this.note(id, type, Boolean(isUnreadable));
    });

    await Promise.all(loads);
  }

  /** Forgets nothing, but waits for nothing any more. */
  stop() {
    this.loads.clear();
    this.waits.forEach((stopWaiting) => stopWaiting());
    this.waits.clear();
  }

  private waitFor(id: string, databaseIds: readonly string[], loaders: RelatedLoaders) {
    const loadAgain = () => void this.load([id], loaders);
    const stops = databaseIds.map((databaseId) => waitForRelatedDatabase(databaseId, loaders, loadAgain, loadAgain));

    this.waits.get(id)?.();
    this.waits.set(id, () => stops.forEach((stop) => stop()));
  }

  private note(id: string, type: FieldType | undefined, isUnreadable: boolean) {
    if (type === this.known.get(id) && isUnreadable === this.unreadable.has(id)) return;
    if (type === undefined) this.known.delete(id);
    else this.known.set(id, type);
    if (isUnreadable) this.unreadable.add(id);
    else this.unreadable.delete(id);
    this.onChange();
  }
}
