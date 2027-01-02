import { act, fireEvent, render, screen } from '@testing-library/react';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';

import ar from '@/@types/translations/ar-SA.json';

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

it('shows the signed-in account actions in Arabic without the sign-in heading', async () => {
  const i18n = createInstance();

  await i18n.init({ lng: 'ar-SA', resources: { 'ar-SA': { translation: ar } }, fallbackLng: false });
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <AccountAppPanel />
      </MemoryRouter>
    </I18nextProvider>
  );

  expect(screen.queryByText('تسجيل الدخول إلى الحساب')).toBeNull();
  expect(screen.getAllByText('تسجيل الخروج')).toHaveLength(2);
  expect(screen.getByText('تنسيق التاريخ والوقت')).toBeTruthy();
  expect(screen.getByText('بداية الأسبوع')).toBeTruthy();
  expect(screen.getByText('كلمة المرور')).toBeTruthy();
  expect(screen.getAllByText('حذف الحساب')).toHaveLength(2);

  fireEvent.click(screen.getByTestId('delete-account-button'));
  const input = await screen.findByRole<HTMLInputElement>('textbox', { name: /حذف حسابي/ });

  expect(input.placeholder).toBe('حذف حسابي');
  fireEvent.change(input, { target: { value: input.placeholder } });
  const confirm = screen.getByTestId<HTMLButtonElement>('delete-account-confirm');

  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox'));
  expect(confirm.disabled).toBe(false);
});
