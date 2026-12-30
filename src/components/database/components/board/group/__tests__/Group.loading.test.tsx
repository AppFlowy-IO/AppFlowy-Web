import { fireEvent, render, screen } from '@testing-library/react';

import { useRowsByGroup } from '@/application/database-yjs';
import { Group } from '@/components/database/components/board/group/Group';

let mockOverlayReady = true;
let mockSearchQuery = '';
let mockSorts: { id: string }[] = [];
const mockUseColumnsDrag = jest.fn();

jest.mock('@/application/database-yjs', () => ({
  FieldType: { Verification: 20 },
  PADDING_END: 100,
  useBoardLayoutSettings: () => ({ groupCalculation: undefined, showColorColumns: false }),
  useDatabaseContext: () => ({ navigateToRow: jest.fn(), paddingEnd: 0, paddingStart: 0 }),
  useDatabaseSearchQuery: () => mockSearchQuery,
  useFieldType: () => 3,
  useReadOnly: () => false,
  useRowsByGroup: jest.fn(),
  useSortsSelector: () => mockSorts,
}));

jest.mock('@/components/database/board/useBoardGroupCalculations', () => ({
  useBoardGroupCalculations: () => null,
}));

jest.mock('@/application/database-yjs/dispatch', () => ({
  useNewRowDispatch: () => jest.fn(),
}));
jest.mock('@/components/database/board/BoardProvider', () => ({
  useBoardActions: () => ({ setEditingCardId: jest.fn(), setSelectedCardIds: jest.fn() }),
}));
jest.mock('@/components/database/components/board/drag-and-drop/useColumnsDrag', () => ({
  useColumnsDrag: (...args: unknown[]) => {
    const React = jest.requireActual('react') as typeof import('react');

    mockUseColumnsDrag(...args);
    return { contextValue: { instanceId: 'test-board' }, scrollableRef: React.useRef<HTMLDivElement>(null) };
  },
}));
jest.mock('@/components/database/components/board/group/Columns', () => {
  const React = jest.requireActual('react') as typeof import('react');

  return {
    __esModule: true,
    default: React.forwardRef<HTMLDivElement>((_, ref) => <div ref={ref} data-testid='board-columns'>Hydrated board</div>),
  };
});
jest.mock('@/components/database/components/board/group/GroupStickyHeader', () => {
  const React = jest.requireActual('react') as typeof import('react');

  return {
    __esModule: true,
    default: React.forwardRef<HTMLDivElement>((_, ref) => <div ref={ref} data-testid='sticky-board-header' />),
  };
});
jest.mock('@/components/database/components/board/group/useNavigationKey', () => ({
  useNavigationKey: jest.fn(),
}));
jest.mock('@/components/database/components/sticky-overlay/DatabaseStickyBottomOverlay', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/components/database/components/sticky-overlay/DatabaseStickyHorizontalScrollbar', () => {
  const React = jest.requireActual('react') as typeof import('react');

  return {
    __esModule: true,
    default: React.forwardRef<HTMLDivElement>(() => null),
  };
});
jest.mock('@/components/database/components/sticky-overlay/DatabaseStickyTopOverlay', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => (mockOverlayReady ? children : null),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const mockUseRowsByGroup = useRowsByGroup as jest.MockedFunction<typeof useRowsByGroup>;
const loadingResult = {
  columns: [],
  allColumns: [],
  fieldId: 'status-field-id',
  groupResult: new Map(),
  groupRowsReady: false,
  unavailable: false,
  hideEmptyGroups: false,
  notFound: false,
  groupingRows: {},
};

describe('Board group loading state', () => {
  afterEach(() => {
    mockUseRowsByGroup.mockReset();
    mockUseColumnsDrag.mockReset();
    mockSearchQuery = '';
    mockOverlayReady = true;
    mockSorts = [];
  });

  it('tracks a sticky header mounted after the board, including later scrolls', () => {
    mockOverlayReady = false;
    mockUseRowsByGroup.mockReturnValue({ ...loadingResult, groupRowsReady: true });
    const board = () => (
      <div className='appflowy-scroll-container' data-testid='page'>
        <Group groupId='status-group-id' />
      </div>
    );

    const { rerender } = render(board());
    const page = screen.getByTestId('page');
    const inner = screen.getByTestId('board-columns');
    const scroller = inner.closest('.appflowy-custom-scroller') as HTMLElement;
    let top = 240;

    jest.spyOn(inner, 'getBoundingClientRect').mockImplementation(() => ({ top } as DOMRect));
    jest.spyOn(scroller, 'getBoundingClientRect').mockReturnValue({ bottom: 600 } as DOMRect);

    scroller.scrollLeft = 220;
    mockOverlayReady = true;
    rerender(board());
    const header = screen.getByTestId('sticky-board-header');

    expect(header.scrollLeft).toBe(220);
    expect(header.style.opacity).toBe('0');
    expect(header.style.pointerEvents).toBe('none');

    top = 36;
    fireEvent.scroll(page);
    expect(header.style.opacity).toBe('1');
    expect(header.style.pointerEvents).toBe('auto');

    top = 160;
    fireEvent.scroll(page);
    expect(header.style.opacity).toBe('0');
    expect(header.style.pointerEvents).toBe('none');
  });

  it('keeps the Kanban skeleton through group metadata and first row hydration', () => {
    mockUseRowsByGroup.mockReturnValue({ ...loadingResult, fieldId: null });

    const { rerender } = render(<Group groupId='status-group-id' />);

    expect(screen.getByTestId('kanban-skeleton')).toBeTruthy();
    expect(screen.queryByTestId('board-columns')).toBeNull();
    expect(screen.queryByText('New')).toBeNull();

    mockUseRowsByGroup.mockReturnValue(loadingResult);
    rerender(<Group groupId='status-group-id' />);

    expect(screen.getByTestId('kanban-skeleton')).toBeTruthy();
    expect(screen.queryByTestId('board-columns')).toBeNull();

    mockUseRowsByGroup.mockReturnValue({ ...loadingResult, groupRowsReady: true });
    rerender(<Group groupId='status-group-id' />);

    expect(screen.queryByTestId('kanban-skeleton')).toBeNull();
    expect(screen.getByTestId('board-columns').textContent).toBe('Hydrated board');
  });

  it('says that the statuses of the groups cannot be read, in place of a skeleton without end', () => {
    mockUseRowsByGroup.mockReturnValue({ ...loadingResult, groupRowsReady: true, unavailable: true });

    render(<Group groupId='verification' />);

    expect(screen.getByRole('status').textContent).toBe('grid.verification.unavailable');
    expect(screen.queryByTestId('kanban-skeleton')).toBeNull();
    expect(screen.queryByTestId('board-columns')).toBeNull();
  });

  it('shows "No results" in place of the columns when a settled search matches no card (WP09)', () => {
    mockSearchQuery = 'zzqx';
    mockUseRowsByGroup.mockReturnValue({
      ...loadingResult,
      groupRowsReady: true,
      groupResult: new Map([
        ['todo', []],
        ['doing', []],
      ]),
    });

    render(<Group groupId='status-group-id' />);

    expect(screen.getByTestId('database-search-empty-state').getAttribute('role')).toBe('status');
    expect(screen.queryByTestId('board-columns')).toBeNull();
  });

  it('keeps the columns while the search still matches a card, and while it is loading', () => {
    mockSearchQuery = 'mobile';
    mockUseRowsByGroup.mockReturnValue({
      ...loadingResult,
      groupRowsReady: true,
      groupResult: new Map([['todo', [{ id: 'mobile-app', height: 36 }]]]),
    });

    const { rerender } = render(<Group groupId='status-group-id' />);

    expect(screen.getByTestId('board-columns')).toBeTruthy();
    expect(screen.queryByTestId('database-search-empty-state')).toBeNull();

    mockUseRowsByGroup.mockReturnValue(loadingResult);
    rerender(<Group groupId='status-group-id' />);
    expect(screen.getByTestId('kanban-skeleton')).toBeTruthy();
    expect(screen.queryByTestId('database-search-empty-state')).toBeNull();
  });

  it('tells the drag and drop that the board is sorted (WP09 §1.4)', () => {
    mockSorts = [{ id: 'sort-estimate' }];
    const hidden = { id: 'done', visible: false, visibleExplicit: true };

    mockUseRowsByGroup.mockReturnValue({ ...loadingResult, allColumns: [hidden], groupRowsReady: true });

    render(<Group groupId='status-group-id' />);

    expect(mockUseColumnsDrag).toHaveBeenLastCalledWith(
      'status-group-id',
      [],
      expect.any(Function),
      'status-field-id',
      true,
      [hidden]
    );
  });
});
