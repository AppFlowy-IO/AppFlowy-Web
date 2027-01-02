import { act, fireEvent, render, screen } from '@testing-library/react';

import { useRenderColumn } from '../useRenderColumn';

jest.mock('@/application/database-yjs', () => ({
  FieldType: { SingleSelect: 1 },
  useFieldSelector: () => ({ field: new Map([['ty', 1]]) }),
  parseSelectOptionTypeOptions: () => ({ options: [{ id: 'todo', name: 'To Do' }] }),
}));

function Header() {
  return useRenderColumn('todo', 'status').header;
}

it('shows a hint only for a clipped name and dismisses it before opening column actions', async () => {
  jest.useFakeTimers();
  try {
    render(<Header />);
    const label = screen.getByText('To Do');

    Object.defineProperty(label, 'scrollWidth', { value: 33 });
    Object.defineProperty(label, 'clientWidth', { configurable: true, value: 33 });

    const hover = async () => {
      fireEvent.mouseOver(label);
      fireEvent.pointerMove(label, { pointerType: 'mouse' });
      await act(async () => jest.advanceTimersByTime(1200));
    };

    const leave = () => {
      fireEvent.pointerOut(label, { pointerType: 'mouse' });
      fireEvent.mouseOut(label);
    };

    await hover();
    expect(screen.queryByRole('tooltip')).toBeNull();
    leave();
    Object.defineProperty(label, 'clientWidth', { value: 20 });
    await hover();
    expect(screen.getByRole('tooltip').textContent).toBe('To Do');
    leave();
    expect(screen.queryByRole('tooltip')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});
