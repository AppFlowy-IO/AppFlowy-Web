import { YDatabaseFields, YDatabaseFilter, YDatabaseFilters, YjsDatabaseKey as K } from '@/application/types';

import { FieldType } from '../database.type';
import { dateFilterContentForCondition, isRelativeDateComparison } from '../fields/date/relativeDate';
import { canWriteRelativeDateComparisons } from '../fields/date/relativeDateCompatibility';
import { RollupFilterMetadata } from '../fields/rollup/rollup.type';
import {
  filterPropertyType,
  parseVerificationFilter,
  rewrittenVerificationCondition,
  serializeVerificationFilter,
  VerificationFilterCondition,
} from '../fields/verification';
import { formulaPredicateFieldType, savedFormulaPredicateType } from '../formula/filter';
import {
  newRollupFilterMetadata,
  parseRollupFilterMetadata,
  rollupConfigurationMatches,
  rollupPredicateType,
} from '../rollup/filter';

export interface UpdateFilterParams {
  filterId: string;
  fieldId?: string;
  condition?: number;
  content?: string;
  transformContent?: (current: string) => string;
  rollupMetadata?: RollupFilterMetadata;
  rollupTargetFieldType?: FieldType;
  expectedRollupMetadata?: RollupFilterMetadata;
}

/** Patch one rule without flattening groups or replacing unrelated CRDT nodes. */
export function applyFilterUpdate(filters: YDatabaseFilters, fields: YDatabaseFields, params: UpdateFilterParams) {
  const visit = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node;
    const map = typeof (node as YDatabaseFilter).get === 'function' ? (node as YDatabaseFilter) : undefined;
    const obj = map ? undefined : (node as Record<string, unknown>);
    const get = (key: K) => (map ? map.get(key as K.id) : obj![key]);

    if (get(K.id) === params.filterId) {
      const fieldId = String(get(K.field_id));

      if (params.fieldId && fieldId !== params.fieldId) return node;
      const metadata = parseRollupFilterMetadata(get(K.rollup_meta));
      const field = fields.get(fieldId);

      if (!rollupConfigurationMatches(metadata, params.expectedRollupMetadata)) return node;
      if (
        params.expectedRollupMetadata &&
        field &&
        !rollupConfigurationMatches(newRollupFilterMetadata(field), params.expectedRollupMetadata)
      )
        return node;
      const updates: Record<string, unknown> = {};
      const type = field ? Number(field.get(K.type)) : Number(get(K.type));
      const predicateType =
        type === FieldType.Formula && field
          ? savedFormulaPredicateType(get(K.rollup_target_type)) ?? formulaPredicateFieldType(field, fields)
          : type === FieldType.Rollup
          ? rollupPredicateType(
              { rollupMetadata: metadata, rollupTargetFieldType: get(K.rollup_target_type) as FieldType },
              field
            )
          : type;
      const isDate = [FieldType.DateTime, FieldType.CreatedTime, FieldType.LastEditedTime].includes(predicateType);
      const allowRelativeComparisons = canWriteRelativeDateComparisons();
      // The property was a Verification when this rule was saved. An edit makes it a rule of the present
      // type, without the old content.
      const wasVerification =
        type !== FieldType.Verification && filterPropertyType(get(K.type), get(K.content)) === FieldType.Verification;
      const previousCondition = Number(get(K.condition));
      const previousContent = wasVerification ? '' : String(get(K.content) ?? '');

      // The input of another type may still save its text after the property became a Verification.
      if (type === FieldType.Verification && params.content !== undefined) return node;

      // Preserve new-format filters received from another client while rollout
      // authorization is absent, including during a transient discovery failure.
      if (isDate && !allowRelativeComparisons && isRelativeDateComparison(previousCondition, previousContent)) return node;

      if (params.condition !== undefined) {
        updates[K.condition] = params.condition;

        if (isDate) {
          const nextContent = dateFilterContentForCondition(
            previousCondition,
            params.condition,
            previousContent,
            allowRelativeComparisons
          );

          if (nextContent !== previousContent) updates[K.content] = nextContent;
        }
      }

      if (params.content !== undefined) updates[K.content] = params.content;
      if (params.transformContent) updates[K.content] = params.transformContent(previousContent);
      if (type === FieldType.Verification && (K.condition in updates || K.content in updates)) {
        const predicate = parseVerificationFilter(
          params.condition ?? rewrittenVerificationCondition(get(K.type), previousContent) ?? previousCondition,
          String(updates[K.content] ?? previousContent)
        );

        // Empty status has no expiration; selecting it clears the editor's date bounds.
        if (params.condition === VerificationFilterCondition.IsEmpty) {
          predicate.expiresAfterMicros = null;
          predicate.expiresBeforeMicros = null;
        }

        updates[K.condition] = predicate.condition;
        updates[K.content] = serializeVerificationFilter(predicate);
        updates[K.type] = type;
      } else if (wasVerification && (K.condition in updates || K.content in updates)) {
        updates[K.content] = updates[K.content] ?? previousContent;
        updates[K.type] = type;
      }

      if (params.rollupMetadata !== undefined) updates[K.rollup_meta] = { ...metadata, ...params.rollupMetadata };
      if (params.rollupTargetFieldType !== undefined) updates[K.rollup_target_type] = params.rollupTargetFieldType;
      const nextPredicateType =
        type === FieldType.Rollup
          ? rollupPredicateType(
              {
                rollupMetadata: params.rollupMetadata === undefined ? metadata : { ...metadata, ...params.rollupMetadata },
                rollupTargetFieldType: params.rollupTargetFieldType ?? (get(K.rollup_target_type) as FieldType),
              },
              field
            )
          : predicateType;

      // Recheck at the mutation boundary: an already-open editor can outlive a
      // capability refresh. Never synthesize a fixed timestamp as a fallback.
      if (
        !allowRelativeComparisons &&
        [FieldType.DateTime, FieldType.CreatedTime, FieldType.LastEditedTime].includes(nextPredicateType) &&
        isRelativeDateComparison(params.condition ?? previousCondition, updates[K.content] ?? previousContent)
      )
        return node;

      if (!map) return { ...obj, ...updates };
      Object.entries(updates).forEach(([key, value]) => map.set(key, value));
      return node;
    }

    const children = get(K.children);

    if (Array.isArray(children)) {
      const updated = children.map(visit);

      if (updated.some((child, i) => child !== children[i])) {
        if (!map) return { ...obj, [K.children]: updated };
        map.set(K.children, updated);
      }
    } else if (children && typeof (children as YDatabaseFilters).toArray === 'function') {
      patchArray(children as YDatabaseFilters);
    }

    return node;
  };

  const patchArray = (array: YDatabaseFilters) =>
    array.toArray().forEach((node, i) => {
      const updated = visit(node);

      if (updated !== node) {
        array.delete(i);
        array.insert(i, [updated as YDatabaseFilter]);
      }
    });

  patchArray(filters);
}

export function toggleFilterId(content: string, id: string, json = true, selected?: boolean) {
  let ids: string[] = [];

  if (json) {
    try {
      const parsed = JSON.parse(content || '[]');

      if (Array.isArray(parsed)) ids = parsed.filter((value): value is string => typeof value === 'string');
    } catch {
      /* Invalid legacy content starts as an empty selection. */
    }
  } else ids = content.split(',').filter(Boolean);
  const add = selected ?? !ids.includes(id);
  const next = add ? [...new Set([...ids, id])] : ids.filter((value) => value !== id);

  return json ? JSON.stringify(next) : next.join(',');
}
