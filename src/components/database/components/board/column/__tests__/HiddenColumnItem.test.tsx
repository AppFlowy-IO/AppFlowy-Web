import { act, fireEvent, render, screen } from '@testing-library/react';

import { useSetBoardColumnRenderedDispatch } from '@/application/database-yjs/dispatch';

import HiddenColumnItem from '../HiddenColumnItem';

import type { ReactNode } from 'react';

type Target = {
  element: HTMLElement;
  getData: () => { columnId: string };
  canDrop: (args: { source: { data: Record<string, unknown> } }) => boolean;
  onDragEnter: () => void;
  onDrop: () => void;
};

const mockBoard = Symbol('board');
const mockTargets = new Set<Target>();
let mockReadOnly = false;

jest.mock('@atlaskit/pragmatic-drag-and-drop/element/adapter', () => ({
  dropTargetForElements: (target: Target) => {
    mockTargets.add(target);
    return () => mockTargets.delete(target);
  },
}));

jest.mock('@/application/database-yjs', () => ({ useReadOnly: () => mockReadOnly }));
jest.mock('@/components/database/components/board/drag-and-drop/board-context', () => ({
  useBoardDragContext: () => ({ instanceId: mockBoard, sorted: false }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

jest.mock('@/application/database-yjs/dispatch', () => ({
  useSetBoardColumnRenderedDispatch: jest.fn(),
}));

jest.mock('@/components/database/components/board/column/useRenderColumn', () => ({
  useRenderColumn: () => ({ header: <span>Empty group</span> }),
}));

jest.mock('@/components/database/components/drag-and-drop/DragItem', () => ({
  __esModule: true,
  default: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

jest.mock('@/components/database/components/board/column/HiddenItemMenu', () => ({
  HiddenItemMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const mockUseSetBoardColumnRenderedDispatch = useSetBoardColumnRenderedDispatch as jest.MockedFunction<
  typeof useSetBoardColumnRenderedDispatch
>;

describe('HiddenColumnItem', () => {
  it('accepts cards from this board on the hidden group until it becomes read-only', () => {
    const props = {
      id: 'done',
      fieldId: 'status',
      getRows: () => [],
      groupId: 'board',
      isShownOnBoard: false,
      automaticallyHidden: false,
    };
    const { rerender } = render(<HiddenColumnItem {...props} />);
    const group = screen.getByTestId('board-hidden-group');
    const target = [...mockTargets].find((entry) => entry.element === group);

    expect(target).toBeDefined();
    const source = (instanceId: symbol, type = 'card') => ({
      source: { data: { type, instanceId, columnId: 'queued' } },
    });

    expect(target!.getData()).toEqual({ columnId: 'done' });
    expect(target!.canDrop(source(mockBoard))).toBe(true);
    expect(target!.canDrop(source(Symbol('other')))).toBe(false);
    expect(target!.canDrop(source(mockBoard, 'column'))).toBe(false);
    act(() => target!.onDragEnter());
    expect(group.dataset.dropHighlighted).toBe('true');
    act(() => target!.onDrop());
    expect(group.dataset.dropHighlighted).toBeUndefined();

    mockReadOnly = true;
    try {
      rerender(<HiddenColumnItem {...props} />);
      expect(mockTargets.size).toBe(0);
    } finally {
      mockReadOnly = false;
    }
  });

  it('shows an auto-hidden group on the first eye click and hides it on the second', () => {
    const setColumnRendered = jest.fn();
    const baseProps = {
      fieldId: 'status-field',
      getRows: () => [],
      groupId: 'board-group',
      id: 'empty-group',
      automaticallyHidden: true,
    };

    mockUseSetBoardColumnRenderedDispatch.mockReturnValue(setColumnRendered);

    const { rerender } = render(<HiddenColumnItem {...baseProps} isShownOnBoard={false} />);

    fireEvent.click(screen.getByRole('button', { name: 'board.mobile.showGroup' }));

    expect(setColumnRendered).toHaveBeenLastCalledWith('empty-group', true, true);

    rerender(<HiddenColumnItem {...baseProps} isShownOnBoard />);
    fireEvent.click(screen.getByRole('button', { name: 'board.column.hideColumn' }));

    expect(setColumnRendered).toHaveBeenLastCalledWith('empty-group', false, true);
  });

  it('renders the desktop 16px eye icon for both states', () => {
    mockUseSetBoardColumnRenderedDispatch.mockReturnValue(jest.fn());
    const baseProps = {
      fieldId: 'status-field',
      getRows: () => [],
      groupId: 'board-group',
      id: 'empty-group',
      automaticallyHidden: false,
    };

    const { rerender } = render(<HiddenColumnItem {...baseProps} isShownOnBoard={false} />);
    const iconTokens = (name: string) =>
      screen.getByRole('button', { name }).querySelector('svg')?.getAttribute('class')?.split(/\s+/) ?? [];

    // Desktop HiddenGroupCard: FlowyIconButton(width 20) around a 16px show/hide icon.
    expect(iconTokens('board.mobile.showGroup')).toEqual(expect.arrayContaining(['h-4', 'w-4']));
    expect(iconTokens('board.mobile.showGroup')).not.toContain('h-5');

    rerender(<HiddenColumnItem {...baseProps} isShownOnBoard />);

    expect(iconTokens('board.column.hideColumn')).toEqual(expect.arrayContaining(['h-4', 'w-4']));
    expect(iconTokens('board.column.hideColumn')).not.toContain('h-5');
  });
});
