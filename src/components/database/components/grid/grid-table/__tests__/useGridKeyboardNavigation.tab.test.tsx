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
function Grid() {
  // As in a grid grouped by the edited column: saving another text moves the row to that group.
  const [groups, setGroups] = useState<Record<string, string>>({});
  const [last, setLast] = useState('');
  const [isScrolled, setIsScrolled] = useState(false);
  const [isScrolledAway, setIsScrolledAway] = useState(false);
  const [closed, setClosed] = useState('');
  const isFar = (row: { key: string; rowId?: string }) => row.key.startsWith('far') || row.rowId === last;
  const rows = useMemo(
    () =>
      ['r1', 'r2']
        .filter((rowId) => groups[rowId] !== 'collapsed')
        .map((rowId) => ({ type: RenderRowType.Row, rowId, key: `${groups[rowId] ?? 'none'}:${rowId}` }))
        .sort((a, b) => Number(isFar(a)) - Number(isFar(b))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, last]
  );
  const onKeyDownCapture = useGridKeyboardNavigation(
    rows,
    columns,
    { scrollToIndex: () => { scrolled(); setIsScrolled(true); } },
    { scrollToIndex: jest.fn() }
  );
  const save = (rowId: string, fieldId: string, text: string) => {
    committed(`${rowId}-${fieldId}`);
    // As in a sorted grid: the row moves on the next frame.
    if (text === 'sorted') requestAnimationFrame(() => act(() => setLast(rowId)));
    else if (text) setGroups((current) => ({ ...current, [rowId]: text }));
  };

  return (
    <div onKeyDownCapture={onKeyDownCapture} data-testid='grid' onScroll={() => setIsScrolledAway(true)}>
      {rows.map(({ rowId, key: rowKey }, row) => {
        if ((isFar(rows[row]) && !isScrolled) || isScrolledAway) return null;
        return (
          <div key={rowKey}>
            {columns.map(({ fieldId }, column) => (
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
                      if (event.key !== 'Escape') return;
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

describe('Tab in a grid row', () => {
  beforeAll(() => {
    HTMLElement.prototype.scrollIntoView = jest.fn();
  });
  beforeEach(() => {
    jest.clearAllMocks();
    render(<Grid />);
  });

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

  it('scrolls to a row that the saved value moves out of sight', () => {
    fireEvent.change(screen.getByLabelText('r1-text'), { target: { value: 'far' } });
    expect(tabFromEditor('r1-text', true)).toBe(false);
    expect(opened.mock.calls).toEqual([['r1-number']]);
    expect(document.activeElement).toBe(screen.getByTestId('r1-number'));
    expect(screen.getByTestId('r1-number').dataset.gridRow).toBe('1');
  });

  it('goes on after a row that a sorted grid moves out of sight a frame later', async () => {
    fireEvent.change(screen.getByLabelText('r1-text'), { target: { value: 'sorted' } });
    tabFromEditor('r1-text', true);
    expect(screen.getByTestId('r1-number').dataset.gridRow).toBe('0');
    await waitFor(() => expect(screen.getByTestId('r1-number').dataset.gridRow).toBe('1'));
    expect(document.activeElement).toBe(screen.getByTestId('r1-number'));
    expect(opened.mock.calls).toEqual([['r1-number'], ['r1-number']]);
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
  beforeEach(() => {
    jest.clearAllMocks();
    render(<Grid />);
  });

  it.each([
    ['', 'none:r1', 0],
    // The saved number moves the row to another group, there also out of sight.
    ['other', 'other:r1', 0],
    ['far', 'far:r1', 1],
    // A sorted grid moves it a frame later.
    ['sorted', 'none:r1', 1],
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

  it.each(['', 'other', 'sorted'])('leaves the focus alone when it is already elsewhere after saving %p', async (value) => {
    const editor = screen.getByLabelText('r1-number');

    editor.focus();
    fireEvent.change(editor, { target: { value } });
    fireEvent.keyDown(editor, { key: 'Escape' });
    screen.getByTestId('r2-text').focus();
    await act(async () => void (await new Promise(requestAnimationFrame)));
    expect(document.activeElement).toBe(screen.getByTestId('r2-text'));
  });

  it('selects nothing when the row moves to a collapsed group', async () => {
    const editor = screen.getByLabelText('r1-number');

    editor.focus();
    fireEvent.change(editor, { target: { value: 'collapsed' } });
    fireEvent.keyDown(editor, { key: 'Escape' });
    await act(async () => void (await new Promise(requestAnimationFrame)));
    expect(screen.queryByTestId('r1-number')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('does not come back to the cell when the user scrolls away from it', async () => {
    const editor = screen.getByLabelText('r1-number');

    editor.focus();
    fireEvent.keyDown(editor, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('r1-number')));
    fireEvent.scroll(screen.getByTestId('grid'));
    expect(screen.queryByTestId('r1-number')).toBeNull();
    expect(scrolled).not.toHaveBeenCalled();
  });
});
