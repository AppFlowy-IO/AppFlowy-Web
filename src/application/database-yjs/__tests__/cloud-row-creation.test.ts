import { toBase64 } from 'lib0/buffer';
import { v4 as uuidv4 } from 'uuid';
import * as Y from 'yjs';

import { DatabaseCopyCancelled } from '@/application/database-block';
import { matchesDatabaseStorageFence } from '@/application/db';
import { isNewPage } from '@/application/page-verification/store';
import { createRow as openCachedRow } from '@/application/services/js-services/cache';
import { atomicRead } from '@/application/services/js-services/http/atomic-creation-api';
import {
  postDefaultRowCreation,
  postRowCreation,
} from '@/application/services/js-services/http/atomic-row-creation-api';
import { collabFullSyncBatch, readCollabStates } from '@/application/services/js-services/http/collab-api';
import { initSync } from '@/application/services/js-services/sync-protocol';
import { enqueueOutboxUpdate } from '@/application/sync-outbox';
import { RowCoverType, Types, YDatabaseCell, YDoc } from '@/application/types';

import { cloneDatabaseCell } from '../cell.clone';
import { CloudRowCreationIntent, createCloudRow, prepareDefaultRowRequest } from '../creation/create-row';
import { decodeCreatedRowCollab, encodeCreationCollab } from '../creation/encoded-collab';
import { CreatedRowReceipt, DefaultRowRequest } from '../creation/row-creation-types';
import * as templateGraph from '../creation/row-template-graph';
import { readPersistedDatabaseSource } from '../creation/source-readiness';
import * as templateSubmission from '../creation/submit-template-row';
import { FieldType, RowMetaKey } from '../database.type';
import { initialDatabaseRow } from '../row';
import { getMetaIdMap } from '../row_meta';

import type { CompoundFolderView, CreateDatabaseRowRequest } from '../creation/row-template-graph-types';

const mockAvailable = jest.fn();
const mockOwner = jest.fn();

jest.mock('@/application/atomic-creation/owner', () => ({
  captureAtomicCreationOwner: (workspaceId: string, guard: () => void) => ({
    workspaceId,
    assertCurrent: () => {
      mockOwner();
      guard();
    },
  }),
  assertAtomicCreationAvailable: (owner: { assertCurrent(): void }) => {
    mockAvailable();
    owner.assertCurrent();
  },
}));
jest.mock('@/application/db', () => ({
  captureDatabaseStorageFence: jest.fn(async (databaseId: string) => ({ databaseId, epoch: null, cacheEpoch: null })),
  matchesDatabaseStorageFence: jest.fn(async () => true),
  publishWithDatabaseStorageFence: jest.fn(async (_fence: unknown, apply: () => void) => {
    apply();
    return true;
  }),
}));
jest.mock('@/application/db/database-storage-fence', () => ({
  isDatabaseStorageFenceCurrent: () => true,
  withDatabaseStorageFence: (_doc: unknown, _fence: unknown, apply: () => void) => apply(),
}));
jest.mock('@/application/services/js-services/http/atomic-creation-api', () => ({ atomicRead: jest.fn() }));
jest.mock('@/application/services/js-services/http/atomic-row-creation-api', () => ({
  postDefaultRowCreation: jest.fn(),
  postRowCreation: jest.fn(),
}));
jest.mock('@/application/services/js-services/http/collab-api', () => ({
  readCollabStates: jest.fn(),
  collabFullSyncBatch: jest.fn(),
}));
jest.mock('@/application/services/js-services/cache', () => ({ createRow: jest.fn() }));
jest.mock('@/application/sync-outbox', () => ({
  enqueueOutboxUpdate: jest.fn(async () => true),
  deleteOutboxByObjectId: jest.fn(async () => undefined),
  waitForDrain: jest.fn(async () => true),
  shouldRouteUpdateThroughOutbox: jest.fn(() => false),
}));
jest.mock('../creation/source-readiness', () => ({
  ...jest.requireActual('../creation/source-readiness'),
  readPersistedDatabaseSource: jest.fn(),
}));

