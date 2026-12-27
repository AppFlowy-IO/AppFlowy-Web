/** Loads the property that a rollup collects, for whoever needs it before a cell of the rollup was read. */
import { waitForDatabaseHydration } from '@/application/database-yjs/database.hydration';
import { parseRelationTypeOption } from '@/application/database-yjs/fields/relation/parse';
import { parseRollupTypeOption } from '@/application/database-yjs/fields/rollup/parse';
import { openRelatedDatabase, RelatedLoaders } from '@/application/database-yjs/related-databases';
import { rememberRollupTarget, resolvedRollupTarget } from '@/application/database-yjs/rollup/filter';
import { YDatabaseField, YDatabaseFields, YjsDatabaseKey } from '@/application/types';

/**
 * Undefined if the rollup has no property to collect, or if this person cannot open the related database.
 * `fields` are the properties of the database that the rollup is in.
 */
export async function loadRollupTarget(
  rollup: YDatabaseField,
  fields: YDatabaseFields,
  loaders: RelatedLoaders
): Promise<YDatabaseField | undefined> {
  const known = resolvedRollupTarget(rollup);

  if (known) return known;
  const option = parseRollupTypeOption(rollup);
  const relation = option && fields.get(option.relation_field_id);
  const databaseId = relation && parseRelationTypeOption(relation)?.database_id;

  if (!databaseId || !option.target_field_id) return undefined;
  const { doc } = await openRelatedDatabase(databaseId, loaders);
  const database = doc && (await waitForDatabaseHydration(doc));
  const target = database?.get(YjsDatabaseKey.fields)?.get(option.target_field_id);

  if (target) rememberRollupTarget(rollup, target);
  return target;
}
