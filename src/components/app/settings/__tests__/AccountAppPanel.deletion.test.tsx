import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { UserService } from '@/application/services/domains';
import { AccountAppPanel } from '@/components/app/settings/AccountAppPanel';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => (key === 'newSettings.myAccount.deleteAccount.confirmHint3' ? 'DELETE MY ACCOUNT' : key),
  }),
}));
jest.mock('@/i18n/config', () => ({ i18nInstance: { language: 'en' } }));
jest.mock('@/components/main/app.hooks', () => ({
  useAppConfig: () => ({ currentUser: { uid: 123, metadata: {} }, updateCurrentUser: jest.fn() }),
}));
jest.mock('@/application/services/domains', () => ({
  AuthService: { getUserAuthInfo: jest.fn(async () => undefined) },
  UserService: {
    getCurrentRaw: jest.fn(async () => undefined),
    deleteAccount: jest.fn(),
  },
}));
jest.mock('sonner', () => ({ toast: { error: jest.fn(), success: jest.fn() } }));

const openDialog = async () => {
  fireEvent.click(screen.getByTestId('delete-account-button'));
  const dialog = within(await screen.findByRole('dialog'));

  return {
    confirm: dialog.getByTestId<HTMLButtonElement>('delete-account-confirm'),
    input: dialog.getByRole<HTMLInputElement>('textbox', { name: 'newSettings.myAccount.deleteAccount.confirmHint1' }),
    checkbox: dialog.getByRole<HTMLInputElement>('checkbox', {
      name: 'newSettings.myAccount.deleteAccount.confirmHint2',
    }),
  };
};

beforeEach(() => {
  jest.clearAllMocks();
  render(
    <MemoryRouter>
      <AccountAppPanel />
    </MemoryRouter>
  );
});

it('requires both the displayed phrase and the acknowledgement on every open', async () => {
  const { confirm, input, checkbox } = await openDialog();

  expect(confirm.disabled).toBe(true);
  fireEvent.click(checkbox);
  expect(confirm.disabled).toBe(true);
  fireEvent.change(input, { target: { value: 'DELETE MY ACCOUN' } });
  fireEvent.click(confirm);
  expect(UserService.deleteAccount).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: 'DELETE MY ACCOUNT' } });
  expect(confirm.disabled).toBe(false);
  fireEvent.click(checkbox);
  expect(confirm.disabled).toBe(true);
  fireEvent.click(checkbox);
  fireEvent.keyDown(input, { key: 'Escape' });

  const reopened = await openDialog();

  expect(reopened.input.value).toBe('');
  expect(reopened.checkbox.checked).toBe(false);
  expect(reopened.confirm.disabled).toBe(true);
  expect(UserService.deleteAccount).not.toHaveBeenCalled();
});

it('prevents a second submission while pending and allows retry on failure', async () => {
  const { confirm, input, checkbox } = await openDialog();
  let reject: (error: Error) => void;

  jest.mocked(UserService.deleteAccount).mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    })
  );
  fireEvent.change(input, { target: { value: input.placeholder } });
  fireEvent.click(checkbox);
  fireEvent.click(confirm);
  expect(confirm.disabled).toBe(true);
  fireEvent.click(confirm);
  expect(UserService.deleteAccount).toHaveBeenCalledTimes(1);
  reject!(new Error('offline'));
  await waitFor(() => expect(confirm.disabled).toBe(false));
  expect(input.value).toBe('DELETE MY ACCOUNT');
  expect(checkbox.checked).toBe(true);
});
