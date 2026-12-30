import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useMemo, useState } from 'react';

import { FieldType } from '@/application/database-yjs';
import { GridColumnType } from '@/components/database/components/grid/grid-column/useRenderFields';
import { RenderRowType } from '@/components/database/components/grid/grid-row';

import { useGridKeyboardNavigation } from '../useGridKeyboardNavigation';

jest.mock('@/components/database/components/grid/grid-column/useRenderFields', () => ({ GridColumnType: { Field: 0 } }));
jest.mock('@/components/database/components/grid/grid-row', () => ({
  RenderRowType: { Row: 'row' },
  getRenderRowKey: ({ key }: { key: string }) => key,
}));

const FIELDS = [
  ['name', FieldType.RichText],
  ['time', FieldType.Time],
  ['number', FieldType.Number],
  ['formula', FieldType.Formula],
  ['text', FieldType.RichText],
  ['select', FieldType.SingleSelect],
] as const;
const columns = FIELDS.map(([fieldId, fieldType]) => ({ type: GridColumnType.Field, fieldId, fieldType, width: 100 }));
const opened = jest.fn();
const committed = jest.fn();
const scrolled = jest.fn();

/** Every typing cell shows its editor, so any of them can be the one Tab or Escape leaves. */
function Grid({ windowState }: { windowState?: 'before' | 'after' }) {
  // As in a grid grouped by the edited column: saving another text moves the row to that group.
  const [groups, setGroups] = useState<Record<string, string>>({});
  const [last, setLast] = useState('');
  const [isScrolled, setIsScrolled] = useState(false);
  const [isScrolledAway, setIsScrolledAway] = useState(false);
  const [closed, setClosed] = useState('');
  const isFar = (row: { key: string; rowId?: string }) => row.key.startsWith('far') || row.rowId === last;
  const rows = useMemo(
    () =>
      (windowState === 'after' ? ['r2', 'r1'] : ['r1', 'r2'])
        .filter((rowId) => groups[rowId] !== 'collapsed')
        .map((rowId) => ({ type: RenderRowType.Row, rowId, key: `${groups[rowId] ?? 'none'}:${rowId}` }))
        .sort((a, b) => Number(isFar(a)) - Number(isFar(b))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, last, windowState]
  );
  // The rows start 500px below the top of the page.
  const vertical = {
    scrollToIndex: jest.fn(),
    measurementsCache: rows.map((_, index) => ({ start: 500 + index * 40 })),
    scrollElement: {
      clientHeight: 100,
      getBoundingClientRect: () => ({ top: 0 }),
      get scrollTop() {
        return 300;
      },
      set scrollTop(top: number) {
        scrolled(top);
      },
      // As in the virtualizer: this event renders the rows at the new place.
      dispatchEvent: () =>
        act(() => {
          setIsScrolled(true);
          setIsScrolledAway(false);
        }),
    } as unknown as Element,
  };
  const gridColumns = windowState === 'after' ? [...columns.slice(0, 4), columns[5], columns[4]] : columns;
  const onKeyDownCapture = useGridKeyboardNavigation(rows, gridColumns, vertical, { scrollToIndex: jest.fn() });
  const save = (rowId: string, fieldId: string, text: string) => {
    committed(`${rowId}-${fieldId}`);
    const regroup = () => setGroups((current) => ({ ...current, [rowId]: text }));

    // As in a sorted grid: the row moves on the next frame.
    if (text === 'sorted') requestAnimationFrame(() => act(() => setLast(rowId)));
    else if (text === 'later') requestAnimationFrame(() => act(regroup));
    else if (text) regroup();
  };

  return (
    <div onKeyDownCapture={onKeyDownCapture} data-testid='grid' onScroll={() => setIsScrolledAway(true)}>
      {rows.map(({ rowId, key: rowKey }, row) => {
        if ((isFar(rows[row]) && !isScrolled) || isScrolledAway) return null;
        return (
          <div key={rowKey}>
            {gridColumns.map(({ fieldId }, column) => windowState === 'before' && fieldId === 'text' ? null : (
              <div
                key={fieldId}
                tabIndex={-1}
                data-testid={`${rowId}-${fieldId}`}
                data-grid-row={row}
                data-grid-column={column}
                data-row-key={rowKey}
                data-column-id={fieldId}
                onClick={() => opened(`${rowId}-${fieldId}`)}
              >
                {closed === `${rowId}-${fieldId}` ? null : (
                  <textarea
                    aria-label={`${rowId}-${fieldId}`}
                    onBlur={(event) => save(rowId, fieldId, event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Escape' && event.key !== 'Enter') return;
                      save(rowId, fieldId, event.currentTarget.value);
                      setClosed(`${rowId}-${fieldId}`);
                    }}
                  />
                )}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

/** Returns whether the browser's own Tab would still run. */
function tabFromEditor(cell: string, shiftKey = false) {
  const editor = screen.getByLabelText(cell);

  editor.focus();
  return fireEvent.keyDown(editor, { key: 'Tab', shiftKey });
}

beforeAll(() => {
  HTMLElement.prototype.scrollIntoView = jest.fn();
  HTMLElement.prototype.getBoundingClientRect = () => ({ left: 0, top: 200, bottom: 240, width: 100 } as DOMRect);
  // The selected cell shows, unless a test says otherwise.
  document.elementFromPoint = jest.fn(() => document.activeElement);
});

it('only listens globally while following an edited row, including with multiple grids', () => {
  jest.useFakeTimers();
  const add = jest.spyOn(window, 'addEventListener');
  const remove = jest.spyOn(window, 'removeEventListener');
  const follows = ([type]: [string, ...unknown[]]) => type === 'pointerdown' || type === 'wheel';

  try {
    const { unmount } = render(<><Grid /><Grid /></>);
    const [first, second] = screen.getAllByLabelText('r1-number');

    expect(add.mock.calls.filter(follows)).toEqual([]);
    first.focus();
    fireEvent.keyDown(first, { key: 'Tab' });
    expect(add.mock.calls.filter(follows)).toHaveLength(2);
    jest.advanceTimersByTime(1000);
    expect(remove.mock.calls.filter(follows)).toEqual(add.mock.calls.filter(follows));

    second.focus();
    fireEvent.keyDown(second, { key: 'Tab' });
    expect(add.mock.calls.filter(follows)).toHaveLength(4);
    unmount();
    expect(remove.mock.calls.filter(follows)).toEqual(add.mock.calls.filter(follows));
  } finally {
    add.mockRestore();
    remove.mockRestore();
    jest.useRealTimers();
  }
});

describe('Tab in a grid row', () => {
  let rerender: (ui: JSX.Element) => void;

  beforeEach(() => {
    jest.clearAllMocks();
    ({ rerender } = render(<Grid />));
  });

  it.each(['r1', 'r2'])(
    'opens the requested row %s and field if both move before the target column renders',
    (row) => {
      rerender(<Grid windowState='before' />);
      expect(tabFromEditor(`${row}-number`)).toBe(false);
      expect(opened).not.toHaveBeenCalled();
      rerender(<Grid windowState='after' />);
      expect(opened.mock.calls).toEqual([[`${row}-text`]]);
      expect(document.activeElement).toBe(screen.getByTestId(`${row}-text`));
    }
  );

  it.each(['r1', 'r2'])('commits the number and opens the next editable cell of row %s', (row) => {
    expect(tabFromEditor(`${row}-number`)).toBe(false);
    expect(committed).toHaveBeenCalledWith(`${row}-number`);
    // The computed column in between takes no input.
    expect(opened.mock.calls).toEqual([[`${row}-text`]]);
    expect(document.activeElement).toBe(screen.getByTestId(`${row}-text`));
  });

  it('goes back with Shift+Tab', () => {
    expect(tabFromEditor('r2-text', true)).toBe(false);
    expect(opened.mock.calls).toEqual([['r2-number']]);
  });

  it('goes on typing in a Time cell and from there', () => {
    tabFromEditor('r1-name');
    tabFromEditor('r1-time');
    expect(opened.mock.calls).toEqual([['r1-time'], ['r1-number']]);
  });

  it('selects a cell that opens a menu without opening it', () => {
    tabFromEditor('r1-text');
    expect(document.activeElement).toBe(screen.getByTestId('r1-select'));
    expect(opened).not.toHaveBeenCalled();
  });

  it('stays on the cell at the start of the row instead of reaching the row controls', () => {
    expect(tabFromEditor('r1-name', true)).toBe(false);
    expect(committed).toHaveBeenCalledWith('r1-name');
    expect(document.activeElement).toBe(screen.getByTestId('r1-name'));
  });

  it('lets a selected cell at the end of the row leave the grid', () => {
    const last = screen.getByTestId('r1-select');

    last.focus();
    expect(fireEvent.keyDown(last, { key: 'Tab' })).toBe(true);
    expect(document.activeElement).toBe(last);
  });

  it('follows a row that the saved value moves to another group', () => {
    fireEvent.change(screen.getByLabelText('r1-text'), { target: { value: 'other' } });
    expect(tabFromEditor('r1-text', true)).toBe(false);
    expect(opened.mock.calls).toEqual([['r1-number']]);
    expect(document.activeElement).toBe(screen.getByTestId('r1-number'));
    expect(screen.getByTestId('r1-number').dataset.rowKey).toBe('other:r1');
  });

  it('scrolls to a row that the saved value moves out of sight before another key is handled', async () => {
    fireEvent.change(screen.getByLabelText('r1-text'), { target: { value: 'far' } });
    expect(tabFromEditor('r1-text', true)).toBe(false);
    await act(async () => undefined);
    expect(opened.mock.calls).toEqual([['r1-number']]);
    expect(document.activeElement).toBe(screen.getByTestId('r1-number'));
    expect(screen.getByTestId('r1-number').dataset.gridRow).toBe('1');
    // To the middle of the window, however much there is above the grid.
    expect(scrolled).toHaveBeenLastCalledWith(490);
  });

  it.each([false, true])('goes on after a row that a sorted grid moves a frame later (typed: %s)', async (isTyped) => {
    fireEvent.change(screen.getByLabelText('r1-text'), { target: { value: 'sorted' } });
    tabFromEditor('r1-text', true);
    expect(screen.getByTestId('r1-number').dataset.gridRow).toBe('0');
    if (isTyped) fireEvent.keyDown(screen.getByLabelText('r1-number'), { key: '5' });
    await waitFor(() => expect(screen.getByTestId('r1-number').dataset.gridRow).toBe('1'));
    expect(document.activeElement).toBe(screen.getByTestId('r1-number'));
    expect(opened.mock.calls).toEqual([['r1-number'], ['r1-number']]);
  });

  it.each([
    ['Enter', 'other'],
    ['Escape', 'other'],
    ['Enter', 'far'],
    ['Escape', 'sorted'],
    ['a click elsewhere', 'other'],
    ['a click elsewhere', 'far'],
  ])('keeps the next cell closed after %s, also when its value (%s) moves the row', async (leave, value) => {
    tabFromEditor('r1-name');
    expect(opened.mock.calls).toEqual([['r1-time']]);
    const editor = screen.getByLabelText('r1-time');

    editor.focus();
    fireEvent.change(editor, { target: { value } });
    if (leave === 'a click elsewhere') {
      // Like the handle of a row.
      document.body.addEventListener('pointerdown', (event) => event.stopPropagation(), { once: true });
      fireEvent.pointerDown(document.body);
      act(() => editor.blur());
    } else fireEvent.keyDown(editor, { key: leave });
    await act(async () => void (await new Promise(requestAnimationFrame)));
    expect(committed).toHaveBeenLastCalledWith('r1-time');
    expect(opened).toHaveBeenCalledTimes(1);
    expect(scrolled).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(document.body);
  });

  it('stays on the cell at the end of the row when the saved value moves the row', () => {
    fireEvent.change(screen.getByLabelText('r1-name'), { target: { value: 'other' } });
    expect(tabFromEditor('r1-name', true)).toBe(false);
    expect(opened).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByTestId('r1-name'));
    expect(screen.getByTestId('r1-name').dataset.rowKey).toBe('other:r1');
  });

  it('stays in an editor that refuses to save its draft', () => {
    const editor = screen.getByLabelText('r1-text');

    editor.addEventListener('blur', () => editor.setAttribute('aria-invalid', 'true'));
    expect(tabFromEditor('r1-text')).toBe(false);
    expect(opened).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(editor);
  });
});

describe('Escape in a Number cell', () => {
  let rerender: (ui: JSX.Element) => void;

  beforeEach(() => {
    jest.clearAllMocks();
    ({ rerender } = render(<Grid />));
  });

  it.each([
    ['', 'none:r1', 0],
    // The saved number moves the row to another group, there also out of sight.
    ['other', 'other:r1', 0],
    ['far', 'far:r1', 1],
    // A sorted grid moves it a frame later.
    ['sorted', 'none:r1', 1],
    // Its old group can disappear, so that the row keeps its number.
    ['later', 'later:r1', 0],
  ])('selects the cell after saving %p once', async (value, rowKey, row) => {
    const editor = screen.getByLabelText('r1-number');

    editor.focus();
    fireEvent.change(editor, { target: { value } });
    fireEvent.keyDown(editor, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.getByTestId('r1-number').dataset).toMatchObject({ rowKey, gridRow: String(row) });
      expect(document.activeElement).toBe(screen.getByTestId('r1-number'));
    });
    expect(committed).toHaveBeenCalledTimes(1);
    expect(opened).not.toHaveBeenCalled();
  });

  it.each(['', 'other', 'sorted'])(
    'leaves the focus alone when it is already elsewhere after saving %p',
    async (value) => {
      const editor = screen.getByLabelText('r1-number');

      editor.focus();
      fireEvent.change(editor, { target: { value } });
      fireEvent.keyDown(editor, { key: 'Escape' });
      screen.getByTestId('r2-text').focus();
      await act(async () => void (await new Promise(requestAnimationFrame)));
      expect(document.activeElement).toBe(screen.getByTestId('r2-text'));
    }
  );

  it('selects nothing when the row moves to a collapsed group', async () => {
    const editor = screen.getByLabelText('r1-number');

    editor.focus();
    fireEvent.change(editor, { target: { value: 'collapsed' } });
    fireEvent.keyDown(editor, { key: 'Escape' });
    await act(async () => void (await new Promise(requestAnimationFrame)));
    expect(screen.queryByTestId('r1-number')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it.each([
    // Its top is at 200px, and the middle of the window at 50px.
    ['brings a row to the middle of the window that moves but stays rendered', () => null, [[450]]],
    ['does not scroll when that row still shows', () => document.activeElement, []],
  ])('%s', async (_, elementFromPoint, calls) => {
    const moveToEnd = async (cell: string) => {
      const editor = screen.getByLabelText(cell);

      editor.focus();
      fireEvent.change(editor, { target: { value: 'sorted' } });
      fireEvent.keyDown(editor, { key: 'Escape' });
      await waitFor(() => expect(screen.getByTestId(cell).dataset.gridRow).toBe('1'));
      await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId(cell)));
    };

    // The grid scrolls to this row, so from now on it renders both.
    await moveToEnd('r1-number');
    scrolled.mockClear();
    const cell = screen.getByTestId('r2-number');

    jest.mocked(document.elementFromPoint).mockImplementationOnce(elementFromPoint);
    await moveToEnd('r2-number');
    expect(screen.getByTestId('r2-number')).toBe(cell);
    expect(scrolled.mock.calls).toEqual(calls);
  });

  describe('for a second', () => {
    const start = performance.now();
    const cell = () => screen.getByTestId('r1-number');
    let now: jest.SpyInstance;

    /** The grid scrolls away from the cell. The virtualizer does so when rows are higher than it expected. */
    const scrollAway = async () => {
      scrolled.mockClear();
      fireEvent.scroll(screen.getByTestId('grid'));
      await act(async () => undefined);
    };

    const save = async (value: string, row: string) => {
      const editor = screen.getByLabelText('r1-number');

      editor.focus();
      fireEvent.change(editor, { target: { value } });
      fireEvent.keyDown(editor, { key: 'Escape' });
      await waitFor(() => expect(cell().dataset.gridRow).toBe(row));
      await waitFor(() => expect(document.activeElement).toBe(cell()));
      scrolled.mockClear();
    };

    beforeEach(() => void (now = jest.spyOn(performance, 'now').mockReturnValue(start)));
    afterEach(() => now.mockRestore());

    it.each([
      ['Shift', { shiftKey: true }],
      // Undo moves the row back.
      ['z', { ctrlKey: true }],
      ['z', { metaKey: true }],
    ])('comes back to the cell of a row that has moved, also after %s %p', async (key, modifiers) => {
      await save('sorted', '1');
      fireEvent.keyDown(cell(), { key, ...modifiers });
      await scrollAway();
      expect(scrolled.mock.calls).toEqual([[490]]);
      expect(document.activeElement).toBe(cell());
    });

    it.each([
      ['the user scrolls', () => fireEvent.wheel(screen.getByTestId('grid'))],
      ['the user clicks', () => fireEvent.pointerDown(document.body)],
      ['the user goes on with the keyboard', () => fireEvent.keyDown(cell(), { key: 'Home' })],
      ['the user goes to the end of the page', () => fireEvent.keyDown(cell(), { key: 'End', ctrlKey: true })],
      ['a second has passed', () => now.mockReturnValue(start + 1000)],
    ])('does not come back to it when %s', async (_, goOn) => {
      await save('sorted', '1');
      goOn();
      await scrollAway();
      expect(screen.queryByTestId('r1-number')).toBeNull();
      expect(scrolled).not.toHaveBeenCalled();
    });

    it('never scrolls when the row has not moved', async () => {
      await save('', '0');
      jest.mocked(document.elementFromPoint).mockReturnValueOnce(null);
      rerender(<Grid />);
      expect(scrolled).not.toHaveBeenCalled();
      await scrollAway();
      expect(scrolled).not.toHaveBeenCalled();
    });

    // The first line of the cell is above the window. The last one goes from 210px to 240px.
    it.each([
      ['lets the user type at the end of a cell that is higher than the window', 205, 0],
      ['shows the line that the user types in when a header covers most of it', 225, 1],
    ])('%s', async (_, firstVisible, scrolls) => {
      await save('sorted', '1');
      screen.getByLabelText('r1-text').focus();
      jest
        .spyOn(screen.getByTestId('r1-text'), 'getBoundingClientRect')
        .mockReturnValue({ left: 0, top: -600, bottom: 240, width: 100 } as DOMRect);
      jest
        .mocked(document.elementFromPoint)
        .mockImplementation((_x, y) => (y > firstVisible ? document.activeElement : document.body));
      rerender(<Grid />);
      jest.mocked(document.elementFromPoint).mockImplementation(() => document.activeElement);
      expect(scrolled).toHaveBeenCalledTimes(scrolls);
    });
  });
});
