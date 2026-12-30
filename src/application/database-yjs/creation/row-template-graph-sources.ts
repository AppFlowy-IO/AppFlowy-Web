import * as Y from 'yjs';

import { atomicRead } from '@/application/atomic-creation';
import { convertAnchoredViewsToArray } from '@/application/database-yjs/row-placements-doc';
import { readCollabStates } from '@/application/services/js-services/http/collab-api';
import { Types, View, YDatabase } from '@/application/types';
import { isEmbeddedDatabaseViewWithoutChildren } from '@/application/view-utils';

import {
  detachedDocument,
  excludeInactiveRows,
  GRAPH_LIMIT,
  captureArchiveRows,
  captureDatabaseArchive,
  uuid,
} from './row-template-graph-data';
import { ORIGINAL_DATABASE_RESTORE_ID } from './source-readiness';

import type { TemplateDatabaseArchive, TemplateRowGraphInput } from './row-template-graph-types';

interface SourceDatabase {
  archive: TemplateDatabaseArchive;
  restoreId: string;
}

/** Read-only authoritative sources. No provider, IndexedDB namespace or source mutation is created. */
export class TemplateSources {
  private databases = new Map<string, Promise<SourceDatabase>>();
  private views = new Map<string, Promise<View>>();
  private completeDatabases = new Map<string, Promise<TemplateDatabaseArchive>>();
  private decodedBytes = 0;

  constructor(
    private input: Pick<TemplateRowGraphInput, 'owner' | 'databaseId' | 'restoreId' | 'signal' | 'deadline'>,
    private check: () => void
  ) {}

  view(id: string): Promise<View> {
    let pending = this.views.get(id);

    if (!pending) {
      this.check();
      pending = atomicRead<View>(
        this.input.owner,
        `/api/workspace/${this.input.owner.workspaceId}/view/${id}?depth=1`,
        undefined,
        this.input.signal
      );
      this.views.set(id, pending);
    }

    return pending.then((view) => {
      this.check();
      if (view.view_id !== id) throw new Error('Template view identity changed');
      return view;
    });
  }

  database(id: string): Promise<SourceDatabase> {
    let pending = this.databases.get(id);

    if (!pending) {
      if (this.databases.size >= 8) throw new Error('Template has too many existing database sources');
      pending = this.readDatabase(id);
      this.databases.set(id, pending);
    }

    return pending;
  }

  /** Distinguish an owned container from a direct document-mounted linked tab. */
  async mounts(
    id: string,
    parentDocument: string,
    databaseIdHint?: unknown
  ): Promise<Array<{ viewId: string; databaseId: string; linked: boolean }>> {
    const mount = await this.view(id);
    const databaseId = uuid(mount.extra?.database_id ?? databaseIdHint, 'mounted database');

    if (mount.extra?.is_database_container && !isEmbeddedDatabaseViewWithoutChildren(mount)) {
      const children = mount.children.filter((child) => child.extra?.database_id === databaseId);

      if (!children.length) throw new Error('Template database container has no child views');
      return children.map((child) => ({
        viewId: uuid(child.view_id, 'database view'),
        databaseId,
        linked: databaseId === this.input.databaseId || mount.parent_view_id !== parentDocument,
      }));
    }

    let linked = true;

    if (databaseId !== this.input.databaseId && mount.parent_view_id && mount.parent_view_id !== parentDocument) {
      const parent = await this.view(mount.parent_view_id);

      if (
        parent.extra?.is_database_container &&
        !isEmbeddedDatabaseViewWithoutChildren(parent) &&
        parent.parent_view_id === parentDocument &&
        parent.extra.database_id === databaseId
      )
        linked = false;
    }

    return [{ viewId: id, databaseId, linked }];
  }

  /** Materialize rows only for owned backings; linked views need no row-body fan-out. */
  completeDatabase(id: string): Promise<TemplateDatabaseArchive> {
    let pending = this.completeDatabases.get(id);

    if (!pending) {
      pending = this.readCompleteDatabase(id);
      this.completeDatabases.set(id, pending);
    }

    return pending;
  }

