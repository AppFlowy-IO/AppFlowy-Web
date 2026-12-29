import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { AuthService } from '@/application/services/domains';

import SamlLoginDialog from '../SamlLoginDialog';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@/application/services/domains', () => ({
  AuthService: { getSamlLoginOptions: jest.fn() },
}));

const discover = jest.mocked(AuthService.getSamlLoginOptions);
const providers = [
  { id: 'first', label: 'Main office' },
  { id: 'second', label: 'R&D' },
];

function openSamlDialog() {
  const onSubmit = jest.fn<(domain: string, providerId?: string) => Promise<void>>().mockResolvedValue();

  render(<SamlLoginDialog open onOpenChange={jest.fn()} onSubmit={onSubmit} />);
  const email = screen.getByLabelText('signIn.emailHint');
  const submit = screen.getByRole('button', { name: 'web.continueWithSso' });

  fireEvent.change(email, { target: { value: 'alice@Example.TEST' } });
  fireEvent.click(submit);
  return { email, submit, onSubmit };
}

describe('SamlLoginDialog', () => {
  beforeEach(() => {
    discover.mockReset();
  });

  it.each([
    { options: { providers: [], requiredProvider: undefined }, expected: undefined },
    { options: { providers: [providers[1]], requiredProvider: undefined }, expected: 'second' },
    { options: { providers, requiredProvider: providers[1] }, expected: 'second' },
  ])('resolves legacy, single and required routes without a chooser (%j)', async ({ options, expected }) => {
    discover.mockResolvedValue(options);
    const { onSubmit } = openSamlDialog();

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('example.test', expected));
    expect(discover).toHaveBeenCalledWith('example.test');
    expect(screen.queryByRole('radio')).toBeNull();
  });

  it('waits for an explicit selection when two providers share a domain', async () => {
    discover.mockResolvedValue({ providers, requiredProvider: undefined });
    const { onSubmit, submit, email } = openSamlDialog();

    const second = await screen.findByRole('radio', { name: 'R&D' });

    expect(submit).toHaveProperty('disabled', true);
    fireEvent.keyDown(email, { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(second);
    fireEvent.click(submit);
    fireEvent.keyDown(email, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('example.test', 'second');
    expect(discover).toHaveBeenCalledTimes(1);
  });

  it('clears the prior provider when the domain changes', async () => {
    discover.mockResolvedValueOnce({ providers, requiredProvider: undefined });
    discover.mockResolvedValueOnce({ providers: [], requiredProvider: undefined });
    const { onSubmit, submit, email } = openSamlDialog();

    fireEvent.click(await screen.findByRole('radio', { name: 'Main office' }));
    fireEvent.change(email, { target: { value: 'other@legacy.test' } });
    expect(screen.queryByRole('radio')).toBeNull();
    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('legacy.test', undefined));
  });

  it('lets the user retry failed discovery without starting domain-only login', async () => {
    discover.mockRejectedValueOnce(new Error('private diagnostic'));
    discover.mockResolvedValueOnce({ providers, requiredProvider: providers[1] });
    const { onSubmit, submit } = openSamlDialog();

    expect((await screen.findByRole('alert')).textContent).not.toContain('private diagnostic');
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('example.test', 'second'));
  });

  it('has an accessible name and description', () => {
    const onSubmit = jest.fn<(domain: string) => Promise<void>>().mockResolvedValue();

    render(<SamlLoginDialog open onOpenChange={jest.fn()} onSubmit={onSubmit} />);

    const dialog = screen.getByRole('dialog', { name: 'web.ssoLogin' });

    expect(dialog.getAttribute('aria-labelledby')).toBe('saml-login-title');
    expect(dialog.getAttribute('aria-describedby')).toBe('saml-login-description');
    expect(document.getElementById('saml-login-description')?.textContent).toBe('web.ssoLoginDescription');
  });
});
