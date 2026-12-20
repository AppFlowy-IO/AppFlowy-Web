import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import en from '@/@types/translations/en.json';
import { useDatabaseContext } from '@/application/database-yjs';
import { RelationLimit } from '@/application/database-yjs/fields/relation/relation.type';
import { getWorkspaceDatabaseCatalog } from '@/application/services/domains/view';
import { WorkspaceDatabaseWithViews } from '@/application/services/services.type';
import { View, ViewLayout } from '@/application/types';
import { RelationCreationDialog } from '@/components/database/components/property/relation/RelationCreationDialog';

import type { ReactNode } from 'react';

jest.mock('@/application/database-yjs', () => ({
  useDatabaseContext: jest.fn(),
}));

jest.mock('@/application/services/domains/view', () => ({
  databaseCatalogViewToView: (databaseId: string, view: WorkspaceDatabaseWithViews['views'][number]) => ({
    view_id: view.view_id,
    name: view.name,
    icon: view.icon,
    layout: view.layout,
    extra: {
      database_id: databaseId,
      embedded: view.embedded,
      is_database_container: view.is_container,
      is_space: false,
    },
    children: [],
    is_published: false,
    is_private: false,
    parent_view_id: view.parent_view_id ?? undefined,
  }),
  getDatabaseContainerEntries: (databases: WorkspaceDatabaseWithViews[]) =>
    databases.flatMap((database) => {
      const container = database.views.find((view) => view.is_container);
      const primaryView =
        database.views.find((view) => !view.is_container && !view.embedded) ??
        database.views.find((view) => !view.is_container);

      return container && primaryView ? [{ databaseId: database.database_id, container, primaryView }] : [];
    }),
  getDatabasePrimaryView: (database: WorkspaceDatabaseWithViews) =>
    database.views.find((view) => !view.is_container && !view.embedded) ??
    database.views.find((view) => !view.is_container),
  getWorkspaceDatabaseCatalog: jest.fn(),
}));

// Resolve against the real bundle so the assertions below read as the copy the
// user actually sees, and so a missing key fails the test instead of silently
// falling back to an inline default.
function translate(key: string, options?: Record<string, unknown>) {
  const resolved = key
    .split('.')
    .reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as never)[part] : undefined), en);

  if (typeof resolved !== 'string') return (options?.defaultValue as string) ?? key;

  return resolved.replace(/{{(\w+)}}/g, (_match, name: string) => String(options?.[name] ?? ''));
}

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: translate }),
}));

jest.mock('@/components/_shared/modal', () => ({
  NormalModal: ({ children, open }: { children: ReactNode; open: boolean }) =>
    open ? <div data-testid='relation-modal'>{children}</div> : null,
}));

jest.mock('@/components/_shared/view-icon/PageIcon', () => ({
  __esModule: true,
  default: () => <span data-testid='page-icon' />,
}));

jest.mock('@/application/database-yjs/dispatch', () => ({
  useUpdatePropertyIconDispatch: () => jest.fn(),
}));

jest.mock('@/components/database/components/field/FieldCustomIcon', () => ({
  __esModule: true,
  default: () => <span data-testid='field-custom-icon' />,
}));

