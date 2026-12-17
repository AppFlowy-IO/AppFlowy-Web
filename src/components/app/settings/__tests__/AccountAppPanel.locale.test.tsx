import { act, fireEvent, render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';

import { AccountAppPanel } from '../AccountAppPanel';

jest.mock('@/i18n/config', () => ({ i18nInstance: { language: 'ja-JP', changeLanguage: jest.fn() } }));
jest.mock('@/components/main/app.hooks', () => ({
  useAppConfig: () => ({ currentUser: { metadata: {} }, updateCurrentUser: jest.fn() }),
}));
jest.mock('@/application/services/domains', () => ({
  AuthService: { getUserAuthInfo: jest.fn(async () => ({ is_non_default_password: false })) },
  UserService: { getCurrentRaw: jest.fn(async () => undefined) },
}));

it('updates both week-start choices and the selected day when the language changes', async () => {
  const i18n = createInstance();

  await i18n.init({ lng: 'ja-JP', resources: {}, fallbackLng: false });
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <AccountAppPanel />
      </MemoryRouter>
    </I18nextProvider>
  );

  const dropdown = screen.getByTestId('start-week-on-dropdown');

  expect(dropdown.textContent).toContain('日曜日');
  fireEvent.click(dropdown);
  expect((await screen.findByTestId('start-week-0')).textContent).toBe('日曜日');
  expect(screen.getByTestId('start-week-1').textContent).toBe('月曜日');

  await act(async () => {
    await i18n.changeLanguage('ko-KR');
  });
  expect(dropdown.textContent).toContain('일요일');
  expect(screen.getByTestId('start-week-0').textContent).toBe('일요일');
  expect(screen.getByTestId('start-week-1').textContent).toBe('월요일');
});
