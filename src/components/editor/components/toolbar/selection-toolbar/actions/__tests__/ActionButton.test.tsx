import { fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';

import ActionButton from '../ActionButton';

test('a disabled action still shows its tooltip without accepting clicks', async () => {
  const onClick = jest.fn();
  const ref = createRef<HTMLButtonElement>();
  const action = (disabled: boolean) => (
    <ActionButton ref={ref} disabled={disabled} tooltip='Formula' onClick={onClick}>
      ∑
    </ActionButton>
  );
  const { rerender } = render(action(true));
  const button = screen.getByRole('button', { name: 'Formula' });

  expect(ref.current).toBe(button);
  expect(ref.current?.disabled).toBe(true);
  fireEvent.click(button);
  expect(onClick).not.toHaveBeenCalled();
  fireEvent.mouseOver(button.parentElement!);
  expect((await screen.findByRole('tooltip')).textContent).toBe('Formula');

  rerender(action(false));
  const enabled = screen.getByRole('button', { name: 'Formula' });

  expect(ref.current).toBe(enabled);
  fireEvent.click(enabled);
  expect(onClick).toHaveBeenCalledTimes(1);
});