function fixture() {
  const databaseId = uuidv4();
  const sourceViewId = uuidv4();
  const rowId = uuidv4();
  const databaseDoc = new Y.Doc({ guid: databaseId }) as YDoc;
  const database = new Y.Map();
  const views = new Y.Map();
  const view = new Y.Map();

  databaseDoc.getMap('data').set('database', database);
  database.set('id', databaseId);
  database.set('views', views);
  views.set(sourceViewId, view);
  view.set('id', sourceViewId);
  view.set('row_orders', new Y.Array());
  const remote = new Y.Doc();

  Y.applyUpdate(remote, Y.encodeStateAsUpdate(databaseDoc));
  const rowDoc = new Y.Doc({ guid: rowId }) as YDoc;

  initialDatabaseRow(rowId, databaseId, rowDoc);
  const canonical = new Y.Doc({ guid: rowId }) as YDoc;
  const local = new Y.Doc({ guid: rowId }) as YDoc;
  const registerRow = jest.fn(async () => local);
  const assertCurrent = jest.fn();
  const intent: CloudRowCreationIntent = {
    databaseDoc,
    databaseId,
    sourceViewId,
    rowId,
    rowDoc,
    rowKey: `${databaseId}_rows_${rowId}`,
    workspaceId: uuidv4(),
    position: { kind: 'end' },
    registerRow,
    assertCurrent,
  };
  const snapshot = (doc: Y.Doc, id: string, type: Types) => ({
    objectId: id,
    collabType: type,
    missingUpdate: Y.encodeStateAsUpdate(doc),
    serverStateVector: Y.encodeStateVector(doc),
  });

  jest.mocked(openCachedRow).mockResolvedValue(local);
  jest.mocked(readPersistedDatabaseSource).mockImplementation(async () => Y.encodeStateAsUpdate(databaseDoc));
  jest.mocked(atomicRead).mockResolvedValue({ database_restore_id: null, version: null });
  jest
    .mocked(readCollabStates)
    .mockImplementation(async (_workspace, items) =>
      items.map((item) =>
        item.collabType === Types.Database
          ? snapshot(remote, databaseId, Types.Database)
          : snapshot(canonical, rowId, Types.DatabaseRow)
      )
    );
  const commit = (request: Pick<DefaultRowRequest, 'request_id' | 'database_restore_id'>): CreatedRowReceipt => {
    const vector = Y.encodeStateVector(remote);
    const target = (remote.getMap('data').get('database') as Y.Map<Y.Map<Y.Map<Y.Array<{ id: string }>>>>)
      .get('views')!
      .get(sourceViewId)!
      .get('row_orders')!;

    target.push([{ id: rowId }]);
    Y.applyUpdate(canonical, Y.encodeStateAsUpdate(rowDoc));
    return {
      request_id: request.request_id,
      outcome: 'applied',
      result: {
        row_id: rowId,
        database_id: databaseId,
        database_restore_id: request.database_restore_id,
        database_version: null,
        database_update_v1: toBase64(Y.encodeStateAsUpdate(remote, vector)),
        update_batch_id: uuidv4(),
      },
      activation: { row_encoded_collab_v1: encodeCreationCollab(canonical) },
    };
  };

  jest.mocked(postDefaultRowCreation).mockImplementation(async (_owner, _database, request) => commit(request));
  return {
    intent,
    databaseDoc,
    remote,
    rowDoc,
    local,
    canonical,
    commit,
    registerRow,
    assertCurrent,
    orders: () => (view.get('row_orders') as Y.Array<unknown>).toArray(),
    cleanup: () => [databaseDoc, remote, rowDoc, local, canonical].forEach((doc) => doc.destroy()),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAvailable.mockReset();
  mockOwner.mockReset();
  jest.mocked(matchesDatabaseStorageFence).mockResolvedValue(true);
});

