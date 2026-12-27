import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import { FieldType, parseChecklistFlexible } from '@/application/database-yjs';
import { ChecklistCell } from '@/components/database/components/cell/checklist/ChecklistCell';

const mockUpdateCell = jest.fn();

jest.mock('lodash-es', () => jest.requireActual('lodash'));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs/dispatch', () => ({ useUpdateCellDispatch: () => mockUpdateCell }));
jest.mock('@/components/database/components/cell/checklist/TaskList', () => () => null);

const cell = {
  fieldType: FieldType.Checklist as const,
  data: JSON.stringify({ options: [{ id: 'milk', name: 'Buy milk', color: 'Purple' }], selected_option_ids: ['milk'] }),
  createdAt: 0,
  lastModified: 0,
};

/** The checklist of a row, with its menu open. */
function Row() {
  const [editing, setEditing] = useState(true);

  return <ChecklistCell cell={cell} rowId='row' fieldId='tasks' editing={editing} setEditing={setEditing} />;
}

const newTask = () => screen.queryByPlaceholderText<HTMLTextAreaElement>('grid.checklist.addNew');
const type = (value: string) => fireEvent.change(newTask() as HTMLElement, { target: { value } });
const savedTasks = () => parseChecklistFlexible(mockUpdateCell.mock.calls[0][0])?.options?.map(({ name }) => name);

beforeAll(() => {
  global.ResizeObserver = class {
    observe = jest.fn();
    unobserve = jest.fn();
    disconnect = jest.fn();
  };
});

beforeEach(() => mockUpdateCell.mockClear());

describe('a task that is being typed', () => {
  it('is added when the row of the open menu leaves the grid', () => {
    const { unmount } = render(<Row />);

    type('Buy bread');
    expect(mockUpdateCell).not.toHaveBeenCalled();
    unmount();
    expect(mockUpdateCell).toHaveBeenCalledTimes(1);
    expect(savedTasks()).toEqual(['Buy milk', 'Buy bread']);
  });

  it('is dropped when the user closes the menu', () => {
    const { unmount } = render(<Row />);

    type('Buy bread');
    fireEvent.keyDown(newTask() as HTMLElement, { key: 'Escape' });
    expect(newTask()).toBeNull();
    unmount();
    expect(mockUpdateCell).not.toHaveBeenCalled();
  });

  it('is added once', () => {
    const { unmount } = render(<Row />);

    type('Buy bread');
    fireEvent.keyDown(newTask() as HTMLElement, { key: 'Enter', keyCode: 13, which: 13 });
    unmount();
    expect(mockUpdateCell).toHaveBeenCalledTimes(1);
    expect(savedTasks()).toEqual(['Buy milk', 'Buy bread']);
  });

  it('is not made of blanks', () => {
    const { unmount } = render(<Row />);

    type('  ');
    unmount();
    expect(mockUpdateCell).not.toHaveBeenCalled();
  });
});
