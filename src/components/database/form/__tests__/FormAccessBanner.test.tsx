import { fireEvent, render, screen } from '@testing-library/react';

import { FormAccessBanner } from '../FormAccessBanner';
import { FormShareState } from '../useFormShare';

import type { ReactNode } from 'react';

const mockUseFormShareContext = jest.fn<FormShareState, []>();

jest.mock('../FormShareContext', () => ({
  useFormShareContext: () => mockUseFormShareContext(),
}));

jest.mock('../FormSharePopover', () => ({
  FormSharePopover: ({ trigger }: { trigger: ReactNode }) => <>{trigger}</>,
}));

function shareState(overrides: Partial<FormShareState> = {}): FormShareState {
  return {
    canUpdateSettings: true,
    info: {
      token: 'token',
      tier: 'public',
      anonymous: true,
      submission_access: 'none',
      share_url: 'https://appflowy.test/form/token',
      created_at: '2026-08-28T00:00:00Z',
    },
    isLoading: false,
    error: null,
    retryBootstrap: jest.fn(),
    retryMutation: jest.fn(),
    setTier: jest.fn(),
    setAnonymous: jest.fn(),
    setSubmissionAccess: jest.fn(),
    resolveShareUrl: () => 'https://appflowy.test/form/token',
    ...overrides,
  };
}

describe('FormAccessBanner', () => {
  it('blocks publishing a broken rule but lets the owner disable the link', () => {
    const state = shareState();

    mockUseFormShareContext.mockReturnValue(state);
    render(<FormAccessBanner brokenQuestion={2} />);
    expect(screen.getByRole('alert').textContent).toContain('question 2');
    expect(screen.queryByText('Change')).toBeNull();
    fireEvent.click(screen.getByText('Close form'));
    expect(state.setTier).toHaveBeenCalledWith('closed');
  });

  it('gives a broken rule the same warning banner as a public link', () => {
    mockUseFormShareContext.mockReturnValue(shareState());
    const { rerender } = render(<FormAccessBanner />);
    const banner = screen.getByTestId('form-access-banner').className;

    rerender(<FormAccessBanner brokenQuestion={2} />);
    const alert = screen.getByRole('alert');

    expect(alert.className).toBe(banner);
    expect(alert.querySelector('svg')).toBeTruthy();
  });

  it.each([
    ['cannot change the settings', { canUpdateSettings: false }],
    ['already closed the form', { info: { ...shareState().info!, tier: 'closed' as const } }],
  ])('shows the broken rule without a close action to someone who %s', (_, overrides) => {
    mockUseFormShareContext.mockReturnValue(shareState(overrides));
    render(<FormAccessBanner brokenQuestion={3} />);
    expect(screen.getByRole('alert').textContent).toContain('question 3');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('does not present an active share as healthy when its respondent URL is invalid', () => {
    mockUseFormShareContext.mockReturnValue(shareState({ resolveShareUrl: () => '' }));

    render(<FormAccessBanner />);

    expect(screen.getByText('Form link unavailable.')).toBeTruthy();
  });
});