it.each([
  ['Desktop Text', BigInt(0), undefined],
  ['legacy string Text', '0', undefined],
  ['lazy select', FieldType.MultiSelect, undefined],
  ['legacy lazy Text', FieldType.Number, '0'],
])(
  'duplicates %s cells through the raw seeded contract and positions every eligible view',
  async (_label, type, sourceType) => {
    const f = fixture();
    const source = new Y.Doc();
    const sourceCell = source.getMap('cell') as YDatabaseCell;
    const seeded = new Y.Doc();

    try {
      sourceCell.set('field_type', typeof type === 'bigint' ? Number(type) : type);
      if (typeof type === 'bigint') {
        // A Desktop i64 is decoded by Yjs, but cannot be inserted with Map.set.
        (sourceCell._map.get('field_type')!.content as unknown as { arr: unknown[] }).arr[0] = type;
      }

      if (sourceType !== undefined) sourceCell.set('source_field_type', sourceType);
      sourceCell.set('data', 'Raw source value');
      sourceCell.set('rich_text', '{"v":2,"future":"preserved"}');
      const row = f.rowDoc.getMap('data').get('data') as Y.Map<Y.Map<unknown>>;

      row.get('cells')!.set('name', cloneDatabaseCell(FieldType.RichText, sourceCell));
      f.intent.preserveCellStorage = true;
      const anchor = uuidv4();

      f.intent.position = { kind: 'after', row_id: anchor };
      const database = f.databaseDoc.getMap('data').get('database') as Y.Map<Y.Map<Y.Map<unknown>>>;
      const views = database.get('views')!;
      const otherViewId = uuidv4();
      const missingAnchorId = uuidv4();

      [otherViewId, missingAnchorId].forEach((id) => {
        const view = new Y.Map<unknown>();

        view.set('id', id);
        view.set('row_orders', new Y.Array());
        views.set(id, view);
      });
      [f.intent.sourceViewId, otherViewId].forEach((id) => {
        (views.get(id)!.get('row_orders') as Y.Array<unknown>).push([{ id: anchor, height: 36 }]);
      });
      Y.applyUpdate(f.remote, Y.encodeStateAsUpdate(f.databaseDoc));
      jest.mocked(postRowCreation).mockImplementation(async (_owner, path, payload) => {
        expect(path).toBe(`database/${f.intent.databaseId}/row`);
        const request = payload as CreateDatabaseRowRequest;

        expect(request.row.document).toBeUndefined();
        expect(request.document_name).toBeUndefined();
        expect(request.position).toEqual(f.intent.position);
        expect(request.position_view_ids).toEqual([f.intent.sourceViewId, otherViewId]);
        Y.applyUpdate(seeded, decodeCreatedRowCollab(request.row.collab).state);
        const cells = (seeded.getMap('data').get('data') as Y.Map<Y.Map<Y.Map<unknown>>>).get('cells')!;

        expect(cells.get('name')!.toJSON()).toMatchObject({
          field_type: Number(type),
          ...(sourceType === undefined ? {} : { source_field_type: Number(sourceType) }),
          data: 'Raw source value',
          rich_text: '{"v":2,"future":"preserved"}',
        });
        return f.commit(request);
      });

      await expect(createCloudRow(f.intent)).resolves.toBe(f.intent.rowId);
      expect(postRowCreation).toHaveBeenCalledTimes(1);
      expect(postDefaultRowCreation).not.toHaveBeenCalled();
      expect(sourceCell.get('field_type')).toBe(type);
    } finally {
      source.destroy();
      seeded.destroy();
      f.cleanup();
    }
  }
);

it.each(['database', 'documents only'] as const)('checks the prepared row copy before submitting a %s graph', async (content) => {
  const f = fixture();
  const clock = jest.spyOn(Date, 'now');
  let decide!: (allowed: boolean) => void;
  const confirm = jest.fn(() => new Promise<boolean>((resolve) => { decide = resolve; }));

  f.intent.confirmDatabaseViewCreation = confirm;
  f.intent.template = {
    templateId: uuidv4(), docViewId: uuidv4(), name: '', embeddedDatabases: [],
    isDocumentEmpty: false, defaultCells: {}, createdAtMs: 0, updatedAtMs: 0,
  };
  f.intent.documentState = Y.encodeStateAsUpdate(f.rowDoc);
  const view: CompoundFolderView = {
    view_id: uuidv4(), parent_view_id: f.intent.rowId, name: 'Nested view',
    content: content === 'database'
      ? { kind: 'database_view', database_id: uuidv4(), layout: 1, is_embedded: true }
      : { kind: 'document' },
  };
  const prepare = jest.spyOn(templateGraph, 'prepareTemplateRowGraph').mockImplementation(async (input) => ({
    kind: 'compound', seeds: new Map(), manifest: {
      request_id: input.requestId, objects: [], views: [view], database_extensions: [],
      target: { kind: 'row', database_id: input.databaseId, database_restore_id: input.restoreId,
        source_view_id: input.sourceViewId, row_id: input.rowId, position: input.position, position_view_ids: input.positionViewIds },
    },
  }));
  const submit = jest.spyOn(templateSubmission, 'submitTemplateRow').mockImplementation(async (_owner, _database, graph) => {
    if (graph.kind !== 'compound') throw new Error('Expected a compound row');
    return f.commit({ request_id: graph.manifest.request_id, database_restore_id: graph.manifest.target.database_restore_id });
  });

  try {
    let creation = createCloudRow(f.intent);

    if (content === 'database') {
      await Promise.resolve();
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(submit).not.toHaveBeenCalled();
      expect(f.orders()).toEqual([]);
      decide(false);
      await expect(creation).rejects.toBeInstanceOf(DatabaseCopyCancelled);
      expect(f.registerRow).not.toHaveBeenCalled();
      creation = createCloudRow(f.intent);
      await Promise.resolve();
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(submit).not.toHaveBeenCalled();
      clock.mockReturnValue(Date.now() + 60000);
      decide(true);
    }

    await expect(creation).resolves.toBe(f.intent.rowId);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0][5]).toBeGreaterThan(Date.now());
    expect(f.registerRow).toHaveBeenCalledTimes(1);
    if (content === 'documents only') expect(confirm).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
    prepare.mockRestore();
    submit.mockRestore();
    f.cleanup();
  }
});

