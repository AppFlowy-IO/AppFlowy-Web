import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { toast } from 'sonner';

import { AuthService } from '@/application/services/domains';

import EmailLogin from '../EmailLogin';
import { LOGIN_ACTION } from '../const';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { provider: string }) => params?.provider ?? key,
  }),
}));

jest.mock('@/application/services/domains', () => ({
  AuthService: {
    getSamlLoginOptions: jest.fn(),
    signInSaml: jest.fn(),
    signInMagicLink: jest.fn(),
  },
}));

jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));

const discover = jest.mocked(AuthService.getSamlLoginOptions);
const requiredProvider = { id: 'company', label: 'Company SSO' };
const providers = [requiredProvider, { id: 'other', label: 'Other provider' }];

function Location() {
  return <output data-testid='search'>{useLocation().search}</output>;
}

function renderEmailLogin(samlEnabled = true) {
  const view = render(
    <MemoryRouter initialEntries={['/login?redirectTo=%2Fapp']}>
      <EmailLogin redirectTo='/app' samlEnabled={samlEnabled} />
      <Location />
    </MemoryRouter>
  );

  fireEvent.change(screen.getByTestId('login-email-input'), { target: { value: 'alice@Example.TEST' } });
  return view;
}

describe('Email login with a managed domain', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    discover.mockResolvedValue({ providers, requiredProvider });
  });

  it('connects the visible email label and validation feedback to the input', () => {
    renderEmailLogin();
    const email = screen.getByRole('textbox', { name: 'signIn.emailHint' });

    fireEvent.change(email, { target: { value: 'incomplete' } });
    fireEvent.click(screen.getByTestId('login-password-button'));

    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(email.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
    expect(discover).not.toHaveBeenCalled();

    fireEvent.change(email, { target: { value: 'alice@example.test' } });
    expect(email.getAttribute('aria-invalid')).toBe('false');
    expect(email.hasAttribute('aria-describedby')).toBe(false);
  });

  it.each(['login-magic-link-button', 'login-password-button'])(
    'explains enforced SSO before redirecting from %s',
    async (button) => {
      renderEmailLogin();
      expect(discover).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId(button));

      const required = await screen.findByRole('button', { name: 'Company SSO' });

      expect(discover).toHaveBeenCalledWith('example.test');
      expect(screen.getByText('web.organizationRequiresSso')).toBeTruthy();
      expect(screen.queryByTestId('login-password-button')).toBeNull();
      expect(screen.queryByTestId('login-magic-link-button')).toBeNull();
      expect(screen.getByTestId('search').textContent).toBe('?redirectTo=%2Fapp');
      expect(AuthService.signInMagicLink).not.toHaveBeenCalled();
      expect(AuthService.signInSaml).not.toHaveBeenCalled();
      fireEvent.click(required);
      fireEvent.click(required);
      expect(AuthService.signInSaml).toHaveBeenCalledTimes(1);
      expect(AuthService.signInSaml).toHaveBeenCalledWith({
        redirectTo: '/app',
        domain: 'example.test',
        providerId: 'company',
      });
    }
  );

  it('returns to email sign-in when the entered domain changes', async () => {
    renderEmailLogin();
    fireEvent.click(screen.getByTestId('login-password-button'));
    await screen.findByTestId('login-required-sso-button');
    fireEvent.change(screen.getByTestId('login-email-input'), { target: { value: 'bob@personal.test' } });
    discover.mockResolvedValueOnce({ providers: [], requiredProvider: undefined });
    fireEvent.click(screen.getByTestId('login-magic-link-button'));
    await waitFor(() => expect(screen.getByTestId('search').textContent).toContain('action=' + LOGIN_ACTION.CHECK_EMAIL));
    expect(discover).toHaveBeenLastCalledWith('personal.test');
    expect(AuthService.signInMagicLink).toHaveBeenCalledWith({ email: 'bob@personal.test', redirectTo: '/app' });
    expect(AuthService.signInSaml).not.toHaveBeenCalled();
  });

  it('allows password sign-in for a domain with optional SAML providers', async () => {
    discover.mockResolvedValueOnce({ providers, requiredProvider: undefined });
    renderEmailLogin();
    fireEvent.click(screen.getByTestId('login-password-button'));
    await waitFor(() => expect(screen.getByTestId('search').textContent).toContain('action=' + LOGIN_ACTION.ENTER_PASSWORD));
    expect(AuthService.signInMagicLink).not.toHaveBeenCalled();
  });

  it('skips domain discovery on servers without SAML', async () => {
    renderEmailLogin(false);
    fireEvent.click(screen.getByTestId('login-magic-link-button'));
    await waitFor(() => expect(screen.getByTestId('search').textContent).toContain('action=' + LOGIN_ACTION.CHECK_EMAIL));
    expect(AuthService.signInMagicLink).toHaveBeenCalledTimes(1);
    expect(discover).not.toHaveBeenCalled();
  });

  it('keeps email private on lookup failures and allows a fresh request', async () => {
    discover.mockRejectedValueOnce({ code: 429 });
    renderEmailLogin();
    fireEvent.click(screen.getByTestId('login-magic-link-button'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('tooManyRequests'));
    expect(AuthService.signInMagicLink).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('login-password-button'));
    expect(await screen.findByTestId('login-required-sso-button')).toBeTruthy();
  });

  it('does not send a magic link after the form has closed during discovery', async () => {
    let finish!: () => void;

    discover.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ providers: [], requiredProvider: undefined });
      })
    );
    const { unmount } = renderEmailLogin();

    fireEvent.click(screen.getByTestId('login-magic-link-button'));
    unmount();
    await act(async () => finish());
    expect(AuthService.signInMagicLink).not.toHaveBeenCalled();
  });
});
