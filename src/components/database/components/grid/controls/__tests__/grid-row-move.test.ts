import { v4 as uuid, v5 as uuidv5 } from 'uuid';

import { databaseCatalogViewToView } from '@/application/services/domains/view';
import { getAxios } from '@/application/services/js-services/http/core';
import { isTokenSessionCurrent } from '@/application/session/token';
import { waitForDrain } from '@/application/sync-outbox';
import { AccessLevel, Types, ViewLayout } from '@/application/types';

import { GridRowMove } from '../grid-row-move';

jest.mock('@/application/services/js-services/http/core', () => ({
  getAxios: jest.fn(),
  executeAPIRequest: (request: () => Promise<unknown>) => request(),
}));
jest.mock('@/application/services/domains/view', () =>
  jest.requireActual('@/application/services/js-services/workspace-database-catalog')
);
jest.mock('@/application/services/domains', () => ({
  AccessService: { getObjectPermission: (...args: unknown[]) => mockPermission(...args) },
}));
jest.mock('@/application/session/token', () => ({
  captureTokenSession: () => ({ generation: 1, userId: 'owner' }),
  isTokenSessionCurrent: jest.fn(),
}));
jest.mock('@/application/row-document/lifecycle', () => ({
  rowDocumentIdFromRowId: () => documentId,
}));
jest.mock('@/application/sync-outbox', () => ({ waitForDrain: jest.fn() }));

const mockPermission = jest.fn();
const post = jest.fn();
const rowId = uuid();
const documentId = uuidv5('document_id', rowId);
const loadViewMeta = jest.fn();
const source = { workspaceId: 'workspace', databaseId: 'source', viewId: 'source-grid', rowId, loadViewMeta };
const destination = { databaseId: 'target', id: 'target-grid', name: 'Trip inbox' };
const tab = databaseCatalogViewToView('source', {
  name: 'Grid',
  view_id: 'source-grid',
  parent_view_id: 'folder',
  layout: ViewLayout.Grid,
  is_container: false,
  embedded: false,
  icon: null,
});
const folder = databaseCatalogViewToView('source', {
  name: 'Bookings',
  view_id: 'folder',
  parent_view_id: 'workspace',
  layout: ViewLayout.Grid,
  is_container: true,
  embedded: false,
  icon: null,
});
const targetTab = {
  ...tab, view_id: destination.id, parent_view_id: 'target-folder',
  extra: { ...tab.extra, database_id: destination.databaseId },
};
const targetFolder = {
  ...folder, view_id: 'target-folder', extra: { ...folder.extra, database_id: destination.databaseId },
};
const views = new Map([tab, folder, targetTab, targetFolder].map((view) => [view.view_id, view]));
const receipt = {
  row_id: rowId,
  document_id: documentId,
  database_id: destination.databaseId,
  view_id: destination.id,
  added_field_ids: [],
  omitted_field_ids: [],
};
function permission(id: string) {
  return {
    object_id: id,
    collab_type: Types.Database,
    governing_view_id: id,
    access_level: AccessLevel.ReadAndWrite,
    can_read: true,
    can_write: true,
    can_comment: true,
    can_share: false,
  };
}

const submit = (isRecording = () => false) =>
  new GridRowMove().submit(source, destination, new AbortController().signal, isRecording);

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getAxios).mockReturnValue({ post } as unknown as ReturnType<typeof getAxios>);
  jest.mocked(isTokenSessionCurrent).mockReturnValue(true);
  jest.mocked(waitForDrain).mockResolvedValue(true);
  mockPermission.mockImplementation(async (_workspace: string, id: string) => permission(id));
  loadViewMeta.mockImplementation(async (id: string) => views.get(id));
  post.mockResolvedValue(receipt);
});

it('drains both databases, the row and its document before moving exactly once', async () => {
  await expect(submit()).resolves.toBe('moved');
  expect(waitForDrain).toHaveBeenCalledWith(['source', rowId, documentId, 'target']);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0][1]).toEqual({
    destination_database_id: 'target',
    destination_view_id: 'target-grid',
    missing_properties: 'add',
  });
});

it('reports omitted properties and treats a lost receipt as unconfirmed without replaying it', async () => {
  post.mockResolvedValueOnce({ ...receipt, omitted_field_ids: ['relation'] });
  await expect(submit()).resolves.toBe('omitted');
  post.mockRejectedValueOnce(new Error('Network Error'));
  await expect(submit()).resolves.toBe('unconfirmed');
  expect(post).toHaveBeenCalledTimes(2);
});

it('stops for unsaved edits, revoked destination access or a newly locked source container', async () => {
  jest.mocked(waitForDrain).mockResolvedValueOnce(false);
  await expect(submit()).resolves.toBe('failed');
  mockPermission
    .mockResolvedValueOnce(permission('source'))
    .mockResolvedValueOnce({ ...permission('target'), can_write: false });
  await expect(submit()).resolves.toBe('failed');
  loadViewMeta.mockImplementation(async (id: string) => id === folder.view_id ? { ...folder, is_locked: true } : views.get(id));
  await expect(submit()).resolves.toBe('failed');
  expect(post).not.toHaveBeenCalled();
});

it.each([targetTab, targetFolder])('blocks a move when $view_id locks during drain', async (view) => {
  let locked = false;

  loadViewMeta.mockImplementation(async (id: string) => id === view.view_id ? { ...view, is_locked: locked } : views.get(id));
  jest.mocked(waitForDrain).mockImplementationOnce(async () => {
    locked = true;
    return true;
  });
  await expect(submit()).resolves.toBe('failed');
  expect(loadViewMeta).toHaveBeenCalledWith(view.view_id, undefined, { authoritative: true, metadataOnly: true });
  expect(post).not.toHaveBeenCalled();
});

it('rejects a destination tab that now points to another database', async () => {
  loadViewMeta.mockImplementation(async (id: string) =>
    id === destination.id ? { ...targetTab, extra: { ...targetTab.extra, database_id: 'other' } } : views.get(id)
  );
  await expect(submit()).resolves.toBe('failed');
  expect(post).not.toHaveBeenCalled();
});

it('rechecks recording, cancellation and the authenticated session while preparing a move', async () => {
  const recording = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);

  await expect(submit(recording)).resolves.toBe('failed');
  expect(recording).toHaveBeenCalledWith(documentId);
  const controller = new AbortController();
  const move = new GridRowMove().submit(source, destination, controller.signal, () => false);

  controller.abort();
  await expect(move).resolves.toBe('failed');
  jest.mocked(isTokenSessionCurrent).mockReturnValueOnce(true).mockReturnValue(false);
  await expect(submit()).resolves.toBe('failed');
  expect(post).not.toHaveBeenCalled();
});