it.each([false, true])('names the view of the page in the graph and places the row in its own view (own=%s)', async (own) => {
  const f = fixture();
  const pageViewId = uuidv4();

  if (own) f.intent.pageViewId = pageViewId;
  f.intent.template = {
    templateId: uuidv4(), docViewId: uuidv4(), name: '', embeddedDatabases: [],
    isDocumentEmpty: false, defaultCells: {}, createdAtMs: 0, updatedAtMs: 0,
  };
  f.intent.documentState = Y.encodeStateAsUpdate(f.rowDoc);
  const prepare = jest.spyOn(templateGraph, 'prepareTemplateRowGraph').mockRejectedValue(new Error('prepared'));

  try {
    await expect(createCloudRow(f.intent)).rejects.toThrow('prepared');
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceViewId: own ? pageViewId : f.intent.sourceViewId,
        positionViewIds: [f.intent.sourceViewId],
      })
    );
  } finally {
    prepare.mockRestore();
    f.cleanup();
  }
});

it('creates and registers a row without restore-state checks', async () => {
  const f = fixture();

  try {
    const confirm = jest.fn();

    f.intent.confirmDatabaseViewCreation = confirm;
    await expect(createCloudRow(f.intent)).resolves.toBe(f.intent.rowId);
    expect(isNewPage(f.intent.rowId)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(f.orders()).toEqual([{ id: f.intent.rowId }]);
    expect(f.registerRow).toHaveBeenCalledTimes(1);
    expect(atomicRead).not.toHaveBeenCalled();
    expect(collabFullSyncBatch).not.toHaveBeenCalled();
  } finally {
    f.cleanup();
  }
});

it('lets the caller reject an expired reservation after preflight and before sending a row', async () => {
  const f = fixture();
  const onDispatch = jest.fn(() => { throw new Error('Reservation expired'); });

  jest.mocked(postDefaultRowCreation).mockImplementationOnce(async (owner) => {
    expect(onDispatch).not.toHaveBeenCalled();
    owner.assertCurrent();
    owner.onDispatch?.();
    throw new Error('Unexpected transport');
  });

  try {
    await expect(createCloudRow({ ...f.intent, onDispatch })).rejects.toThrow('Reservation expired');
    expect(onDispatch).toHaveBeenCalledTimes(1);
    expect(postDefaultRowCreation).toHaveBeenCalledTimes(1);
    expect(f.registerRow).not.toHaveBeenCalled();
    expect(f.orders()).toEqual([]);
  } finally {
    f.cleanup();
  }
});

it.each([false, true])('repairs a server-only legacy view before row creation (seeded=%s)', async (seeded) => {
  const f = fixture();
  const calendarId = uuidv4();
  const previousRow = { id: uuidv4(), height: 60 };
  const database = f.remote.getMap('data').get('database') as Y.Map<Y.Map<Y.Map<unknown>>>;
  const calendar = new Y.Map<unknown>();

  database.get('views')!.set(calendarId, calendar);
  calendar.set('database_id', f.intent.databaseId);
  calendar.set('name', 'Calendar');
  calendar.set('layout', 2);
  calendar.set('created_at', '1763726501');
  calendar.set('row_orders', new Y.Array());
  (calendar.get('row_orders') as Y.Array<unknown>).push([previousRow]);
  calendar.set('field_orders', new Y.Array());
  f.intent.preserveCellStorage = seeded;
  const create = (request: Pick<DefaultRowRequest, 'request_id' | 'database_restore_id'>) => {
    // Match the server's requirement: every raw view must have a readable identity.
    database.get('views')!.forEach((view, id) => expect(view.get('id')).toBe(id));
    const localDatabase = f.databaseDoc.getMap('data').get('database') as Y.Map<Y.Map<Y.Map<unknown>>>;

    expect(localDatabase.get('views')!.get(calendarId)!.get('id')).toBe(calendarId);
    const before = Y.encodeStateVector(f.remote);

    (calendar.get('row_orders') as Y.Array<unknown>).push([{ id: f.intent.rowId }]);
    const receipt = f.commit(request);

    receipt.result.database_update_v1 = toBase64(Y.encodeStateAsUpdate(f.remote, before));
    return receipt;
  };

  jest.mocked(collabFullSyncBatch).mockImplementation(async (_workspace, [item]) => {
    expect(postDefaultRowCreation).not.toHaveBeenCalled();
    expect(postRowCreation).not.toHaveBeenCalled();
    expect(item.collabType).toBe(Types.Database);
    expect(item.objectId).toBe(f.intent.databaseId);
    Y.applyUpdate(f.remote, item.docState);
    return [{
      objectId: item.objectId, collabType: Types.Database,
      missingUpdate: new Uint8Array([0, 0]), serverStateVector: Y.encodeStateVector(f.remote),
    }];
  });
  jest.mocked(postDefaultRowCreation).mockImplementation(async (_owner, _database, request) => create(request));
  jest.mocked(postRowCreation).mockImplementation(async (_owner, _path, request) =>
    create(request as CreateDatabaseRowRequest)
  );
  try {
    await expect(createCloudRow(f.intent)).resolves.toBe(f.intent.rowId);
    expect(collabFullSyncBatch).toHaveBeenCalledTimes(1);
    expect(readCollabStates).toHaveBeenCalledTimes(2); // Independent reads before and after repair.
    expect(calendar.get('created_at')).toBe('1763726501');
    expect((calendar.get('row_orders') as Y.Array<unknown>).toArray()).toEqual([previousRow, { id: f.intent.rowId }]);
    expect(f.orders()).toEqual([{ id: f.intent.rowId }]);
  } finally {
    f.cleanup();
  }
});

it('does not create a row or publish the local repair after a restore during full-sync', async () => {
  const f = fixture();
  const database = f.remote.getMap('data').get('database') as Y.Map<Y.Map<Y.Map<unknown>>>;
  const remoteView = database.get('views')!.get(f.intent.sourceViewId)!;
  let finish!: () => void;

  remoteView.delete('id');
  remoteView.set('database_id', f.intent.databaseId);
  remoteView.set('name', 'Legacy');
  remoteView.set('layout', 2);
  remoteView.set('field_orders', new Y.Array());
  jest.mocked(collabFullSyncBatch).mockImplementation(async (_workspace, [item]) => {
    await new Promise<void>((resolve) => { finish = resolve; });
    return [{
      objectId: item.objectId, collabType: Types.Database,
      missingUpdate: new Uint8Array([0, 0]), serverStateVector: Y.encodeStateVector(f.remote),
    }];
  });
  try {
    const localBefore = Y.encodeStateAsUpdate(f.databaseDoc);
    const pending = createCloudRow(f.intent);

    // Let the source read and the local persistence read reach the held full-sync.
    for (let turn = 0; turn < 20 && !finish; turn++) await Promise.resolve();
    expect(collabFullSyncBatch).toHaveBeenCalledTimes(1);
    f.databaseDoc.databaseRestoreId = uuidv4();
    finish();
    await expect(pending).rejects.toThrow('owner changed');
    expect(postDefaultRowCreation).not.toHaveBeenCalled();
    expect(postRowCreation).not.toHaveBeenCalled();
    expect(f.orders()).toEqual([]);
    expect(Y.encodeStateAsUpdate(f.databaseDoc)).toEqual(localBefore);
  } finally {
    f.cleanup();
  }
});

it('relays the returned Database delta through normal sync before a dependent edit', async () => {
  const f = fixture();
  const peer = new Y.Doc();

  Y.applyUpdate(peer, Y.encodeStateAsUpdate(f.databaseDoc));
  const before = Y.encodeStateVector(f.databaseDoc);
  const sync = initSync({ doc: f.databaseDoc, collabType: Types.Database, emit: jest.fn() });

  try {
    await expect(createCloudRow(f.intent)).resolves.toBe(f.intent.rowId);
    const enqueue = jest.mocked(enqueueOutboxUpdate);

    expect(enqueue).toHaveBeenCalledTimes(1);
    const creation = enqueue.mock.calls[0][0];

    expect(creation.objectId).toBe(f.intent.databaseId);
    expect(creation.collabType).toBe(Types.Database);
    expect(creation.beforeStateVector).toEqual(before);
    Y.applyUpdate(peer, creation.payload);
    const views = (peer.getMap('data').get('database') as Y.Map<Y.Map<Y.Map<Y.Array<{ id: string }>>>>).get('views')!;

    expect(views.get(f.intent.sourceViewId)!.get('row_orders')!.toArray()).toEqual([{ id: f.intent.rowId }]);
    const localViews = (
      f.databaseDoc.getMap('data').get('database') as Y.Map<Y.Map<Y.Map<Y.Array<{ id: string }>>>>
    ).get('views')!;

    localViews.get(f.intent.sourceViewId)!.get('row_orders')!.delete(0, 1);
    expect(enqueue).toHaveBeenCalledTimes(2);
    Y.applyUpdate(peer, enqueue.mock.calls[1][0].payload);
    expect(views.get(f.intent.sourceViewId)!.get('row_orders')!.toArray()).toEqual([]);
    expect(peer.store.pendingStructs).toBeNull();
    expect(peer.store.pendingDs).toBeNull();
  } finally {
    sync.cleanup();
    peer.destroy();
    f.cleanup();
  }
});

it('keeps row storage, membership, and binding untouched until the server commits', async () => {
  const f = fixture();
  let release!: () => void;
  let entered!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    entered = resolve;
  });

  jest.mocked(postDefaultRowCreation).mockImplementation(async (_owner, _database, request) => {
    entered();
    await held;
    return f.commit(request);
  });
  try {
    const creation = createCloudRow(f.intent);

    await pending;
    expect(f.orders()).toEqual([]);
    expect(openCachedRow).not.toHaveBeenCalled();
    expect(f.registerRow).not.toHaveBeenCalled();
    release();
    await expect(creation).resolves.toBe(f.intent.rowId);
    expect(f.orders()).toEqual([{ id: f.intent.rowId }]);
    expect(f.local.getMap('data').get('data')).toBeInstanceOf(Y.Map);
    expect(f.registerRow).toHaveBeenCalledTimes(1);
    expect(readCollabStates).toHaveBeenCalledTimes(1); // Source coverage only; inline Row avoids another fetch.
  } finally {
    release();
    f.cleanup();
  }
});

