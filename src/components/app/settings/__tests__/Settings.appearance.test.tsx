import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { ThemeModeContext } from '@/components/main/useAppThemeMode';
import { SettingsDialog } from '@/components/app/settings/Settings';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/app.hooks', () => ({
  useCurrentWorkspaceId: () => 'workspace-1',
  useUserWorkspaceInfo: () => undefined,
  useIsOfficialHosted: () => false,
}));
jest.mock('@/components/app/settings/AccountAppPanel', () => ({ AccountAppPanel: () => null }));
jest.mock('@/components/app/settings/ProfilePanel', () => ({ ProfilePanel: () => null }));
jest.mock('@/components/app/settings/MembersPanel', () => ({ MembersPanel: () => null }));
jest.mock('@/components/app/settings/ManageDataPanel', () => ({ ManageDataPanel: () => null }));

function SettingsAppearanceHarness() {
  const [isDark, setDark] = useState(false);

  return (
    <MemoryRouter>
      <ThemeModeContext.Provider value={{ isDark, setDark }}>
        <SettingsDialog open onClose={jest.fn()} />
      </ThemeModeContext.Provider>
    </MemoryRouter>
  );
}

describe('Settings appearance entry', () => {
  it('opens the appearance panel from the settings menu and switches theme', () => {
    render(<SettingsAppearanceHarness />);

    const entry = screen.getByTestId('settings-menu-appearance');

    expect(entry.textContent).toBe('settings.menu.appearance');
    fireEvent.click(entry);

    expect(screen.getByTestId('appearance-panel')).toBeTruthy();
    expect(screen.getByTestId('appearance-theme-light').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('appearance-theme-dark').getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(screen.getByTestId('appearance-theme-dark'));

    expect(screen.getByTestId('appearance-theme-light').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('appearance-theme-dark').getAttribute('aria-pressed')).toBe('true');
  });
});
