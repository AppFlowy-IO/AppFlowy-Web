import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import MobileMore from './MobileMore';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

afterEach(() => {
  jest.restoreAllMocks();
});

it.each([
  ['template.label', 'https://appflowy.com/templates'],
  ['questionBubble.help', 'https://discord.gg/9Q2xaN37tV'],
])('opens %s in an isolated tab and closes the menu', (label, url) => {
  const open = jest.spyOn(window, 'open').mockReturnValue(null);
  const onClose = jest.fn();

  render(
    <MemoryRouter>
      <MobileMore onClose={onClose} />
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('button'));
  fireEvent.click(screen.getByRole('button', { name: label }));
  expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer');
  expect(onClose).toHaveBeenCalledTimes(1);
});
