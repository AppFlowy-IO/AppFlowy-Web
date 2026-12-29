import { act, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useState } from 'react';

import { useNavigationKey } from '../useNavigationKey';

const mockBoard = {
  selectedCardIds: [],
  editingCardId: null,
  creatingColumnId: null,
  setSelectedCardIds: jest.fn(),
  setEditingCardId: jest.fn(),
  setCreatingColumnId: jest.fn(),
  createCard: jest.fn(),
  moveCard: jest.fn(),
};
const onDelete = jest.fn();
const onEnter = jest.fn();

jest.mock('@/application/database-yjs', () => ({
  useDatabaseContext: () => ({ isDocumentBlock: false, readOnly: false }),
}));
jest.mock('@/components/database/board/BoardProvider', () => ({ useBoardContext: () => mockBoard }));

function Board({ children }: { children?: ReactNode }) {
  const [element, setElement] = useState<HTMLElement | null>(null);

  useNavigationKey(element, { onDelete, onEnter });
  return (
    <div ref={setElement}>
      <div data-card-id='todo/first' tabIndex={-1} />
      {children}
    </div>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  Element.prototype.scrollIntoView = jest.fn();
});

test.each(['dialog', 'alertdialog', 'menu', 'listbox'])('keys that are pressed in a %s stay there', (role) => {
  render(
    <>
      <Board />
      <div role={role}>
        <input />
      </div>
    </>
  );
  const input = screen.getByRole('textbox');
  // fireEvent answers false when the board took the key.
  const press = (key: string) => fireEvent.keyDown(input, { key });

  input.focus();
  expect(press('ArrowDown')).toBe(true);
  expect(mockBoard.setSelectedCardIds).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(input);

  act(() => void fireEvent.keyDown(document.body, { key: 'ArrowDown' }));
  expect(mockBoard.setSelectedCardIds).toHaveBeenCalledWith(['todo/first']);
  expect(['n', 'e', 'Enter', 'Backspace', 'Escape'].map(press)).toEqual([true, true, true, true, true]);
  for (const action of [mockBoard.setCreatingColumnId, mockBoard.setEditingCardId, onEnter, onDelete])
    expect(action).not.toHaveBeenCalled();
});

test('a board that is shown in a dialog keeps its keys', () => {
  render(
    <div role='dialog'>
      <button>Close</button>
      <Board />
    </div>
  );
  expect(fireEvent.keyDown(screen.getByRole('button'), { key: 'ArrowDown' })).toBe(false);
  fireEvent.keyDown(document.activeElement!, { key: 'n' });
  expect(mockBoard.setCreatingColumnId).toHaveBeenCalledWith('todo');
});
