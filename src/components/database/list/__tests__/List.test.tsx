import { act, fireEvent, render, screen } from '@testing-library/react';

import { useDatabaseContext, useFieldsSelector, useReadOnly, useSortsSelector } from '@/application/database-yjs';

import { List } from '../List';

const grouping = {
  activeGroupIds: [],
  groups: [],
  hideEmptyGroups: true,
  isGrouped: false,
  ready: true,
  rowOrders: Array.from({ length: 100 }, (_, index) => ({ height: 36, id: `row-${index + 1}` })),
  unavailable: false,
  visibleGroups: [],
};
const mockCreateRow = jest.fn();
let mockSearchQuery = '';

jest.mock('@/application/database-yjs', () => ({
  FieldVisibility: { AlwaysHidden: 2, AlwaysShown: 0, HideWhenEmpty: 1 },
  isAIFieldType: () => false,
  useDatabaseContext: jest.fn(),
  useDatabaseSearchQuery: () => mockSearchQuery,
  useFieldsSelector: jest.fn(),
  useReadOnly: jest.fn(),
  useSortsSelector: jest.fn(),
}));

jest.mock('@/application/database-yjs/dispatch', () => ({
  useNewRowDispatch: () => mockCreateRow,
  useReorderRowDispatch: () => jest.fn(),
}));

