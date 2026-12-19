import 'fake-indexeddb/auto';
import { deserialize, serialize } from 'node:v8';

import * as Y from 'yjs';

import { closeCollabDB, db, deleteCollabDB } from '@/application/db';
import { fetchPageCollab } from '@/application/services/js-services/fetch';
import { ViewLayout, YjsEditorKey } from '@/application/types';
import { openView } from '@/application/view-loader';
import { getLoadedDocumentVersion } from '@/application/view-loader/loaded-document-version';

jest.mock('@/application/services/js-services/fetch', () => ({ fetchPageCollab: jest.fn() }));
jest.mock('@/application/services/js-services/cached-api', () => ({ invalidateViewCache: jest.fn() }));

beforeAll(() => {
  globalThis.structuredClone ??= (value: unknown) => deserialize(serialize(value));
});
afterAll(() => db.close());

it('retains the HTTP version across IndexedDB opens without sync and clears it on a legacy snapshot', async () => {
  const workspace = 'workspace';
  const page = '22222222-2222-4222-8222-222222222222';
  const version = '33333333-3333-4333-8333-333333333333';
  const source = new Y.Doc({ guid: page });
  const document = new Y.Map();
  const blocks = new Y.Map();

  source.getMap(YjsEditorKey.data_section).set(YjsEditorKey.document, document);
  document.set(YjsEditorKey.blocks, blocks);
  for (const id of ['page', 'first', 'second']) blocks.set(id, new Y.Map());
  const snapshot = { data: Y.encodeStateAsUpdate(source), rows: {}, owner: undefined, lastEditor: undefined };

  jest.mocked(fetchPageCollab).mockResolvedValueOnce({ ...snapshot, collabVersion: version }).mockResolvedValueOnce(snapshot);
  try {
    const first = await openView(workspace, page, ViewLayout.Document);

    expect(first.fromCache).toBe(false);
    await closeCollabDB(page);
    const reopened = await openView(workspace, page, ViewLayout.Document);

    expect(reopened.fromCache).toBe(true);
    expect(reopened.doc).not.toBe(first.doc);
    expect(getLoadedDocumentVersion(reopened.doc, workspace, page)).toBe(version);
    expect(reopened.doc.version).toBeUndefined();
    expect(fetchPageCollab).toHaveBeenCalledTimes(1);

    await openView(workspace, page, ViewLayout.Document, { forceFetch: true });
    await closeCollabDB(page);
    const legacy = await openView(workspace, page, ViewLayout.Document);

    expect(legacy.fromCache).toBe(true);
    expect(getLoadedDocumentVersion(legacy.doc, workspace, page)).toBeUndefined();
    expect(fetchPageCollab).toHaveBeenCalledTimes(2);
  } finally {
    source.destroy();
    await deleteCollabDB(page);
  }
});
