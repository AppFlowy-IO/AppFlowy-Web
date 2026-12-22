import { fromBase64 } from 'lib0/buffer';
import { v4 as uuid } from 'uuid';
import * as Y from 'yjs';

import {
  blockData,
  blockViews,
  DATABASE_BLOCKS,
  documentBlocks,
  linkedViewSettings,
  parseArchive,
  remapReferences,
  templateJson,
} from '../creation/row-template-graph-data';

import { decodeTemplateDocumentSnapshot, encodeTemplateDocumentSnapshot } from './document';
import { blankTemplateBody } from './draft';
import { NESTED_REPEAT_PREFIX, VIEW_DEFAULT_PREFIX } from './metadata';

import type { TemplateDatabaseArchive } from '../creation/row-template-graph-types';
import type { DatabaseRowTemplate } from './types';

// Match Premium archive duplication in
// database_editor_row_template/duplicate.rs without allocating Cloud resources.
export function duplicateTemplateArchive(template: DatabaseRowTemplate, id: string, parentDatabaseId: string) {
  if (!template.embeddedDatabases.length) {
    return {
      documentData: template.documentData?.length ? template.documentData : blankTemplateBody(id),
      embeddedDatabases: [],
    };
  }

  const snapshot = decodeTemplateDocumentSnapshot(template.documentData);

  if (!snapshot) throw new Error('Template archive is incomplete');
  const ids = new Map<string, string>();
  const sources = template.embeddedDatabases.map((item) => {
    const archive = parseArchive(item.rawData, item.sourceDatabaseId);
    const linked = item.isLinked === true || archive.database_id === parentDatabaseId;

    if (!archive.views.some((view) => view.id === item.sourceViewId)) throw new Error('Missing template view');
    if (!ids.has(item.sourceViewId)) ids.set(item.sourceViewId, uuid());
    if (!linked && !ids.has(archive.database_id)) ids.set(archive.database_id, uuid());
    return { item, archive: linked ? linkedViewSettings(archive) : archive, linked };
  });

  const embeddedDatabases = sources.map(({ item, archive, linked }) => {
    if (linked && ids.has(archive.database_id)) throw new Error('Conflicting template database ownership');
    const remapped = remapReferences(templateJson(archive), ids) as unknown as TemplateDatabaseArchive;

    for (const view of remapped.views) view.id = ids.get(view.id) ?? view.id;
    remapNestedSettings(remapped, ids);

    return {
      ...item,
      sourceDatabaseId: remapped.database_id,
      sourceViewId: ids.get(item.sourceViewId)!,
      isLinked: linked ? true : item.isLinked,
      permissionSourceViewId: linked ? item.permissionSourceViewId ?? item.sourceViewId : undefined,
      rawData: JSON.stringify(remapped),
    };
  });

  const doc = new Y.Doc({ guid: id });

  try {
    Y.applyUpdate(doc, fromBase64(snapshot.encodedState));
    for (const block of documentBlocks(doc).values()) {
      if (!DATABASE_BLOCKS.has(String(block.get('ty')))) continue;
      const data = blockData(block);
      const views = blockViews(data).map((view) => ids.get(view) ?? view);

      block.set(
        'data',
        JSON.stringify({
          ...(remapReferences(data, ids) as typeof data),
          parent_id: id,
          view_ids: views,
          view_id: views[0],
        })
      );
    }

    return { documentData: encodeTemplateDocumentSnapshot(doc), embeddedDatabases };
  } finally {
    doc.destroy();
  }
}

function remapNestedSettings(archive: TemplateDatabaseArchive, ids: ReadonlyMap<string, string>) {
  // View defaults use composite keys, and each dormant rule is itself JSON.
  const meta = archive.row_templates_meta;

  if (!meta) return;

  for (const [key, value] of Object.entries(meta)) {
    if (key.startsWith(VIEW_DEFAULT_PREFIX)) {
      const view = ids.get(key.slice(VIEW_DEFAULT_PREFIX.length));

      if (view) {
        meta[VIEW_DEFAULT_PREFIX + view] = value;
        delete meta[key];
      }
    } else if (key.startsWith(NESTED_REPEAT_PREFIX) && typeof value === 'string') {
      meta[key] = JSON.stringify(remapReferences(templateJson(JSON.parse(value)), ids));
    }
  }
}