it.each(['offline', 'permission denied'])('does not expose a partial row after %s refusal', async (reason) => {
  const f = fixture();

  if (reason === 'offline')
    mockAvailable.mockImplementation(() => {
      throw new Error(reason);
    });
  else jest.mocked(postDefaultRowCreation).mockRejectedValue(new Error(reason));
  try {
    await expect(createCloudRow(f.intent)).rejects.toThrow(reason);
    expect(f.orders()).toEqual([]);
    expect(openCachedRow).not.toHaveBeenCalled();
    expect(f.registerRow).not.toHaveBeenCalled();
  } finally {
    f.cleanup();
  }
});

it.each(['already_applied', 'missing', 'malformed'])('hydrates current authority for %s activation', async (kind) => {
  const f = fixture();

  jest.mocked(postDefaultRowCreation).mockImplementation(async (_owner, _database, request) => {
    const receipt = f.commit(request);

    if (kind === 'already_applied') receipt.outcome = 'already_applied';
    if (kind === 'missing') delete receipt.activation;
    if (kind === 'malformed') receipt.activation = { row_encoded_collab_v1: 'AAAA' };
    return receipt;
  });
  try {
    await createCloudRow(f.intent);
    expect(readCollabStates).toHaveBeenCalledTimes(2);
    expect(f.orders()).toHaveLength(1);
    expect(f.registerRow).toHaveBeenCalledTimes(1);
  } finally {
    f.cleanup();
  }
});