  private async readCompleteDatabase(id: string): Promise<TemplateDatabaseArchive> {
    const source = await this.database(id);
    const archive = excludeInactiveRows(source.archive);
    const canonical = archive.views.find((view) => view.is_inline) ?? archive.views[0];
    const rowIds = [...new Set(canonical.row_orders.map((order) => uuid(order.id, 'row')))];

    if (rowIds.length > 4096) throw new Error('Template graph exceeds its object limit');
    const rows = await this.documents(rowIds, Types.DatabaseRow);

    try {
      const after = await this.restore(id);

      if ((after.database_restore_id ?? ORIGINAL_DATABASE_RESTORE_ID) !== source.restoreId) {
        throw new Error('Template database restore generation changed');
      }

      return captureArchiveRows(archive, rows);
    } finally {
      rows.forEach((doc) => doc.destroy());
    }
  }

  async documents(ids: string[], type: Types, version?: string | null): Promise<Y.Doc[]> {
    const docs: Y.Doc[] = [];

    try {
      // Bound decoded responses and request fan-out even for large archived databases.
      for (let start = 0; start < ids.length; start += 32) {
        this.check();
        const chunk = ids.slice(start, start + 32);
        const responses = await readCollabStates(
          this.input.owner.workspaceId,
          chunk.map((objectId) => ({
            objectId,
            collabType: type,
          })),
          {
            atomicCreationOwner: this.input.owner,
            signal: this.input.signal,
            timeoutMs: Math.max(1, this.input.deadline - Date.now()),
          }
        );

        this.check();
        const byId = new Map(responses.map((response) => [response.objectId, response]));

        if (byId.size !== chunk.length || responses.length !== chunk.length)
          throw new Error('Template source response is incomplete');
        for (const id of chunk) {
          const response = byId.get(id);

          if (
            !response ||
            response.error ||
            response.collabType !== type ||
            (version !== undefined && (response.collabVersion ?? null) !== version)
          )
            throw new Error('Template source could not be read');
          this.decodedBytes += response.missingUpdate.length;
          if (this.decodedBytes > GRAPH_LIMIT) throw new Error('Template source graph exceeds its size limit');
          const doc = detachedDocument(response.missingUpdate, id);

          docs.push(doc);
          const actual = Y.decodeStateVector(Y.encodeStateVector(doc));
          const expected = Y.decodeStateVector(response.serverStateVector);

          if (actual.size !== expected.size || [...expected].some(([client, clock]) => actual.get(client) !== clock)) {
            throw new Error('Template source history is incomplete');
          }
        }
      }

      return docs;
    } catch (error) {
      docs.forEach((doc) => doc.destroy());
      throw error;
    }
  }

  private async readDatabase(id: string): Promise<SourceDatabase> {
    const state = await this.restore(id);
    const [doc] = await this.documents(
      [id],
      Types.Database,
      state.version
    );

    try {
      const root = doc.getMap('data').get('database');

      // This document is a private copy. A copy of a Database lists the rows of every view, so
      // an anchored view is written out as an array before the copy is read as plain data.
      if (root instanceof Y.Map) doc.transact(() => convertAnchoredViewsToArray(root as unknown as YDatabase));
      const archive = captureDatabaseArchive(doc, id);
      const after = await this.restore(id);

      if (JSON.stringify(state) !== JSON.stringify(after))
        throw new Error('Template database restore generation changed');
      return {
        archive,
        restoreId: state.database_restore_id ?? ORIGINAL_DATABASE_RESTORE_ID,
      };
    } finally {
      doc.destroy();
    }
  }

  private async restore(id: string) {
    this.check();
    const state = await atomicRead<{ database_restore_id: string | null; version: string | null }>(
      this.input.owner,
      `/api/workspace/${this.input.owner.workspaceId}/database/${id}/restore-state`,
      undefined,
      this.input.signal
    );

    this.check();
    if (
      id === this.input.databaseId &&
      (state.database_restore_id ?? ORIGINAL_DATABASE_RESTORE_ID) !== this.input.restoreId
    ) {
      throw new Error('Template source database restore generation changed');
    }

    return state;
  }
}
