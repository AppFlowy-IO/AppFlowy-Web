import { v4 as uuidv4 } from 'uuid';
import * as Y from 'yjs';

import { captureAtomicCreationOwner } from '@/application/atomic-creation/owner';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { postRowCreation } from '@/application/services/js-services/http/atomic-row-creation-api';
import { YDatabase, YDoc, YjsDatabaseKey } from '@/application/types';

import type { DatabaseContextState } from '../context';
import { prepareTemplateRowGraph } from '../creation/row-template-graph';
import { DATABASE_BLOCKS, documentBlocks } from '../creation/row-template-graph-data';
import type { ClaimCompoundCreationRequest, CompoundFolderView } from '../creation/row-template-graph-types';
import { ORIGINAL_DATABASE_RESTORE_ID } from '../creation/source-readiness';
import { submitTemplateCompound, TemplatePageCommand } from '../creation/submit-template-row';
import { initialDatabaseRow } from '../row';

import type { DatabaseRowTemplate } from './types';

interface CopyContext {
  database: YDatabase;
  context: DatabaseContextState;
  source: Y.Doc;
  workspaceId: string;
  rowId: string;
  documentId: string;
  template: DatabaseRowTemplate;
  created: Set<string>;
  assertCurrent: () => void;
  assertWritable: () => void;
  firstBody: boolean;
}

// Apply owns only the descendants. The destination Row and Document must
// never be submitted as new collabs or included in rollback.
export function templatePageCommands(
  manifest: ClaimCompoundCreationRequest,
  parent: string,
  rowOwners: Map<string, string>
) {
  const roots = manifest.views.filter((view) => view.parent_view_id === parent && view.view_id !== parent);
  const pages: TemplatePageCommand[] = [];
  const claimed = new Set<string>([parent, manifest.target.row_id]);
  const byParent = new Map<string, CompoundFolderView[]>();
  const addChild = (parentId: string, child: CompoundFolderView) => {
    const list = byParent.get(parentId) ?? [];

    list.push(child);
    byParent.set(parentId, list);
  };

  for (const view of manifest.views) {
    if (view.view_id === parent) continue;
    addChild(view.content.kind === 'row_document' ? view.content.database_id : view.parent_view_id, view);
  }

  for (const root of roots) {
    const ids = new Set<string>();
    const views = [root];

    for (const item of views) {
      if (claimed.has(item.view_id)) throw new Error('Repeated template view ownership');
      claimed.add(item.view_id);
      ids.add(item.view_id);
      views.push(...(byParent.get(item.view_id) ?? []));
      if (item.content.kind === 'database_container') {
        const databaseId = item.content.database_id;

        ids.add(databaseId);
        views.push(...(byParent.get(databaseId) ?? []));
      }
    }

    const objects = manifest.objects.filter((item) => ids.has(rowOwners.get(item.object_id) ?? item.object_id));

    for (const object of objects) claimed.add(object.object_id);
    const extensions = manifest.database_extensions
      .map((extension) => ({
        ...extension,
        views: extension.views.filter((view) => ids.has(view.view.id)),
      }))
      .filter((extension) => extension.views.length > 0);

    pages.push({
      request_id: uuidv4(),
      target: { kind: 'page', parent_view_id: parent, view_id: root.view_id, position: { kind: 'end' } },
      views,
      objects,
      database_extensions: extensions,
    });
  }

  if (
    !pages.length ||
    manifest.views.some((item) => !claimed.has(item.view_id)) ||
    manifest.objects.some((item) => !claimed.has(item.object_id))
  )
    throw new Error('Incomplete template graph');
  return pages;
}

interface LinkedReceipt {
  request_id: string;
  outcome: string;
  result: {
    view_id: string;
    database_id: string;
    database_restore_id: string;
    view_ids: string[];
    update_batch_id: string;
  };
}

function sameIds(actual: string[], expected: string[]) {
  const unique = new Set(actual);

  return actual?.length === expected.length && unique.size === expected.length && expected.every((id) => unique.has(id));
}

