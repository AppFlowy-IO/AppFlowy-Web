import { act, render } from '@testing-library/react';
import * as Y from 'yjs';

import { DatabaseContext, DatabaseContextState, RowMetaKey } from '@/application/database-yjs';
import { getMetaIdMap } from '@/application/database-yjs/row_meta';
import { getActiveRowPage } from '@/application/row-document/row-page-state';
import { YDoc, YjsDatabaseKey, YjsEditorKey } from '@/application/types';

import DatabaseRowHeader from '../DatabaseRowHeader';

const rowId = 'c570d6fd-4ec2-4ce9-9c2f-2bca48174007';

jest.mock('@/application/database-yjs', () => ({
  ...jest.requireActual('@/application/database-yjs'),
  useCellSelector: ({ fieldId }: { fieldId: string }) => ({ data: fieldId === 'title' ? 'Pipeline' : '' }),
  usePropertiesSelector: () => ({ properties: [] }),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateRowMetaDispatch: () => jest.fn() }));
jest.mock('@/components/app/app.hooks', () => ({ useAIEnabled: () => true }));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => undefined }));
jest.mock('@/components/global-comment/utils', () => ({ getScrollParent: () => null }));
jest.mock('@/components/view-meta/ViewCoverActions', () => () => null);
jest.mock('@/components/_shared/image-render/ImageRender', () => () => null);
jest.mock('../Title', () => () => null);

function renderHeader({ fullPage = true, withPrimaryField = true, activeViewId = 'view' } = {}) {
  const databaseDoc = new Y.Doc() as YDoc;
  const rowDoc = new Y.Doc() as YDoc;
  const database = new Y.Map();
  const fields = new Y.Map();
  const views = new Y.Map([
    ['view', new Y.Map()],
    ['widget-view', new Y.Map([[YjsDatabaseKey.dashboard_owner, 'dashboard']])],
  ]);
  const onRendered = jest.fn();
  const context: DatabaseContextState = {
    databaseDoc,
    rowMap: { [rowId]: rowDoc },
    activeViewId,
    databasePageId: 'page',
    workspaceId: 'workspace',
    readOnly: false,
    isDatabaseRowPage: fullPage,
    onRendered,
  };

  databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
  database.set(YjsDatabaseKey.id, 'database');
  database.set(YjsDatabaseKey.fields, fields);
  database.set(YjsDatabaseKey.views, views);

  const addPrimaryField = () => fields.set('title', new Y.Map([[YjsDatabaseKey.is_primary, true]]));
  const addRowMeta = (empty: boolean) => {
    const key = getMetaIdMap(rowId).get(RowMetaKey.IsDocumentEmpty)!;

    rowDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.meta, new Y.Map([[key, empty]]));
  };

  if (withPrimaryField) addPrimaryField();
  const { unmount } = render(
    <DatabaseContext.Provider value={context}>
      <DatabaseRowHeader rowId={rowId} />
    </DatabaseContext.Provider>
  );

  return { onRendered, addPrimaryField, addRowMeta, unmount };
}

it.each([true, false])('enables full-page actions without a body editor (isEmptyDocument=%s)', (isEmptyDocument) => {
  const { onRendered, addRowMeta, unmount } = renderHeader();

  expect(onRendered).not.toHaveBeenCalled();
  act(() => addRowMeta(isEmptyDocument));
  expect(onRendered).toHaveBeenCalledTimes(1);
  expect(getActiveRowPage()).toMatchObject({
    rowId,
    documentId: getMetaIdMap(rowId).get(RowMetaKey.DocumentId),
    title: 'Pipeline',
    hasDocument: !isEmptyDocument,
  });
  unmount();
  expect(getActiveRowPage()).toBeNull();
});

it('enables full-page actions when the primary field syncs after the row metadata', () => {
  const { onRendered, addPrimaryField, addRowMeta } = renderHeader({ withPrimaryField: false });

  act(() => addRowMeta(true));
  expect(onRendered).not.toHaveBeenCalled();
  act(() => {
    addPrimaryField();
  });
  expect(onRendered).toHaveBeenCalledTimes(1);
  expect(getActiveRowPage()).toMatchObject({ rowId, title: 'Pipeline' });
});

it.each(['view', 'widget-view'])('names a view that stays for the actions of a page opened in %s', (activeViewId) => {
  const { addRowMeta } = renderHeader({ activeViewId });

  act(() => addRowMeta(true));
  expect(getActiveRowPage()?.source).toEqual({ database_id: 'database', database_view_id: 'view', row_id: rowId });
});

it('leaves the page actions alone when previewing a row', () => {
  const { onRendered, addRowMeta } = renderHeader({ fullPage: false });

  act(() => addRowMeta(true));
  expect(getActiveRowPage()).toBeNull();
  expect(onRendered).not.toHaveBeenCalled();
});