it.each(['identity', 'restore', 'owner', 'destroy'])('rejects %s changes before local activation', async (kind) => {
  const f = fixture();

  jest.mocked(postDefaultRowCreation).mockImplementation(async (_owner, _database, request) => {
    const receipt = f.commit(request);

    if (kind === 'identity') receipt.result.row_id = uuidv4();
    if (kind === 'restore') f.databaseDoc.databaseRestoreId = uuidv4();
    if (kind === 'owner')
      f.assertCurrent.mockImplementation(() => {
        throw new Error('owner retired');
      });
    if (kind === 'destroy') f.databaseDoc.destroy();
    return receipt;
  });
  try {
    // In all cases but the first, the server has confirmed the row.
    await expect(createCloudRow(f.intent)).rejects.toMatchObject(
      kind === 'identity'
        ? { message: 'Created Row receipt does not match its command' }
        : { rowId: f.intent.rowId, user_error: { reason: 'ATOMIC_ROW_CREATED_RELOAD' } }
    );
    expect(openCachedRow).not.toHaveBeenCalled();
    expect(f.registerRow).not.toHaveBeenCalled();
  } finally {
    f.cleanup();
  }
});

it('freezes only resolved cells and presentation, leaving schema and actor metadata to the server', () => {
  const f = fixture();

  try {
    const request = prepareDefaultRowRequest(f.intent, uuidv4());

    expect(request.cells).toEqual({});
    expect(request).toMatchObject({
      schema_version: 'v1',
      row_id: f.intent.rowId,
      height: 36,
      visibility: true,
      position: { kind: 'end' },
    });
    expect(JSON.stringify(request)).not.toMatch(/doc_state|created_at|created_by|row_orders/);
  } finally {
    f.cleanup();
  }
});

