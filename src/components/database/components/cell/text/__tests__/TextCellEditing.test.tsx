import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';

import TextCellEditing from '@/components/database/components/cell/text/TextCellEditing';

const mockUpdateCell = jest.fn();

jest.mock('@/application/database-yjs/dispatch', () => ({
  useUpdateCellDispatch: () => mockUpdateCell,
}));

describe('TextCellEditing external value reconciliation', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('updates a clean editor when undo, redo, or remote sync changes the value', () => {
    const { rerender } = render(<TextCellEditing defaultValue='before' fieldId='field-id' rowId='row-id' />);

    expect(screen.getByRole('textbox').value).toBe('before');

    rerender(<TextCellEditing defaultValue='after' fieldId='field-id' rowId='row-id' />);

    expect(screen.getByRole('textbox').value).toBe('after');
    expect(screen.getByRole('textbox').hasAttribute('data-unsaved')).toBe(false);
    expect(mockUpdateCell).not.toHaveBeenCalled();
  });

  it('preserves and commits a dirty draft when the external value changes', () => {
    const onExit = jest.fn();
    const { rerender } = render(
      <TextCellEditing defaultValue='before' fieldId='field-id' onExit={onExit} rowId='row-id' />
    );
    const editor = screen.getByRole('textbox');

    fireEvent.change(editor, { target: { value: 'local draft' } });
    rerender(<TextCellEditing defaultValue='remote value' fieldId='field-id' onExit={onExit} rowId='row-id' />);

    expect(editor.value).toBe('local draft');
    expect(editor.getAttribute('data-database-history-hotkeys')).toBeNull();
    // The grid keeps the row of such an editor.
    expect(editor.hasAttribute('data-unsaved')).toBe(true);

    fireEvent.blur(editor);

    expect(mockUpdateCell).toHaveBeenCalledTimes(1);
    expect(mockUpdateCell).toHaveBeenCalledWith('local draft');
    expect(onExit).toHaveBeenCalledTimes(1);
  });
});

describe('TextCellEditing when its row leaves the grid', () => {
  const onExit = jest.fn();
  const type = (value: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value } });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('saves the link that is being typed', () => {
    const { unmount } = render(
      <TextCellEditing defaultValue='appflowy.com' fieldId='field-id' onExit={onExit} rowId='row-id' />
    );

    type('appflowy.com/what-is-new');
    expect(mockUpdateCell).not.toHaveBeenCalled();
    unmount();
    expect(mockUpdateCell).toHaveBeenCalledTimes(1);
    expect(mockUpdateCell).toHaveBeenCalledWith('appflowy.com/what-is-new');
    // The row can come back, and its cell is still the open one.
    expect(onExit).not.toHaveBeenCalled();
  });

  it('writes nothing if the link is the same again, or has only changed elsewhere', () => {
    const { rerender, unmount } = render(<TextCellEditing defaultValue='before' fieldId='field-id' rowId='row-id' />);

    type('something else');
    type('before');
    rerender(<TextCellEditing defaultValue='remote value' fieldId='field-id' rowId='row-id' />);
    unmount();
    expect(mockUpdateCell).not.toHaveBeenCalled();
  });

  it.each([
    ['Enter', 13],
    ['Escape', 27],
  ])('does not save again what %s has saved', (key, keyCode) => {
    const { unmount } = render(<TextCellEditing defaultValue='' fieldId='field-id' rowId='row-id' />);

    type('appflowy.com');
    fireEvent.keyDown(screen.getByRole('textbox'), { key, keyCode, which: keyCode });
    unmount();
    expect(mockUpdateCell).toHaveBeenCalledTimes(1);
  });

  it('writes nothing when React mounts it twice in development', () => {
    const { unmount } = render(
      <StrictMode>
        <TextCellEditing defaultValue='' fieldId='field-id' rowId='row-id' />
      </StrictMode>
    );

    expect(mockUpdateCell).not.toHaveBeenCalled();
    type('appflowy.com');
    unmount();
    expect(mockUpdateCell).toHaveBeenCalledTimes(1);
  });
});