export async function copyTemplateViews(input: CopyContext) {
  const { context, source, rowId, documentId, assertCurrent, created } = input;
  const embedded = [...documentBlocks(source).values()].some((block) => {
    const type = String(block.get('ty'));

    return type === 'sub_page' || DATABASE_BLOCKS.has(type);
  });

  if (!embedded) return;
  if (input.firstBody || !context.deletePage || documentId !== rowDocumentIdFromRowId(rowId))
    throw new Error('Save the destination before inserting child views');

  // Graph traversal checks ownership for each descendant. Compare full
  // document snapshots only at publication and commit boundaries.
  const owner = captureAtomicCreationOwner(input.workspaceId, input.assertWritable);
  const databaseId = input.database.get(YjsDatabaseKey.id);
  const rowDoc = new Y.Doc({ guid: rowId }) as YDoc;
  const controller = new AbortController();
  const deadline = Date.now() + 30000;
  const timer = setTimeout(() => controller.abort(), 30000);

  try {
    const rowOwners = new Map<string, string>();

    initialDatabaseRow(rowId, databaseId, rowDoc);
    const graph = await prepareTemplateRowGraph({
      owner,
      databaseId,
      rowId,
      rowDoc,
      template: input.template,
      sourceViewId: context.activeViewId,
      requestId: uuidv4(),
      position: { kind: 'end' },
      positionViewIds: [],
      documentState: Y.encodeStateAsUpdate(source),
      existingPage: { source, rowOwners },
      restoreId: context.databaseDoc.databaseRestoreId ?? ORIGINAL_DATABASE_RESTORE_ID,
      assertCurrent: input.assertWritable,
      signal: controller.signal,
      deadline,
    });

    if (graph.kind !== 'compound') throw new Error('Template child views are missing');
    const pages = templatePageCommands(graph.manifest, documentId, rowOwners);

    for (const page of pages) {
      owner.assertCurrent();
      assertCurrent();
      const primary = page.target.view_id;
      const views = page.views.map((view) => view.view_id);

      if (page.views[0].content.kind === 'database_view') {
        // Existing databases receive a linked-view command with the archived
        // settings. No rows or backing database are copied for a link.
        const [extension] = page.database_extensions;

        if (page.objects.length || page.database_extensions.length !== 1 || extension.views.length !== views.length)
          throw new Error('Linked template view settings are incomplete');
        const { database_id, database_restore_id, dependency_fields } = extension;
        const receipt = await postRowCreation<LinkedReceipt>(
          owner,
          'page-view/database-view',
          {
            request_id: page.request_id,
            parent_view_id: documentId,
            primary_view_id: primary,
            database_id,
            database_restore_id,
            dependency_fields,
            views: extension.views,
          },
          controller.signal,
          deadline
        );

        if (
          receipt.request_id !== page.request_id ||
          receipt.result?.view_id !== primary ||
          !['applied', 'already_applied'].includes(receipt.outcome) ||
          !receipt.result.update_batch_id ||
          receipt.result.database_id !== database_id ||
          receipt.result.database_restore_id !== database_restore_id ||
          !sameIds(receipt.result.view_ids, views)
        )
          throw new Error('Linked template view was not published');
        for (const id of views) created.add(id);
      } else {
        const receipt = await submitTemplateCompound(owner, page, graph.seeds, controller.signal, deadline);

        if (
          receipt.request_id !== page.request_id ||
          receipt.result?.root_id !== primary ||
          !['applied', 'already_applied'].includes(receipt.outcome)
        )
          throw new Error('Template child graph was not published');
        created.add(primary);
        const result = receipt.result;
        const root = page.views[0].content;
        const branches = result.database_branches ?? [];

        // Publishing only new objects has no existing database update batch.
        if (
          (page.database_extensions.length && !result.update_batch_id) ||
          (root.kind === 'database_container' && result.database_id !== root.database_id) ||
          !sameIds(
            branches.map((item) => item.database_id),
            page.database_extensions.map((item) => item.database_id)
          ) ||
          page.database_extensions.some(
            (extension) =>
              !branches.some(
                (branch) =>
                  branch.database_id === extension.database_id &&
                  branch.source_view_id === extension.source_view_id &&
                  branch.database_restore_id === extension.database_restore_id
              )
          ) ||
          !sameIds(result.view_ids, views) ||
          !sameIds(
            result.collabs.map((item) => item.object_id + item.kind),
            page.objects.map((item) => item.object_id + item.kind)
          )
        )
          throw new Error('Template child receipt does not match its request');
      }
    }

    owner.assertCurrent();
  } finally {
    clearTimeout(timer);
    controller.abort();
    rowDoc.destroy();
  }
}
