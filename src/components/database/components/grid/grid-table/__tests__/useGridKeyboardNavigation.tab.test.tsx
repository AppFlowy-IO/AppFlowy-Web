import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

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

/** Every typing cell shows its editor, so any of them can be the one Tab leaves. */
function Grid() {
  // As in a grid grouped by the edited column: saving another text moves the row to that group.
  const [groups, setGroups] = useState<Record<string, string>>({});
  const [isScrolled, setIsScrolled] = useState(false);
  const rows = ['r1', 'r2']
    .map((rowId) => ({ type: RenderRowType.Row, rowId, key: `${groups[rowId] ?? 'none'}:${rowId}` }))
    .sort((a, b) => Number(a.key.startsWith('far')) - Number(b.key.startsWith('far')));
  const onKeyDownCapture = useGridKeyboardNavigation(
    rows,
    columns,
    { scrollToIndex: () => setIsScrolled(true) },
    { scrollToIndex: jest.fn() }
  );
  const save = (rowId: string, fieldId: string, text: string) => {
    committed(`${rowId}-${fieldId}`);
    if (text) setGroups((current) => ({ ...current, [rowId]: text }));
  };

  return (
    <div onKeyDownCapture={onKeyDownCapture}>
      {rows.map(({ rowId, key: rowKey }, row) => {
        if (rowKey.startsWith('far') && !isScrolled) return null;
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
                <textarea
                  aria-label={`${rowId}-${fieldId}`}
                  onBlur={(event) => save(rowId, fieldId, event.currentTarget.value)}
                />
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
