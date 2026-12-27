import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import * as Y from 'yjs';

import { DatabaseContext, type DatabaseContextState } from '@/application/database-yjs/context';
import { FieldType } from '@/application/database-yjs/database.type';
import { useUpdateCellDispatch } from '@/application/database-yjs/dispatch';
import { YjsDatabaseKey, YjsEditorKey } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import NumberCellEditing from '@/components/database/components/cell/number/NumberCellEditing';

jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateCellDispatch: jest.fn() }));
jest.mock('@/utils/runtime-config', () => ({ getConfigValue: (_key: string, fallback: string) => fallback }));

jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('NumberCellEditing', () => {
  const updateCell = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (useUpdateCellDispatch as jest.Mock).mockReturnValue(updateCell);
  });

  it('keeps partial input and the caret local until blur despite a remote refresh', () => {
    const onExit = jest.fn();
    const { rerender } = render(<NumberCellEditing defaultValue='1' fieldId='number' onExit={onExit} rowId='row' />);
    const input = screen.getByRole('textbox');

    fireEvent.change(input, { target: { value: '2.' } });
    expect(updateCell).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '2.5' } });
    input.setSelectionRange(1, 1);
    rerender(<NumberCellEditing defaultValue='9' fieldId='number' onExit={onExit} rowId='row' />);
    expect(input.value).toBe('2.5');
    expect(input.selectionStart).toBe(1);
    expect(updateCell).not.toHaveBeenCalled();

    fireEvent.blur(input);
    expect(updateCell).toHaveBeenCalledTimes(1);
    expect(updateCell).toHaveBeenCalledWith('2.5');
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('tells the grid whether it holds unsaved input', () => {
    render(<NumberCellEditing defaultValue='1' fieldId='number' rowId='row' />);
    const input = screen.getByRole('textbox');

    expect(input.hasAttribute('data-unsaved')).toBe(false);
    fireEvent.change(input, { target: { value: '-' } });
    expect(input.hasAttribute('data-unsaved')).toBe(true);
    fireEvent.change(input, { target: { value: '1' } });
    expect(input.hasAttribute('data-unsaved')).toBe(false);
  });

  it('leaves a newer number alone unless something is typed', () => {
    const { rerender } = render(<NumberCellEditing defaultValue='49' fieldId='number' rowId='row' />);
    const input = screen.getByRole<HTMLTextAreaElement>('textbox');

    // A number selected to be replaced stays selected.
    input.setSelectionRange(0, 2);
    rerender(<NumberCellEditing defaultValue='50' fieldId='number' rowId='row' />);
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['49', 0, 2]);
    expect(input.hasAttribute('data-unsaved')).toBe(false);
    fireEvent.keyDown(input, { key: 'Escape', keyCode: 27, which: 27 });
    expect(updateCell).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '7' } });
    fireEvent.keyDown(input, { key: 'Escape', keyCode: 27, which: 27 });
    expect(updateCell).toHaveBeenCalledWith('7');
  });

  it('leaves a newer number alone after the old one was typed again', () => {
    const { rerender } = render(<NumberCellEditing defaultValue='10' fieldId='number' rowId='row' />);
    const input = screen.getByRole('textbox');

    fireEvent.change(input, { target: { value: '1' } });
    fireEvent.change(input, { target: { value: '10' } });
    rerender(<NumberCellEditing defaultValue='20' fieldId='number' rowId='row' />);
    expect(input.hasAttribute('data-unsaved')).toBe(false);
    fireEvent.blur(input);
    expect(updateCell).not.toHaveBeenCalled();
  });

  it('explains invalid input again on Enter, but not when it is given up', () => {
    render(<NumberCellEditing defaultValue='42' fieldId='number' rowId='row' />);
    const input = screen.getByRole('textbox');
    const press = (key: string, keyCode: number) => fireEvent.keyDown(input, { key, keyCode, which: keyCode });

    fireEvent.change(input, { target: { value: '1/2' } });
    press('Enter', 13);
    press('Enter', 13);
    expect(notify.error).toHaveBeenCalledTimes(2);
    press('Escape', 27);
    expect(notify.error).toHaveBeenCalledTimes(2);
    expect(updateCell).not.toHaveBeenCalled();
  });

  it.each([
    ['Enter', 13],
    ['Escape', 27],
  ])('commits once when %s closes the number editor', (key, keyCode) => {
    function EditingCell() {
      const [editing, setEditing] = useState(true);

      return editing ? (
        <NumberCellEditing defaultValue='1' fieldId='number' onExit={() => setEditing(false)} rowId='row' />
      ) : (
        <span>Committed</span>
      );
    }

    render(<EditingCell />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '2.0' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key, keyCode, which: keyCode });
    expect(updateCell).toHaveBeenCalledTimes(1);
    expect(updateCell).toHaveBeenCalledWith('2');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it.each(['0', ''])('commits %p without conflating zero and missing', (value) => {
    render(<NumberCellEditing defaultValue='1' fieldId='number' rowId='row' />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value } });
    fireEvent.blur(screen.getByRole('textbox'));
    expect(updateCell).toHaveBeenCalledWith(value);
  });

  it('leaves the number alone when Escape closes an unchanged editor', () => {
    const onExit = jest.fn();

    render(<NumberCellEditing rowId='row' fieldId='amount' defaultValue='42' onExit={onExit} />);
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape', keyCode: 27, which: 27 });
    expect(updateCell).not.toHaveBeenCalled();
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  describe.each(['Enter', 'Escape', 'blur'])('number cell commit on %s', (action) => {
    function edit(value: string) {
      const onExit = jest.fn();

      render(<NumberCellEditing rowId='row' fieldId='amount' defaultValue='42' onExit={onExit} />);
      const input = screen.getByRole('textbox');

      fireEvent.change(input, { target: { value } });
      if (action === 'blur') fireEvent.blur(input);
      else {
        const keyCode = action === 'Enter' ? 13 : 27;

        fireEvent.keyDown(input, { key: action, keyCode, which: keyCode });
      }

      return onExit;
    }

    it.each([
      ['1.234.567,89', '1234567.89'],
      ['€1.234', '1234'],
      ['CA$1,234.5', '1234.5'],
      ['₹12,34,567', '1234567'],
      ['-1e3', '-1000'],
      ['.5', '0.5'],
      ['-.75', '-0.75'],
      ['0.5', '0.5'],
      ['', ''],
    ])('commits %s once', (value, expected) => {
      const onExit = edit(value);

      expect(updateCell).toHaveBeenCalledTimes(1);
      expect(updateCell).toHaveBeenCalledWith(expected);
      expect(onExit).toHaveBeenCalledTimes(1);
    });

    it.each(['1/2', 'oops', '1e29', '1e-29'])('keeps 42 and explains invalid input %s', (value) => {
      const onExit = edit(value);

      expect(updateCell).not.toHaveBeenCalled();
      expect(notify.error).toHaveBeenCalledTimes(1);
      // Only Enter stays, so that the input can be corrected.
      expect(onExit).toHaveBeenCalledTimes(action === 'Enter' ? 0 : 1);
    });
  });

  describe('when its row leaves the grid', () => {
    const onExit = jest.fn();
    const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });
    const press = (key: string, keyCode: number) =>
      fireEvent.keyDown(screen.getByRole('textbox'), { key, keyCode, which: keyCode });

    it('saves the number that is being typed', () => {
      const { unmount } = render(<NumberCellEditing defaultValue='1' fieldId='number' onExit={onExit} rowId='row' />);

      type('2.50');
      expect(updateCell).not.toHaveBeenCalled();
      unmount();
      expect(updateCell).toHaveBeenCalledTimes(1);
      expect(updateCell).toHaveBeenCalledWith('2.5');
      // The row can come back, and its cell is still the open one.
      expect(onExit).not.toHaveBeenCalled();
    });

    it.each([
      ['nothing was typed', () => undefined],
      ['the number is the same again', () => ['12', '1'].forEach(type)],
    ])('writes nothing if %s', (_, edit) => {
      const { unmount } = render(<NumberCellEditing defaultValue='1' fieldId='number' rowId='row' />);

      edit();
      unmount();
      expect(updateCell).not.toHaveBeenCalled();
      expect(notify.error).not.toHaveBeenCalled();
    });

    it.each([
      ['nothing was typed', () => undefined],
      ['the old one was typed again', () => ['4', '49'].forEach(type)],
    ])('leaves a number alone that has changed elsewhere if %s', (_, edit) => {
      const { rerender, unmount } = render(<NumberCellEditing defaultValue='49' fieldId='number' rowId='row' />);

      edit();
      rerender(<NumberCellEditing defaultValue='50' fieldId='number' rowId='row' />);
      unmount();
      expect(updateCell).not.toHaveBeenCalled();
    });

    it.each([
      ['Enter', 13],
      ['Escape', 27],
    ])('does not save again what %s has saved', (key, keyCode) => {
      const { unmount } = render(<NumberCellEditing defaultValue='1' fieldId='number' rowId='row' />);

      type('7');
      press(key, keyCode);
      unmount();
      expect(updateCell).toHaveBeenCalledTimes(1);
    });

    it('explains once that an invalid input is not saved', () => {
      const { unmount } = render(<NumberCellEditing defaultValue='1' fieldId='number' rowId='row' />);

      type('1/2');
      press('Escape', 27);
      unmount();
      expect(notify.error).toHaveBeenCalledTimes(1);

      const other = render(<NumberCellEditing defaultValue='1' fieldId='number' rowId='row' />);

      type('1/2');
      other.unmount();
      expect(notify.error).toHaveBeenCalledTimes(2);
      expect(updateCell).not.toHaveBeenCalled();
    });

    it('writes nothing when React mounts it twice in development', () => {
      const { unmount } = render(
        <StrictMode>
          <NumberCellEditing defaultValue='1' fieldId='number' rowId='row' />
        </StrictMode>
      );

      expect(updateCell).not.toHaveBeenCalled();
      type('7');
      unmount();
      expect(updateCell).toHaveBeenCalledTimes(1);
      expect(updateCell).toHaveBeenCalledWith('7');
    });

    describe('in a database', () => {
      type Row = { id: string; is_deleted?: boolean };

      function openNumber(listedRows: Row[]) {
        const databaseDoc = new Y.Doc();
        const database = new Y.Map();
        const fields = new Y.Map<Y.Map<unknown>>();
        const field = new Y.Map();
        const views = new Y.Map<Y.Map<unknown>>();
        const view = new Y.Map();
        const rows = Y.Array.from(listedRows);

        databaseDoc.getMap(YjsEditorKey.data_section).set(YjsEditorKey.database, database);
        database.set(YjsDatabaseKey.fields, fields);
        fields.set('number', field);
        field.set(YjsDatabaseKey.type, FieldType.Number);
        database.set(YjsDatabaseKey.views, views);
        views.set('view', view);
        view.set(YjsDatabaseKey.row_orders, rows);

        const { unmount } = render(
          <DatabaseContext.Provider value={{ databaseDoc } as unknown as DatabaseContextState}>
            <NumberCellEditing defaultValue='1' fieldId='number' rowId='row' />
          </DatabaseContext.Provider>
        );

        return { fields, rows, unmount };
      }

      type Change = (database: Pick<ReturnType<typeof openNumber>, 'fields' | 'rows'>) => void;

      it.each<[string, Change]>([
        ['the property gets another type', ({ fields }) => fields.get('number')?.set(YjsDatabaseKey.type, FieldType.Checkbox)],
        ['the property is deleted', ({ fields }) => fields.delete('number')],
        ['a teammate deletes the row', ({ rows }) => rows.delete(0)],
        [
          'a teammate moves the row to the trash',
          ({ rows }) => {
            rows.delete(0);
            rows.push([{ id: 'row', is_deleted: true }]);
          },
        ],
      ])('drops the number if %s', (_, change) => {
        const { fields, rows, unmount } = openNumber([{ id: 'row' }]);

        type('7');
        change({ fields, rows });
        unmount();
        expect(updateCell).not.toHaveBeenCalled();
      });

      it('saves the number of a template, which is in no view', () => {
        const { unmount } = openNumber([]);

        type('7');
        unmount();
        expect(updateCell).toHaveBeenCalledWith('7');
      });
    });
  });
});