jest.mock('src/components/_shared/cutsom-icon/CustomIconPopover', () => ({
  CustomIconPopover: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

function makeView({
  viewId,
  name,
  databaseId,
  parentViewId,
  isContainer = false,
}: {
  viewId: string;
  name: string;
  databaseId: string;
  parentViewId?: string;
  isContainer?: boolean;
}): View {
  return {
    view_id: viewId,
    parent_view_id: parentViewId,
    name,
    layout: ViewLayout.Grid,
    children: [],
    icon: null,
    extra: {
      is_space: false,
      database_id: databaseId,
      is_database_container: isContainer,
    },
    is_published: false,
    is_private: false,
  };
}

const currentGrid = makeView({
  viewId: 'current-grid',
  name: 'Grid',
  databaseId: 'current-database',
  parentViewId: 'current-container',
});
const currentContainer = makeView({
  viewId: 'current-container',
  name: 'To-dos',
  databaseId: 'current-database',
  isContainer: true,
});
const relatedGrid = makeView({
  viewId: 'related-grid',
  name: 'Grid',
  databaseId: 'related-database',
  parentViewId: 'related-container',
});
const relatedContainer = makeView({
  viewId: 'related-container',
  name: 'Product roadmap',
  databaseId: 'related-database',
  isContainer: true,
});

const defaultViewsById: Record<string, View> = {
  [currentGrid.view_id]: currentGrid,
  [currentContainer.view_id]: currentContainer,
  [relatedGrid.view_id]: relatedGrid,
  [relatedContainer.view_id]: relatedContainer,
};

function mockViews(viewsById: Record<string, View>) {
  const viewsByDatabaseId = new Map<string, View[]>();

  for (const view of Object.values(viewsById)) {
    const databaseId = view.extra?.database_id;

    if (!databaseId) continue;
    const views = viewsByDatabaseId.get(databaseId) ?? [];

    views.push(view);
    viewsByDatabaseId.set(databaseId, views);
  }

  jest.mocked(getWorkspaceDatabaseCatalog).mockResolvedValue(
    Array.from(viewsByDatabaseId.entries()).map(([databaseId, views]) => ({
      database_id: databaseId,
      views: views.map((view) => ({
        view_id: view.view_id,
        layout: view.layout,
        is_container: Boolean(view.extra?.is_database_container),
        embedded: Boolean(view.extra?.embedded),
        name: view.name,
        icon: view.icon,
        parent_view_id: view.parent_view_id ?? null,
      })),
    }))
  );
}

function mockContext({
  viewsById = defaultViewsById,
  databasePageId = currentGrid.view_id,
  loadViewMeta = jest.fn(async (viewId: string) => viewsById[viewId] ?? null),
  loadViews = jest.fn(async () => Object.values(viewsById)),
}: {
  viewsById?: Record<string, View>;
  databasePageId?: string;
  loadViewMeta?: jest.Mock;
  loadViews?: jest.Mock;
} = {}) {
  (useDatabaseContext as jest.Mock).mockReturnValue({
    workspaceId: 'workspace-1',
    databaseDoc: { guid: 'current-database' },
    databasePageId,
    loadViewMeta,
    loadViews,
  });

  return loadViewMeta;
}

function fieldNameValue() {
  return screen.getByTestId<HTMLInputElement>('relation-field-name-input').value;
}

function reciprocalNameValue() {
  return screen.getByTestId<HTMLInputElement>('relation-reciprocal-name-input').value;
}

function renderDialog(onCreate = jest.fn()) {
  render(
    <RelationCreationDialog
      open
      fieldId='field-1'
      initialFieldName='Relation'
      onOpenChange={jest.fn()}
      onCreate={onCreate}
    />
  );

  return onCreate;
}

/** The candidate list lives in a closed dropdown, exactly as on desktop. */
async function openDatabaseDropdown() {
  fireEvent.click(await screen.findByTestId('relation-database-trigger'));
}

describe('RelationCreationDialog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('lists every database under its own container name', async () => {
    mockViews(defaultViewsById);
    const loadViewMeta = mockContext();

    renderDialog();
    await openDatabaseDropdown();

    const currentCandidate = await screen.findByTestId('relation-candidate-current-database');
    const relatedCandidate = await screen.findByTestId('relation-candidate-related-database');

    // Keep the actual title visible alongside the current database marker.
    expect(currentCandidate.textContent).toContain('To-dos');
    expect(relatedCandidate.textContent).toContain('Product roadmap');
    expect(currentCandidate.textContent).not.toContain('Grid');
    expect(relatedCandidate.textContent).not.toContain('Grid');

    expect(getWorkspaceDatabaseCatalog).toHaveBeenCalledWith('workspace-1');
    expect(loadViewMeta).not.toHaveBeenCalled();
  });

  it('marks the current database before choosing between two identical names and paths', async () => {
    const viewsById = {
      ...defaultViewsById,
      [relatedContainer.view_id]: { ...relatedContainer, name: currentContainer.name },
    };

    mockViews(viewsById);
    mockContext({ viewsById });
    renderDialog();
    await openDatabaseDropdown();

    const current = await screen.findByTestId('relation-candidate-current-database');
    const other = screen.getByTestId('relation-candidate-related-database');

    expect(current.textContent).toContain('To-dos');
    expect(other.textContent).toContain('To-dos');
    expect(current.textContent).toContain('This database');
    expect(other.textContent).not.toContain('This database');
  });

  it('captions each database with where it lives, eliding a deep path', async () => {
    const space = makeView({ viewId: 'space', name: 'General', databaseId: '' });
    const projects = makeView({ viewId: 'projects', name: 'Projects', databaseId: '' });

    mockViews(defaultViewsById);
    mockContext({
      loadViews: jest.fn(async () => [
        {
          ...space,
          children: [
            { ...currentContainer, children: [currentGrid] },
            { ...projects, children: [{ ...relatedContainer, children: [relatedGrid] }] },
          ],
        },
      ]),
    });

    renderDialog();
    await openDatabaseDropdown();

    // Desktop's `DatabaseMetaItem` puts `ViewAncestorState.pathString` under
    // the name, the same text the relation field's own picker shows.
    expect((await screen.findByTestId('relation-database-path-current-database')).textContent).toBe(
      'General / To-dos'
    );
    expect(screen.getByTestId('relation-database-path-related-database').textContent).toBe(
      'General / ... / Product roadmap'
    );
    expect(screen.getByTestId('relation-candidate-related-database').textContent).toContain('Product roadmap');
  });

  it('keeps the candidate list closed until the trigger is used', async () => {
    mockViews(defaultViewsById);
    mockContext();

    renderDialog();

    await screen.findByTestId('relation-database-trigger');
    expect(screen.queryByTestId('relation-candidate-related-database')).toBeNull();
    expect(screen.getByTestId('relation-database-trigger').textContent).toContain('Select a database...');

    await openDatabaseDropdown();
    expect(screen.queryByTestId('relation-candidate-related-database')).not.toBeNull();
  });

  it('names the property after the target database when one is picked', async () => {
    mockViews(defaultViewsById);
    mockContext();
    const onCreate = renderDialog();

    await openDatabaseDropdown();
    fireEvent.click(await screen.findByTestId('relation-candidate-related-database'));

    // Selecting closes the dropdown and fills the trigger and the name field.
    await waitFor(() => expect(screen.queryByTestId('relation-candidate-related-database')).toBeNull());
    expect(screen.getByTestId('relation-database-trigger').textContent).toContain('Product roadmap');
    expect(fieldNameValue()).toBe('Product roadmap');

    // Enabling two-way names the reciprocal after the SOURCE database.
    fireEvent.click(screen.getByTestId('relation-two-way-switch'));

    expect(screen.getByText('Property name in related database')).not.toBeNull();
    expect(reciprocalNameValue()).toBe('To-dos');

    expect(onCreate).not.toHaveBeenCalled();
  });

  it('uses the self-relation copy when the current database is picked', async () => {
    mockViews(defaultViewsById);
    mockContext();
    renderDialog();

    await openDatabaseDropdown();
    fireEvent.click(await screen.findByTestId('relation-candidate-current-database'));

    await waitFor(() => expect(screen.queryByTestId('relation-candidate-current-database')).toBeNull());
    expect(screen.getByTestId('relation-database-trigger').textContent).toContain('This database');
    expect(fieldNameValue()).toBe('Related To-dos');

    fireEvent.click(screen.getByTestId('relation-two-way-switch'));

    expect(screen.getByText('Inverse related property name')).not.toBeNull();
    expect(reciprocalNameValue()).toBe('Related back to To-dos');
    const inverse = screen.getByTestId<HTMLInputElement>('relation-reciprocal-name-input');

    expect(inverse.classList.contains('w-full')).toBe(true);
    fireEvent.change(inverse, { target: { value: '参照元のプロジェクト' } });
    expect(inverse.title).toBe('参照元のプロジェクト');
  });

  it('resolves the current database when opened from a secondary view', async () => {
    const currentBoard = makeView({
      viewId: 'current-board',
      name: 'Board',
      databaseId: 'current-database',
      parentViewId: 'current-container',
    });
    const viewsById = { ...defaultViewsById, [currentBoard.view_id]: currentBoard };

    mockViews(viewsById);
    mockContext({ viewsById, databasePageId: currentBoard.view_id });

    renderDialog();
    await openDatabaseDropdown();
    fireEvent.click(await screen.findByTestId('relation-candidate-current-database'));

    expect(screen.getByTestId('relation-database-trigger').textContent).toContain('This database');
    expect(fieldNameValue()).toBe('Related To-dos');
  });

  it('keeps the limit trigger in place until a click switches dropdowns', async () => {
    mockViews(defaultViewsById);
    mockContext();
    renderDialog();
    await openDatabaseDropdown();

    const candidate = await screen.findByTestId('relation-candidate-related-database');
    const limit = screen.getByTestId('relation-limit-trigger');

    // Removing the in-flow list before mouseup moves the trigger away from the pointer.
    fireEvent.mouseDown(limit);
    expect(candidate.isConnected).toBe(true);
    fireEvent.mouseUp(limit);
    fireEvent.click(limit);

    expect(candidate.isConnected).toBe(false);
    expect(screen.getByTestId(`relation-limit-option-${RelationLimit.OneOnly}`)).not.toBeNull();
  });

  it('offers both limit options and defaults to no limit', async () => {
    mockViews(defaultViewsById);
    mockContext();

    renderDialog();

    const trigger = await screen.findByTestId('relation-limit-trigger');

    expect(trigger.textContent).toContain('No limit');

    fireEvent.click(trigger);
    fireEvent.click(screen.getByTestId(`relation-limit-option-${RelationLimit.OneOnly}`));

    await waitFor(() => expect(screen.queryByTestId(`relation-limit-option-${RelationLimit.OneOnly}`)).toBeNull());
    expect(screen.getByTestId('relation-limit-trigger').textContent).toContain('1 page only');
  });

  it('does not list a database view when the server has no container for it', async () => {
    jest.mocked(getWorkspaceDatabaseCatalog).mockResolvedValue([
      {
        database_id: 'related-database',
        views: [
          {
            view_id: 'related-grid',
            layout: ViewLayout.Grid,
            is_container: false,
            embedded: false,
            name: 'Grid',
            icon: null,
            parent_view_id: null,
          },
        ],
      },
    ]);
    mockContext({ loadViews: jest.fn().mockResolvedValue([]) });

    renderDialog();
    await openDatabaseDropdown();

    expect(await screen.findByText(translate('grid.relation.emptySearchResult'))).not.toBeNull();
    expect(screen.queryByTestId('relation-candidate-related-database')).toBeNull();
  });
});