jest.mock('@/components/app/app.hooks', () => ({
  useAIEnabled: () => true,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('../ListGroupingContext', () => ({
  ListGroupingProvider: ({ children }: { children: React.ReactNode }) => children,
  useListGrouping: () => grouping,
}));

jest.mock('../ListRow', () => {
  const { useListRowLayout } = jest.requireActual<typeof import('../ListRowLayout')>('../ListRowLayout');

  return {
    ListRow: ({
      fields,
      reorderable,
      rowId,
    }: {
      fields: Array<{ fieldId: string }>;
      reorderable: boolean;
      rowId: string;
    }) => (
      <div
        data-field-ids={fields.map((field) => field.fieldId).join(',')}
        data-layout={useListRowLayout()}
        data-reorderable={String(reorderable)}
        data-testid={`list-row-${rowId}`}
      />
    ),
  };
});

jest.mock('../ListGroup', () => ({
  ListGroupFooter: ({ groupId }: { groupId: string }) => <div data-testid={`list-group-footer-${groupId}`} />,
  ListGroupHeader: ({ group }: { group: { id: string } }) => <div data-testid={`list-group-header-${group.id}`} />,
  ListGroupSeparator: () => <div data-testid='list-group-separator' />,
}));

const mockUseDatabaseContext = useDatabaseContext as jest.MockedFunction<typeof useDatabaseContext>;
const mockUseFieldsSelector = useFieldsSelector as jest.MockedFunction<typeof useFieldsSelector>;
const mockUseReadOnly = useReadOnly as jest.MockedFunction<typeof useReadOnly>;
const mockUseSortsSelector = useSortsSelector as jest.MockedFunction<typeof useSortsSelector>;

const defaultListFields = [
  { fieldId: 'name', fieldType: 0, isPrimary: true, visibility: 0 },
  { fieldId: 'type', fieldType: 3, isPrimary: false, visibility: 0 },
  { fieldId: 'done', fieldType: 5, isPrimary: false, visibility: 0 },
  { fieldId: 'notes', fieldType: 0, isPrimary: false, visibility: 2 },
] as ReturnType<typeof useFieldsSelector>;
const allVisibleListFields = defaultListFields.map((field) => ({ ...field, visibility: 0 })) as ReturnType<
  typeof useFieldsSelector
>;

describe('List incremental rendering', () => {
  const onRendered = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockSearchQuery = '';
    grouping.isGrouped = false;
    grouping.unavailable = false;
    grouping.visibleGroups = [];
    grouping.rowOrders = Array.from({ length: 100 }, (_, index) => ({ height: 36, id: `row-${index + 1}` }));
    mockUseDatabaseContext.mockReturnValue({
      activeViewId: 'list-view',
      isDocumentBlock: true,
      onRendered,
      paddingEnd: 96,
      paddingStart: 96,
    } as ReturnType<typeof useDatabaseContext>);
    mockUseReadOnly.mockReturnValue(false);
    mockUseSortsSelector.mockReturnValue([]);
    mockUseFieldsSelector.mockReturnValue([{ fieldId: 'title', fieldType: 0, isPrimary: true }] as ReturnType<
      typeof useFieldsSelector
    >);
    mockCreateRow.mockResolvedValue('new-row');
  });

  it('replaces the rows and the new row with "No results" when a search matches nothing (WP09)', () => {
    mockSearchQuery = 'zzqx';
    grouping.rowOrders = [];
    render(<List />);

    expect(screen.getByTestId('database-search-empty-state').getAttribute('role')).toBe('status');
    expect(screen.queryByTestId('list-new-row')).toBeNull();
    expect(screen.queryAllByTestId(/^list-row-row-/)).toHaveLength(0);
  });

  it('keeps an empty list without a search as it is (no search empty state)', () => {
    grouping.rowOrders = [];
    render(<List />);

    expect(screen.queryByTestId('database-search-empty-state')).toBeNull();
  });

  it('database_list_load_more.dart: list view shows imported rows (seeded 100-row Web equivalent)', () => {
    render(<List />);

    expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(50);
    expect(screen.getByTestId('list-row-row-1')).toBeTruthy();
    expect(screen.getByTestId('list-row-row-50')).toBeTruthy();
    expect(screen.getByTestId('list-load-more').textContent).toContain('50');

    fireEvent.click(screen.getByTestId('list-load-more'));

    expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(100);
    expect(screen.queryByTestId('list-load-more')).toBeNull();
    expect(onRendered).toHaveBeenCalled();
  });

  it('says that the statuses of the groups cannot be read, in place of empty groups', () => {
    grouping.isGrouped = true;
    grouping.unavailable = true;
    grouping.visibleGroups = [{ id: 'verified', rows: [] }] as never;
    render(<List />);

    expect(screen.getByRole('status').textContent).toBe('grid.verification.unavailable');
    expect(screen.queryByTestId('list-group-header-verified')).toBeNull();
  });

  it('keeps embedded Flutter initial loading outside row insets with 30px top padding', () => {
    grouping.rowOrders = undefined;
    render(<List />);

    const list = screen.getByTestId('database-list');
    const indicator = screen.getByRole('status', { name: 'Loading rows' });

    expect(indicator.parentElement).toBe(list);
    expect(indicator.className).toContain('pt-[30px]');
    expect(indicator.className).not.toContain('h-full');
    expect(mockUseSortsSelector).not.toHaveBeenCalled();
  });

  it('expands Flutter initial loading to center vertically in a standalone List', () => {
    grouping.rowOrders = undefined;
    mockUseDatabaseContext.mockReturnValue({
      activeViewId: 'list-view',
      isDocumentBlock: false,
      onRendered,
      paddingEnd: 96,
      paddingStart: 96,
    } as ReturnType<typeof useDatabaseContext>);
    render(<List />);

    const indicator = screen.getByRole('status', { name: 'Loading rows' });

    expect(indicator.className).toContain('h-full');
    expect(indicator.className).toContain('items-center');
    expect(indicator.className).toContain('pt-[30px]');
  });

  it("database_list_load_more.dart: scroll through list view loads all 100 rows at Flutter's 200px threshold", () => {
    mockUseDatabaseContext.mockReturnValue({
      activeViewId: 'list-view',
      isDocumentBlock: false,
      onRendered,
      paddingEnd: 96,
      paddingStart: 96,
    } as ReturnType<typeof useDatabaseContext>);
    render(<List />);

    const list = screen.getByTestId('database-list');

    Object.defineProperties(list, {
      clientHeight: { configurable: true, value: 600 },
      scrollHeight: { configurable: true, value: 2000 },
      scrollTop: { configurable: true, value: 1250 },
    });

    expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(50);
    fireEvent.scroll(list);
    expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(100);
    expect(screen.queryByLabelText('Loading more rows')).toBeNull();
  });

  it('fills a tall standalone viewport even when the initial 50 rows cannot emit a scroll event', () => {
    const clientHeightDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    const scrollHeightDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');

    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 2_000 });
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 1_800 });
    mockUseDatabaseContext.mockReturnValue({
      activeViewId: 'list-view',
      isDocumentBlock: false,
      onRendered,
      paddingEnd: 96,
      paddingStart: 96,
    } as ReturnType<typeof useDatabaseContext>);

    try {
      render(<List />);
      expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(100);
    } finally {
      if (clientHeightDescriptor) {
        Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientHeightDescriptor);
      } else {
        delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
      }

      if (scrollHeightDescriptor) {
        Object.defineProperty(HTMLElement.prototype, 'scrollHeight', scrollHeightDescriptor);
      } else {
        delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
      }
    }
  });

  it('database_list_load_more.dart: create new row in list view increases count and opens row detail', async () => {
    grouping.rowOrders = grouping.rowOrders.slice(0, 3);
    const { rerender } = render(<List />);

    expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(3);
    fireEvent.click(screen.getByTestId('list-new-row'));

    expect(mockCreateRow).toHaveBeenCalledWith({ openAfterCreate: true, tailing: true });
    // Model the row-order selector update emitted after the create dispatch.
    grouping.rowOrders = [...(grouping.rowOrders ?? []), { height: 36, id: 'row-4' }];
    rerender(<List key='after-create' />);
    expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(4);
  });

  it('database_list_default_visibility_test.dart: creating list view should show only 3 properties and hide others', () => {
    grouping.rowOrders = grouping.rowOrders.slice(0, 1);
    mockUseFieldsSelector.mockReturnValue(defaultListFields);
    render(<List />);

    expect(screen.getByTestId('list-row-row-1').getAttribute('data-field-ids')).toBe('name,type,done');
  });

  it('database_list_default_visibility_test.dart: toggling hidden fields makes them visible in list view; database_list_field_display.dart: changing field visibility affects list display', () => {
    grouping.rowOrders = grouping.rowOrders.slice(0, 1);
    mockUseFieldsSelector.mockReturnValue(defaultListFields);
    const { rerender } = render(<List />);

    expect(screen.getByTestId('list-row-row-1').getAttribute('data-field-ids')).toBe('name,type,done');
    mockUseFieldsSelector.mockReturnValue(allVisibleListFields);
    rerender(<List />);

    expect(screen.getByTestId('list-row-row-1').getAttribute('data-field-ids')).toBe('name,type,done,notes');
  });

  it('suppresses row creation and reordering in readonly mode', () => {
    mockUseReadOnly.mockReturnValue(true);
    render(<List />);

    expect(screen.queryByTestId('list-new-row')).toBeNull();
    expect(screen.getByTestId('list-row-row-1').getAttribute('data-reorderable')).toBe('false');
    expect(mockUseSortsSelector).not.toHaveBeenCalled();
  });

  it('uses one List-level sort consumer for all editable rows', () => {
    render(<List />);

    expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(50);
    // React's development lifecycle may replay the single consumer, but the
    // count must remain constant rather than scale with the 50 mounted rows.
    expect(mockUseSortsSelector.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('renders grouped rows with headers and footers but never enables grouped dragging', () => {
    grouping.isGrouped = true;
    grouping.rowOrders = [
      { height: 36, id: 'row-1' },
      { height: 36, id: 'row-2' },
    ];
    grouping.visibleGroups = [
      {
        collapsed: false,
        hidden: false,
        id: 'todo',
        isDefault: false,
        label: 'To do',
        rows: grouping.rowOrders,
        visible: true,
      },
    ];

    render(<List />);

    expect(screen.getByTestId('list-group-header-todo')).toBeTruthy();
    expect(screen.getByTestId('list-group-footer-todo')).toBeTruthy();
    expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(2);
    expect(screen.getByTestId('list-row-row-1').getAttribute('data-reorderable')).toBe('false');
    expect(screen.getByTestId('list-row-row-1').getAttribute('data-layout')).toBe('wide');
    expect(screen.queryByTestId('list-new-row')).toBeNull();
  });

  it('list_row.dart LayoutBuilder: measures the row layout once per List and hands it to every row', () => {
    const originalResizeObserver = global.ResizeObserver;
    const observers: Array<{ callback: ResizeObserverCallback; targets: Element[] }> = [];

    global.ResizeObserver = class {
      private readonly entry: { callback: ResizeObserverCallback; targets: Element[] };

      constructor(callback: ResizeObserverCallback) {
        this.entry = { callback, targets: [] };
        observers.push(this.entry);
      }

      observe(target: Element) {
        this.entry.targets.push(target);
      }

      unobserve() {
        /* noop */
      }

      disconnect() {
        /* noop */
      }
    } as unknown as typeof ResizeObserver;

    try {
      render(<List />);

      const content = screen.getByTestId('database-list').firstElementChild as HTMLElement;
      const layoutObservers = observers.filter((entry) => entry.targets.includes(content));
      const resize = (width: number) =>
        act(() => {
          layoutObservers[0].callback(
            [{ contentRect: { width } } as ResizeObserverEntry],
            layoutObservers[0] as unknown as ResizeObserver
          );
        });

      // One observer for the List, not one per mounted row.
      expect(layoutObservers).toHaveLength(1);
      expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(50);
      expect(screen.getAllByTestId(/^list-row-row-/).every((row) => row.getAttribute('data-layout') === 'wide')).toBe(
        true
      );

      resize(400);
      expect(
        screen.getAllByTestId(/^list-row-row-/).every((row) => row.getAttribute('data-layout') === 'narrow')
      ).toBe(true);

      resize(1200);
      expect(screen.getAllByTestId(/^list-row-row-/).every((row) => row.getAttribute('data-layout') === 'wide')).toBe(
        true
      );
      expect(observers.filter((entry) => entry.targets.includes(content))).toHaveLength(1);
    } finally {
      global.ResizeObserver = originalResizeObserver;
    }
  });

  it('keeps the initial grouped row subscription budget global across many groups', () => {
    grouping.isGrouped = true;
    grouping.rowOrders = Array.from({ length: 60 }, (_, index) => ({ height: 36, id: `row-${index + 1}` }));
    grouping.visibleGroups = grouping.rowOrders.map((row, index) => ({
      collapsed: false,
      hidden: false,
      id: `group-${index + 1}`,
      isDefault: false,
      label: `Group ${index + 1}`,
      rows: [row],
      visible: true,
    }));

    render(<List />);

    expect(screen.getAllByTestId(/^list-group-header-/)).toHaveLength(60);
    expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(50);
    expect(screen.getAllByTestId('list-load-more')).toHaveLength(10);

    fireEvent.click(screen.getAllByTestId('list-load-more')[0]);
    expect(screen.getAllByTestId(/^list-row-row-/)).toHaveLength(60);
    expect(screen.queryByTestId('list-load-more')).toBeNull();
  });

  it('does not leak ungrouped rows when all groups are hidden', () => {
    grouping.isGrouped = true;
    grouping.visibleGroups = [];

    render(<List />);

    expect(screen.queryAllByTestId(/^list-row-row-/)).toHaveLength(0);
    expect(screen.queryByTestId('list-new-row')).toBeNull();
  });
});
