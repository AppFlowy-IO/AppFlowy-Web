import { act, fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import * as Y from 'yjs';

import { DatabaseContext } from '@/application/database-yjs';
import type { DatabaseContextState, GridGrouping } from '@/application/database-yjs';
import type { YDoc } from '@/application/types';
import { DatabaseHistoryScope } from '@/components/database/DatabaseHistoryScope';
import { useIsDatabaseHistoryScopeActive } from '@/components/database/databaseHistoryScopeCoordinator';
import { GridProvider } from '@/components/database/grid/GridProvider';
import {
  createGridInteractionStore,
  GridInteractionContext,
  useGridContext,
  useGridHistoryScopeId,
  useGridInteractionActions,
  useIsGridCellActive,
  useIsGridRowHovered,
  useRestoreGridHistoryFocus,
} from '@/components/database/grid/useGridContext';
import { useDatabaseRowHistoryHotkeys } from '@/components/database/hooks/useDatabaseRowHistoryHotkeys';

jest.mock('@/components/database/hooks/useDatabaseRowHistoryHotkeys', () => ({
  useDatabaseRowHistoryHotkeys: jest.fn(),
}));

const mockUseDatabaseRowHistoryHotkeys = jest.mocked(useDatabaseRowHistoryHotkeys);

const grouping: GridGrouping = {
  activeGroupIds: [],
  groups: [],
  hideEmptyGroups: true,
  isGrouped: false,
  ready: true,
  rowOrders: [],
  visibleGroups: [],
};

function createContextValue(): DatabaseContextState {
  return {
    activeViewId: 'view-id',
    databaseDoc: new Y.Doc({ guid: 'database-id' }) as YDoc,
    databasePageId: 'database-id',
    readOnly: false,
    rowMap: {},
    workspaceId: 'workspace-id',
  };
}

describe('GridProvider interaction isolation', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('notifies only the interaction channel that changed', () => {
    const store = createGridInteractionStore();
    const activeCellListener = jest.fn();
    const hoverRowListener = jest.fn();

    store.subscribeActiveCell(activeCellListener);
    store.subscribeHoverRowKey(hoverRowListener);

    store.setHoverRowKey('row-a');
    expect(hoverRowListener).toHaveBeenCalledTimes(1);
    expect(activeCellListener).not.toHaveBeenCalled();

    store.setActiveCell({ fieldId: 'status', rowId: 'row-a', rowKey: 'row-a' });
    expect(activeCellListener).toHaveBeenCalledTimes(1);
    expect(hoverRowListener).toHaveBeenCalledTimes(1);
  });

  it('does not subscribe disabled hover selectors', () => {
    const store = createGridInteractionStore();
    const subscribeHoverRowKey = jest.spyOn(store, 'subscribeHoverRowKey');
    let renderCount = 0;

    function DisabledHoverProbe() {
      const hovered = useIsGridRowHovered('row-a', false);

      renderCount += 1;
      return <output>{String(hovered)}</output>;
    }

    render(
      <GridInteractionContext.Provider
        value={{
          historyScopeId: 'test-history-scope',
          restoreHistoryFocus: jest.fn(),
          setActiveCell: store.setActiveCell,
          setHoverRowKey: store.setHoverRowKey,
          store,
        }}
      >
        <DisabledHoverProbe />
      </GridInteractionContext.Provider>
    );

    expect(subscribeHoverRowKey).not.toHaveBeenCalled();

    act(() => store.setHoverRowKey('row-a'));
    expect(renderCount).toBe(1);
  });

  it('rerenders only keyed hover and active-cell subscribers', () => {
    const renders = {
      activeA: 0,
      activeB: 0,
      base: 0,
      hoverA: 0,
      hoverB: 0,
    };

    function BaseProbe() {
      useGridContext();
      renders.base += 1;
      return null;
    }

    function HoverProbe({ rowKey, counter }: { rowKey: string; counter: 'hoverA' | 'hoverB' }) {
      const hovered = useIsGridRowHovered(rowKey);

      renders[counter] += 1;
      return <output data-testid={counter}>{String(hovered)}</output>;
    }

    function ActiveProbe({ rowKey, counter }: { rowKey: string; counter: 'activeA' | 'activeB' }) {
      const active = useIsGridCellActive(rowKey, 'status');

      renders[counter] += 1;
      return <output data-testid={counter}>{String(active)}</output>;
    }

    function Controls() {
      const { setActiveCell, clearActiveCell, setHoverRowKey } = useGridInteractionActions();

      return (
        <>
          <button onClick={() => setHoverRowKey('row-a')} type='button'>
            Hover A
          </button>
          <button onClick={() => setActiveCell({ fieldId: 'status', rowId: 'row-a', rowKey: 'row-a' })} type='button'>
            Activate A
          </button>
          <button onClick={() => setActiveCell({ fieldId: 'status', rowId: 'row-b', rowKey: 'row-b' })} type='button'>
            Activate B
          </button>
          <button onClick={() => clearActiveCell('row-a', 'status')} type='button'>
            Close A
          </button>
          <button onClick={() => clearActiveCell('row-b', 'status')} type='button'>
            Close B
          </button>
        </>
      );
    }

    render(
      <DatabaseContext.Provider value={createContextValue()}>
        <GridProvider grouping={grouping}>
          <BaseProbe />
          <HoverProbe counter='hoverA' rowKey='row-a' />
          <HoverProbe counter='hoverB' rowKey='row-b' />
          <ActiveProbe counter='activeA' rowKey='row-a' />
          <ActiveProbe counter='activeB' rowKey='row-b' />
          <Controls />
        </GridProvider>
      </DatabaseContext.Provider>
    );

    expect(renders).toEqual({ activeA: 1, activeB: 1, base: 1, hoverA: 1, hoverB: 1 });

    fireEvent.click(screen.getByRole('button', { name: 'Hover A' }));
    expect(screen.getByTestId('hoverA').textContent).toBe('true');
    expect(renders).toEqual({ activeA: 1, activeB: 1, base: 1, hoverA: 2, hoverB: 1 });

    fireEvent.click(screen.getByRole('button', { name: 'Activate A' }));
    expect(screen.getByTestId('activeA').textContent).toBe('true');
    expect(renders).toEqual({ activeA: 2, activeB: 1, base: 1, hoverA: 2, hoverB: 1 });

    fireEvent.click(screen.getByRole('button', { name: 'Activate B' }));
    expect(screen.getByTestId('activeA').textContent).toBe('false');
    expect(screen.getByTestId('activeB').textContent).toBe('true');
    expect(renders).toEqual({ activeA: 3, activeB: 2, base: 1, hoverA: 2, hoverB: 1 });

    // A's editor finishes saving late: B, which is being edited by now, stays open.
    fireEvent.click(screen.getByRole('button', { name: 'Close A' }));
    expect(screen.getByTestId('activeB').textContent).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Close B' }));
    expect(screen.getByTestId('activeB').textContent).toBe('false');
  });

  it('listens for focus changes only while a grid has an open cell', () => {
    const add = jest.spyOn(document, 'addEventListener');
    const remove = jest.spyOn(document, 'removeEventListener');

    function Cell() {
      const { setActiveCell } = useGridInteractionActions();

      return (
        <>
          <button onClick={() => setActiveCell({ rowId: 'a', rowKey: 'a', fieldId: 'name' })}>Open</button>
          <button onClick={() => setActiveCell(undefined)}>Close</button>
        </>
      );
    }

    const { unmount } = render(
      <DatabaseContext.Provider value={createContextValue()}>
        <GridProvider grouping={grouping}>
          <Cell />
        </GridProvider>
        <GridProvider grouping={grouping}>
          <div />
        </GridProvider>
      </DatabaseContext.Provider>
    );

    const listeners = () => add.mock.calls.filter(([name]) => name === 'focusin');

    expect(listeners()).toHaveLength(0);
    fireEvent.click(screen.getByText('Open'));
    expect(listeners()).toHaveLength(1);
    fireEvent.click(screen.getByText('Close'));
    expect(remove).toHaveBeenCalledWith('focusin', listeners()[0][1]);
    fireEvent.click(screen.getByText('Open'));
    expect(listeners()).toHaveLength(2);
    unmount();
    expect(remove.mock.calls.filter(([name]) => name === 'focusin')).toHaveLength(2);
  });

  it('forgets an open cell that is off the screen once something else gets the focus', () => {
    const contextValue = createContextValue();

    function Cell() {
      const { setActiveCell } = useGridInteractionActions();
      const active = useIsGridCellActive('row-a', 'status');

      return (
        <button
          data-active-cell={active || undefined}
          onClick={() => setActiveCell({ fieldId: 'status', rowId: 'row-a', rowKey: 'row-a' })}
          type='button'
        >
          {String(active)}
        </button>
      );
    }

    const view = (isOnScreen: boolean) => (
      <DatabaseContext.Provider value={contextValue}>
        <input />
        <GridProvider grouping={grouping}>{isOnScreen && <Cell />}</GridProvider>
      </DatabaseContext.Provider>
    );
    const { rerender } = render(view(true));
    const input = screen.getByRole('textbox');
    const isOpen = () => screen.getByRole('button').textContent;

    fireEvent.click(screen.getByRole('button'));
    act(() => input.focus());
    // On the screen, only its editor closes it. The user can be in a menu of the cell.
    expect(isOpen()).toBe('true');
    input.blur();

    // Its row can be gone for a moment only.
    rerender(view(false));
    rerender(view(true));
    expect(isOpen()).toBe('true');

    rerender(view(false));
    act(() => input.focus());
    rerender(view(true));
    expect(isOpen()).toBe('false');
  });

  it('scopes wheel suppression to the Grid without provider rerenders', () => {
    let baseRenderCount = 0;

    function Probe() {
      const hovered = useIsGridRowHovered('row-a');

      return <output data-testid='hover-state'>{String(hovered)}</output>;
    }

    function Controls() {
      const { setHoverRowKey } = useGridInteractionActions();

      baseRenderCount += 1;

      return (
        <>
          <button onClick={() => setHoverRowKey('row-a')} type='button'>
            Hover row
          </button>
        </>
      );
    }

    const { container } = render(
      <DatabaseContext.Provider value={createContextValue()}>
        <GridProvider grouping={grouping}>
          <Probe />
          <Controls />
        </GridProvider>
      </DatabaseContext.Provider>
    );
    const gridRoot = container.firstElementChild as HTMLElement;

    fireEvent.click(screen.getByRole('button', { name: 'Hover row' }));
    expect(screen.getByTestId('hover-state').textContent).toBe('true');

    fireEvent.wheel(document.body);
    expect(screen.getByTestId('hover-state').textContent).toBe('true');

    fireEvent.wheel(gridRoot);
    expect(screen.getByTestId('hover-state').textContent).toBe('false');

    expect(baseRenderCount).toBe(1);
  });

  it('restores history focus after a grid-owned modal editor closes', () => {
    function Controls() {
      const { setActiveCell } = useGridInteractionActions();
      const historyScopeId = useGridHistoryScopeId();
      const restoreHistoryFocus = useRestoreGridHistoryFocus();

      return (
        <>
          <button onClick={() => setActiveCell({ fieldId: 'status', rowId: 'row-a', rowKey: 'row-a' })} type='button'>
            Activate cell
          </button>
          <button
            onClick={() => {
              restoreHistoryFocus?.();
              setActiveCell(undefined);
            }}
            type='button'
          >
            Close editor
          </button>
          {createPortal(
            <button data-database-history-scope={historyScopeId} type='button'>
              Portaled editor
            </button>,
            document.body
          )}
        </>
      );
    }

    const { container } = render(
      <DatabaseContext.Provider value={createContextValue()}>
        <GridProvider grouping={grouping}>
          <Controls />
        </GridProvider>
      </DatabaseContext.Provider>
    );
    const gridRoot = container.firstElementChild as HTMLElement;

    fireEvent.pointerDown(gridRoot);
    fireEvent.click(screen.getByRole('button', { name: 'Activate cell' }));
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Portaled editor' }));

    expect(mockUseDatabaseRowHistoryHotkeys).toHaveBeenLastCalledWith(undefined, {
      enabled: true,
      ignoreInput: true,
      useLatest: true,
    });

    fireEvent.pointerDown(document.documentElement);

    expect(mockUseDatabaseRowHistoryHotkeys).toHaveBeenLastCalledWith(undefined, {
      enabled: false,
      ignoreInput: true,
      useLatest: true,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Close editor' }));

    expect(mockUseDatabaseRowHistoryHotkeys).toHaveBeenLastCalledWith(undefined, {
      enabled: true,
      ignoreInput: true,
      useLatest: true,
    });

    fireEvent.pointerDown(document.documentElement);

    expect(mockUseDatabaseRowHistoryHotkeys).toHaveBeenLastCalledWith(undefined, {
      enabled: false,
      ignoreInput: true,
      useLatest: true,
    });
  });

  it('assigns a distinct history scope to each grid instance', () => {
    const { container } = render(
      <DatabaseContext.Provider value={createContextValue()}>
        <GridProvider grouping={grouping}>
          <span>Grid A</span>
        </GridProvider>
        <GridProvider grouping={grouping}>
          <span>Grid B</span>
        </GridProvider>
      </DatabaseContext.Provider>
    );
    const scopeElements = container.querySelectorAll('[data-database-history-scope]');

    expect(scopeElements).toHaveLength(2);
    expect(scopeElements[0].getAttribute('data-database-history-scope')).not.toBe(
      scopeElements[1].getAttribute('data-database-history-scope')
    );
    expect(screen.getByText('Grid A').closest('[data-database-history-scope]')).toBe(scopeElements[0]);
    expect(screen.getByText('Grid B').closest('[data-database-history-scope]')).toBe(scopeElements[1]);
  });

  it('reuses the surrounding database history scope', () => {
    function HistoryScopeProbe() {
      return <output data-testid='grid-history-scope-id'>{useGridHistoryScopeId()}</output>;
    }

    const { container } = render(
      <DatabaseContext.Provider value={createContextValue()}>
        <DatabaseHistoryScope>
          <GridProvider grouping={grouping}>
            <HistoryScopeProbe />
          </GridProvider>
        </DatabaseHistoryScope>
      </DatabaseContext.Provider>
    );
    const scopeElements = container.querySelectorAll('[data-database-history-scope]');

    expect(scopeElements).toHaveLength(1);
    expect(screen.getByTestId('grid-history-scope-id').textContent).toBe(
      scopeElements[0].getAttribute('data-database-history-scope')
    );
  });

  it('keeps history ownership exclusive when focus moves or a grid restores it', () => {
    function RestoreHistoryButton({ name }: { name: string }) {
      const historyScopeId = useGridHistoryScopeId();
      const restoreHistoryFocus = useRestoreGridHistoryFocus();
      const isHistoryScopeActive = useIsDatabaseHistoryScopeActive(historyScopeId ?? '');

      return (
        <>
          <output data-testid={`history-scope-${name}`}>{String(isHistoryScopeActive)}</output>
          <button onClick={() => restoreHistoryFocus?.()} type='button'>
            Restore {name}
          </button>
        </>
      );
    }

    render(
      <DatabaseContext.Provider value={createContextValue()}>
        <GridProvider grouping={grouping}>
          <span>Grid A</span>
          <RestoreHistoryButton name='A' />
        </GridProvider>
        <GridProvider grouping={grouping}>
          <span>Grid B</span>
          <RestoreHistoryButton name='B' />
        </GridProvider>
      </DatabaseContext.Provider>
    );
    const gridA = screen.getByText('Grid A').closest('[data-database-history-scope]') as HTMLElement;
    const gridB = screen.getByText('Grid B').closest('[data-database-history-scope]') as HTMLElement;

    fireEvent.pointerDown(gridA);

    expect(screen.getByTestId('history-scope-A').textContent).toBe('true');
    expect(screen.getByTestId('history-scope-B').textContent).toBe('false');

    fireEvent.pointerDown(gridB);

    expect(screen.getByTestId('history-scope-A').textContent).toBe('false');
    expect(screen.getByTestId('history-scope-B').textContent).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Restore A' }));

    expect(screen.getByTestId('history-scope-A').textContent).toBe('true');
    expect(screen.getByTestId('history-scope-B').textContent).toBe('false');

    fireEvent.pointerDown(document.documentElement);

    expect(screen.getByTestId('history-scope-A').textContent).toBe('false');
    expect(screen.getByTestId('history-scope-B').textContent).toBe('false');
  });

  it('shares one document pointer listener across grid instances', () => {
    const addEventListener = jest.spyOn(document, 'addEventListener');
    const removeEventListener = jest.spyOn(document, 'removeEventListener');
    const { unmount } = render(
      <DatabaseContext.Provider value={createContextValue()}>
        <GridProvider grouping={grouping}>
          <span>Grid A</span>
        </GridProvider>
        <GridProvider grouping={grouping}>
          <span>Grid B</span>
        </GridProvider>
      </DatabaseContext.Provider>
    );

    expect(addEventListener.mock.calls.filter(([type]) => type === 'pointerdown')).toHaveLength(1);

    unmount();

    expect(removeEventListener.mock.calls.filter(([type]) => type === 'pointerdown')).toHaveLength(1);
  });
});
