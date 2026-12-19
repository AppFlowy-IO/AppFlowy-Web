import * as Y from 'yjs';

import type { AtomicCreationOwner, GridFieldNames } from '@/application/atomic-creation';
import {
  ORIGINAL_DATABASE_RESTORE_ID,
  waitForDatabaseViewSource,
} from '@/application/database-yjs/creation/source-readiness';
import { FieldType } from '@/application/database-yjs/database.type';
import { Types, YDoc, YjsDatabaseKey as Key, YjsEditorKey } from '@/application/types';

import { collabFullSyncBatch, readCollabStates } from './collab-api';

const defaults = [
  [FieldType.RichText, 'Name', 'name'],
  [FieldType.SingleSelect, 'Type', 'type'],
  [FieldType.Checkbox, 'Done', 'done'],
] as const;

/** The V1 server creates English fields. Only initialize the untouched seed, including on retry. */
export async function localizeCreatedGridFields(
  remote: YDoc,
  names: GridFieldNames,
  options: { owner: AtomicCreationOwner; signal: AbortSignal; deadline: number; assertCurrent: () => void }
) {
  const { owner, signal, deadline, assertCurrent } = options;
  const database = remote.getMap(YjsEditorKey.data_section).get(YjsEditorKey.database) as Y.Map<unknown>;
  const fields = Array.from((database.get(Key.fields) as Y.Map<Y.Map<unknown>>).values());

  // A second writer indicates that another client has already touched this database.
  if (fields.length !== defaults.length || Y.decodeStateVector(Y.encodeStateVector(remote)).size !== 1) return;
  const updates: Array<{ field: Y.Map<unknown>; name: string }> = [];

  for (const [type, original, key] of defaults) {
    const field = fields.find((item) => item instanceof Y.Map && Number(item.get(Key.type)) === type);

    if (!field || field.get(Key.name) !== original || !names[key]?.trim()) return;
    if ((field.get(Key.is_primary) === true) !== (key === 'name')) return;
    if (names[key] !== original) updates.push({ field, name: names[key] });
  }

  if (!updates.length) return;
  // This is a detached, validated copy. Keep the server seed for the independent read-back.
  const persisted = Y.encodeStateAsUpdate(remote);

  remote.transact(() => {
    for (const { field, name } of updates) field.set(Key.name, name);
  });
  const docState = Y.encodeStateAsUpdate(remote);
  const results = await collabFullSyncBatch(
    owner.workspaceId,
    [
      {
        objectId: remote.guid,
        collabType: Types.Database,
        collabVersion: remote.version,
        databaseRestoreId: ORIGINAL_DATABASE_RESTORE_ID,
        docState,
        stateVector: Y.encodeStateVector(remote),
      },
    ],
    { atomicCreationOwner: owner, signal, timeoutMs: Math.max(1, deadline - Date.now()) }
  );
  const result = results[0];

  if (
    results.length !== 1 ||
    result.error ||
    result.objectId !== remote.guid ||
    result.collabType !== Types.Database ||
    result.collabVersion !== remote.version
  ) {
    throw new Error('Created Grid field names were not acknowledged');
  }

  // A batch may return the pre-write vector. Confirm the edit through the current-state endpoint.
  const confirmed = await waitForDatabaseViewSource(
    {
      databaseId: remote.guid,
      restoreId: ORIGINAL_DATABASE_RESTORE_ID,
      version: remote.version,
      live: docState,
      persisted,
    },
    {
      assertCurrent,
      signal,
      deadline,
      read: async (signal, timeoutMs) => {
        const [current] = await readCollabStates(
          owner.workspaceId,
          [{ objectId: remote.guid, collabType: Types.Database }],
          { atomicCreationOwner: owner, signal, timeoutMs }
        );

        return current;
      },
    }
  );

  Y.applyUpdate(remote, confirmed.missingUpdate);
}
