import { ERROR_CODE } from '@/application/constants';
import { CONNECTION_LOST, serverError } from '@/application/database-yjs/__tests__/database-documents';
import { ViewMetadataError } from '@/application/errors/view-metadata-error';
import { rowDocumentIdFromRowId } from '@/application/row-document/lifecycle';
import { loadStoredRowView } from '@/application/row-document/stored-view';
import { View } from '@/application/types';

jest.mock('@/application/services/domains', () => ({ PageService: {}, ViewService: {} }));

const ROW_ID = '7bfad25e-2ba1-4d61-8ee2-4c61099df01a';
const GONE = serverError(ERROR_CODE.RECORD_NOT_FOUND);
const REFUSED = serverError(ERROR_CODE.NOT_HAS_PERMISSION);
const STORED = { viewId: 'widget', rowId: ROW_ID, databaseId: 'tasks' };
const STORED_WITHOUT_DATABASE = { viewId: 'widget', rowId: ROW_ID };

const view = (viewId: string, extra: View['extra'] = null) => ({ view_id: viewId, extra } as View);

const grid = view('grid');
const rowPage = view(rowDocumentIdFromRowId(ROW_ID), {
  row_document: { source: { database_id: 'tasks', database_view_id: 'widget', row_id: ROW_ID } },
});

/** A workspace with these views, in which the database "tasks" opens through `openedBy`. */
function workspace(views: View[], openedBy: string | null = 'grid', failure: unknown = GONE) {
  return {
    loadView: jest.fn(async (viewId: string) => {
      const found = views.find(({ view_id }) => view_id === viewId);

      if (!found) throw viewId === STORED.viewId ? failure : REFUSED;
      return found;
    }),
    getViewIdFromDatabaseId: jest.fn(async (databaseId: string) => (databaseId === 'tasks' ? openedBy : null)),
  };
}

describe('the view that was stored with a row', () => {
  it('stays the view of the row while it exists', async () => {
    const lookup = workspace([view('widget'), grid, rowPage]);

    expect((await loadStoredRowView(STORED, lookup)).view_id).toBe('widget');
    expect(lookup.loadView.mock.calls).toEqual([['widget']]);
    expect(lookup.getViewIdFromDatabaseId).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ['the server', GONE],
    ['a server that answers with an HTTP status', { code: 404, message: '', sourceDomain: 'http', httpStatus: 404 }],
    ['the list of pages', new ViewMetadataError('not_found')],
    ['the trash', new ViewMetadataError('in_trash')],
  ])('gives way to another view of the database when %s says that it is gone', async (_source, error) => {
    expect(await loadStoredRowView(STORED, workspace([grid], 'grid', error))).toBe(grid);
  });

  it('is named as gone, so that an older list does not answer with it', async () => {
    const lookup = workspace([grid]);

    lookup.getViewIdFromDatabaseId.mockImplementation(async (_databaseId: string, goneViewId?: string) =>
      goneViewId === 'widget' ? 'grid' : 'widget'
    );
    expect(await loadStoredRowView(STORED, lookup)).toBe(grid);
  });

  it('finds the database through the page of the row when only the row was stored', async () => {
    expect(await loadStoredRowView(STORED_WITHOUT_DATABASE, workspace([grid, rowPage]))).toBe(grid);
  });

  it.each<[string, { viewId: string; rowId: string; databaseId?: string }, ReturnType<typeof workspace>]>([
    ['the row has no page', STORED_WITHOUT_DATABASE, workspace([grid])],
    ['the id belongs to a block', { viewId: 'widget', rowId: 'block' }, workspace([grid])],
    ['the database has no view', STORED, workspace([grid], null)],
    ['the database only knows the stored view', STORED, workspace([grid], 'widget')],
    ['the other view cannot be opened', STORED, workspace([], 'grid')],
  ])('keeps its failure when %s', async (_reason, stored, lookup) => {
    await expect(loadStoredRowView(stored, lookup)).rejects.toBe(GONE);
  });

  it.each<[string, unknown]>([
    ['access is refused', REFUSED],
    ['the connection is lost', CONNECTION_LOST],
  ])('is not replaced when %s', async (_reason, error) => {
    const lookup = workspace([grid, rowPage], 'grid', error);

    await expect(loadStoredRowView(STORED, lookup)).rejects.toBe(error);
    expect(lookup.loadView).toHaveBeenCalledTimes(1);
    expect(lookup.getViewIdFromDatabaseId).not.toHaveBeenCalled();
  });
});
