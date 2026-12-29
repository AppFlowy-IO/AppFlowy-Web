import type { ServerSourceBlock, SourceLocation } from './server-contract';
import type { PageSnapshot, SourceBlock } from './types';

/** Identify the actual evidence location, not an alias ID or a truncated preview. */
function locationKey(location: SourceLocation): string {
  switch (location.kind) {
    case 'document':
      return JSON.stringify(['document', location.pageId, location.revision, location.blockId, location.propertyId]);
    case 'code':
      return JSON.stringify(['code', location.pageId, location.revision, location.blockId, location.startLine, location.endLine]);
    case 'database_cell':
      return JSON.stringify(['database_cell', location.pageId, location.databaseId, location.rowId, location.fieldId, location.revision]);
    case 'attachment':
      return JSON.stringify(['attachment', location.pageId, location.assetId, location.revision, location.page, location.region]);
    case 'media':
      return JSON.stringify(['media', location.pageId, location.assetId, location.revision, location.region, location.timeRangeMs]);
    case 'web':
      return JSON.stringify(['web', location.url, location.retrievedAt, location.quote]);
  }
}

/** A snapshot can expose several citation IDs for one block or other evidence location. */
export function sourceIdentities(snapshot: PageSnapshot): ReadonlyMap<string, string> {
  const identities = new Map<string, string>();
  const source = snapshot.serverSource;
  const revisions = new Map(source?.sources?.map((page) => [page.pageId, page.revision]));
  const documentKey = (pageId: string, blockId: string | null, propertyId: string | null = null) =>
    locationKey({ kind: 'document', pageId, revision: revisions.get(pageId) ?? snapshot.revision, blockId, propertyId });

  identities.set(snapshot.pageId, documentKey(snapshot.pageId, null));
  for (const page of source?.sources ?? []) identities.set(page.pageId, documentKey(page.pageId, null));
  const visit = (blocks: SourceBlock[]) => {
    for (const block of blocks) {
      identities.set(block.id, documentKey(block.pageId ?? snapshot.pageId, block.id));
      visit(block.children);
    }
  };

  visit(snapshot.blocks);
  for (const property of snapshot.properties) identities.set(property.id, documentKey(snapshot.pageId, null, property.id));
  const visitServer = (blocks: ServerSourceBlock[]) => {
    for (const block of blocks) {
      const key = documentKey(block.pageId, block.id);

      identities.set(block.id, key);
      for (const id of block.sourceIds) identities.set(id, key);
      visitServer(block.children);
    }
  };

  visitServer(source?.blocks ?? []);
  // The reference preserves finer locations (cell, page, code range, media region).
  for (const [id, reference] of Object.entries(source?.references ?? {})) {
    identities.set(id, locationKey(reference.location));
  }

  return identities;
}

/** Number first appearances across the complete document/map/deck, never the visible subset. */
export function numberSourceIds(ids: Iterable<string>, identities?: ReadonlyMap<string, string>): ReadonlyMap<string, number> {
  const numbers = new Map<string, number>();
  const locations = new Map<string, number>();

  for (const id of ids) {
    if (numbers.has(id)) continue;
    const key = identities?.get(id) ?? JSON.stringify(['unresolved', id]);
    const number = locations.get(key) ?? locations.size + 1;

    locations.set(key, number);
    numbers.set(id, number);
  }

  return numbers;
}

/** Show one badge per source even when a node/slide repeats its ID or uses multiple aliases. */
export function uniqueNumberedSources(ids: string[], numbers: ReadonlyMap<string, number | { number: number }>): string[] {
  const seen = new Set<number>();

  return ids.filter((id) => {
    const entry = numbers.get(id);
    const number = typeof entry === 'number' ? entry : entry?.number;

    if (number === undefined || seen.has(number)) return false;
    seen.add(number);
    return true;
  });
}
