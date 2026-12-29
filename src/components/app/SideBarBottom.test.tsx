import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { useIsOfficialHosted } from '@/components/app/hooks/useServerInfo';

import SideBarBottom from './SideBarBottom';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/quick-note', () => ({ QuickNote: () => null }));
jest.mock('@/components/app/hooks/useServerInfo', () => ({ useIsOfficialHosted: jest.fn() }));

afterEach(() => {
  jest.restoreAllMocks();
});

it('opens the public template catalog outside the workspace in a separate tab', () => {
  jest.mocked(useIsOfficialHosted).mockReturnValue(true);
  const open = jest.spyOn(window, 'open').mockReturnValue(null);

  render(<MemoryRouter><SideBarBottom /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'template.label' }));
  expect(open).toHaveBeenCalledWith('https://appflowy.com/templates', '_blank', 'noopener,noreferrer');
});

it('keeps the hosted-only shortcut hidden on other servers', () => {
  jest.mocked(useIsOfficialHosted).mockReturnValue(false);
  render(<MemoryRouter><SideBarBottom /></MemoryRouter>);
  expect(screen.queryByRole('button', { name: 'template.label' })).toBeNull();
});