it.each([
  { data: 1, expectedData: '1', coverType: RowCoverType.AssetCover },
  {
    data: 'https://example.com/cover.png',
    expectedData: 'https://example.com/cover.png',
    coverType: RowCoverType.FileCover,
  },
])('serializes cover data as a string for the default row API: $data', ({ data, expectedData, coverType }) => {
  const f = fixture();

  try {
    const meta = f.rowDoc.getMap('data').get('meta') as Y.Map<unknown>;

    meta.set(
      getMetaIdMap(f.intent.rowId).get(RowMetaKey.CoverId)!,
      JSON.stringify({ data, cover_type: coverType, offset: 0.25 })
    );
    expect(prepareDefaultRowRequest(f.intent, uuidv4()).presentation.cover).toEqual({
      cover_type: coverType,
      data: expectedData,
      upload_type: 0,
      offset: 0.25,
    });
  } finally {
    f.cleanup();
  }
});

it('reports a confirmed commit separately when local activation cannot finish, without resubmitting', async () => {
  const f = fixture();

  jest.mocked(openCachedRow).mockRejectedValueOnce(new Error('local cache is unavailable'));
  try {
    await expect(createCloudRow(f.intent)).rejects.toMatchObject({
      rowId: f.intent.rowId,
      user_error: { reason: 'ATOMIC_ROW_CREATED_RELOAD' },
    });
    expect(postDefaultRowCreation).toHaveBeenCalledTimes(1);
    expect(f.orders()).toEqual([]);
    expect(f.registerRow).not.toHaveBeenCalled();
    // A new gesture is not enrolled in an implicit durable recovery queue.
    expect(
      (f.remote.getMap('data').get('database') as Y.Map<Y.Map<Y.Map<Y.Array<unknown>>>>)
        .get('views')
        ?.get(f.intent.sourceViewId)
        ?.get('row_orders')?.length
    ).toBe(1);
  } finally {
    f.cleanup();
  }
});

it('checks the local storage fence after commit before publishing the activation', async () => {
  const f = fixture();

  jest.mocked(matchesDatabaseStorageFence).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  try {
    await expect(createCloudRow(f.intent)).rejects.toMatchObject({
      rowId: f.intent.rowId,
      user_error: { reason: 'ATOMIC_ROW_CREATED_RELOAD' },
    });
    expect(atomicRead).not.toHaveBeenCalled();
    expect(f.orders()).toEqual([]);
    expect(openCachedRow).not.toHaveBeenCalled();
    expect(f.registerRow).not.toHaveBeenCalled();
  } finally {
    f.cleanup();
  }
});
