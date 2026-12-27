import { fireEvent, render } from '@testing-library/react';

import { DatabaseContextState } from '@/application/database-yjs';
import { publishedDatabasePayload } from '@/application/publish-snapshot/__fixtures__/published-page-snapshots';
import { createDatabaseYjsRenderDocsFromSnapshot } from '@/application/publish-snapshot/database-yjs-render-bridge';
import { normalizePublishedPageSnapshot } from '@/application/publish-snapshot/normalize';
import { UIVariant } from '@/application/types';
import { Database } from '@/components/database';

import { DatabaseContent } from '../DatabaseContent';

import type { ComponentProps } from 'react';

jest.mock('@/components/database', () => ({
  Database: jest.fn(() => <div data-testid='database' />),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback?: string) => fallback ?? _key,
  }),
}));

describe('DatabaseContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reserves the configured height only while database metadata loads', () => {
    const props: ComponentProps<typeof DatabaseContent> = {
      baseViewId: 'view-id',
      selectedViewId: null,
      hasDatabase: false,
      notFound: false,
      deletionStatus: null,
      paddingStart: 0,
      paddingEnd: 0,
      width: 800,
      doc: null,
      workspaceId: 'workspace-id',
      onOpenRowPage: jest.fn(),
      loadViewMeta: jest.fn(),
      databaseName: '',
      visibleViewIds: [],
      onChangeView: jest.fn(),
      context: { variant: UIVariant.App } as DatabaseContextState,
      databaseReadOnly: true,
      databaseCanWrite: false,
      databaseCanShare: false,
      fixedHeight: 420,
    };
    const { container, rerender } = render(<DatabaseContent {...props} />);

    expect((container.firstElementChild as HTMLElement).style.height).toBe('420px');
    rerender(<DatabaseContent {...props} notFound />);
    expect((container.firstElementChild as HTMLElement).style.height).toBe('');
  });

  it('passes published database row docs into embedded publish databases', () => {
    const snapshot = normalizePublishedPageSnapshot(publishedDatabasePayload);

    if (snapshot.kind !== 'database') {
      throw new Error('Expected database snapshot fixture');
    }

    const { doc, rowMap } = createDatabaseYjsRenderDocsFromSnapshot(snapshot);
    const context = {
      readOnly: true,
      databaseDoc: doc,
      databasePageId: snapshot.view.viewId,
      activeViewId: snapshot.database.activeViewId,
      rowMap: null,
      workspaceId: 'publish',
      variant: UIVariant.Publish,
    } as DatabaseContextState;

    render(
      <DatabaseContent
        baseViewId={snapshot.view.viewId}
        selectedViewId={snapshot.database.activeViewId}
        hasDatabase={true}
        notFound={false}
        deletionStatus='none'
        paddingStart={0}
        paddingEnd={0}
        width={800}
        doc={doc}
        workspaceId='publish'
        onOpenRowPage={jest.fn()}
        loadViewMeta={jest.fn()}
        databaseName={snapshot.view.name}
        visibleViewIds={snapshot.database.visibleViewIds}
        onChangeView={jest.fn()}
        context={context}
        databaseReadOnly={true}
        databaseCanWrite={false}
        databaseCanShare={false}
      />
    );

    expect(Database).toHaveBeenCalled();
    expect((Database as jest.Mock).mock.calls[0][0]).toEqual(
      expect.objectContaining({
        doc,
        initialRowMap: rowMap,
        activeViewId: snapshot.database.activeViewId,
        variant: UIVariant.Publish,
      })
    );
  });

  it('unmounts loaded embedded data on revocation and remounts only when granted again', () => {
    const snapshot = normalizePublishedPageSnapshot(publishedDatabasePayload);

    if (snapshot.kind !== 'database') throw new Error('Expected database snapshot');
    const { doc } = createDatabaseYjsRenderDocsFromSnapshot(snapshot);
    const props: ComponentProps<typeof DatabaseContent> = {
      baseViewId: snapshot.view.viewId,
      selectedViewId: snapshot.database.activeViewId,
      hasDatabase: true,
      notFound: false,
      deletionStatus: 'none',
      paddingStart: 0,
      paddingEnd: 0,
      width: 800,
      doc,
      workspaceId: 'workspace-id',
      onOpenRowPage: jest.fn(),
      loadViewMeta: jest.fn(),
      databaseName: 'Hiring',
      visibleViewIds: snapshot.database.visibleViewIds,
      onChangeView: jest.fn(),
      context: { variant: UIVariant.App } as DatabaseContextState,
      databaseReadOnly: true,
      databaseCanWrite: false,
      databaseCanShare: false,
    };
    const { queryByTestId, getByText, rerender } = render(<DatabaseContent {...props} />);

    expect(queryByTestId('database')).toBeTruthy();
    rerender(<DatabaseContent {...props} access={{ settled: false, canRead: false }} />);
    expect(queryByTestId('database')).toBeNull();
    const retryPermission = jest.fn();

    rerender(<DatabaseContent {...props} access={{ settled: false, canRead: false, retryPermission }} />);
    expect(queryByTestId('database')).toBeNull();
    expect(getByText(/Could not check access/)).toBeTruthy();
    fireEvent.click(getByText('Retry'));
    expect(retryPermission).toHaveBeenCalledTimes(1);
    rerender(<DatabaseContent {...props} access={{ settled: true, canRead: false }} />);
    expect(queryByTestId('database')).toBeNull();
    expect(getByText(/permission to view/)).toBeTruthy();
    // The permissions endpoint also fails when the source no longer exists.
    rerender(<DatabaseContent {...props} notFound deletionStatus='deleted' access={{ settled: true, canRead: false }} />);
    expect(queryByTestId('database')).toBeNull();
    expect(getByText(/permanently deleted/)).toBeTruthy();
    rerender(<DatabaseContent {...props} notFound deletionStatus='inTrash' access={{ settled: false, retryPermission }} />);
    expect(queryByTestId('database')).toBeNull();
    expect(getByText(/in Trash/)).toBeTruthy();
    rerender(<DatabaseContent {...props} noAccess />);
    expect(queryByTestId('database')).toBeNull();
    expect(getByText(/permission to view/)).toBeTruthy();
    rerender(<DatabaseContent {...props} access={{ settled: true, canRead: true }} />);
    expect(queryByTestId('database')).toBeTruthy();
  });

  it('shows a no-access message instead of the generic error for permission failures', () => {
    const context = {
      readOnly: true,
      workspaceId: 'workspace-id',
      variant: UIVariant.App,
    } as DatabaseContextState;

    const { getByText } = render(
      <DatabaseContent
        baseViewId='view-id'
        selectedViewId={null}
        hasDatabase={false}
        notFound={true}
        noAccess={true}
        deletionStatus={null}
        paddingStart={0}
        paddingEnd={0}
        width={800}
        doc={null}
        workspaceId='workspace-id'
        onOpenRowPage={jest.fn()}
        loadViewMeta={jest.fn()}
        databaseName=''
        visibleViewIds={[]}
        onChangeView={jest.fn()}
        context={context}
        databaseReadOnly={true}
        databaseCanWrite={false}
        databaseCanShare={false}
      />
    );

    expect(getByText("You don't have permission to view this database")).toBeTruthy();
    expect(Database).not.toHaveBeenCalled();
  });

  it('passes source-scoped permissions after the parent context spread', () => {
    const snapshot = normalizePublishedPageSnapshot(publishedDatabasePayload);

    if (snapshot.kind !== 'database') {
      throw new Error('Expected database snapshot fixture');
    }

    const { doc } = createDatabaseYjsRenderDocsFromSnapshot(snapshot);
    const parentContext = {
      readOnly: false,
      canWrite: true,
      canShare: false,
      workspaceId: 'workspace-id',
      variant: UIVariant.App,
    } as DatabaseContextState;

    render(
      <DatabaseContent
        baseViewId={snapshot.view.viewId}
        selectedViewId={snapshot.database.activeViewId}
        hasDatabase={true}
        notFound={false}
        deletionStatus='none'
        paddingStart={0}
        paddingEnd={0}
        width={800}
        doc={doc}
        workspaceId='workspace-id'
        onOpenRowPage={jest.fn()}
        loadViewMeta={jest.fn()}
        databaseName={snapshot.view.name}
        visibleViewIds={snapshot.database.visibleViewIds}
        onChangeView={jest.fn()}
        context={parentContext}
        databaseReadOnly={true}
        databaseCanWrite={false}
        databaseCanShare={true}
      />
    );

    expect((Database as jest.Mock).mock.calls[0][0]).toEqual(
      expect.objectContaining({
        readOnly: true,
        canWrite: false,
        canShare: true,
      })
    );
  });
});
