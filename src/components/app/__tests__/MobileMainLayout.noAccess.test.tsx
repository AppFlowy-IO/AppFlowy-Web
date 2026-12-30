import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';

import { Role } from '@/application/types';
import { ErrorType } from '@/application/utils/error-utils';
import MobileMainLayout from '@/components/app/MobileMainLayout';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

let mockRole: Role;

jest.mock('@/components/app/app.hooks', () => ({
  useAppViewId: () => 'revoked-view-id',
  useIsOfficialHosted: () => true,
  useUserWorkspaceInfoOptional: () => ({ selectedWorkspace: { id: 'workspace', role: mockRole } }),
  useViewErrorStatus: () => ({
    deleted: false,
    noAccess: true,
    notFound: false,
  }),
}));

jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => ({ uid: '1' }) }));

jest.mock('@/components/billing/UpgradePlan', () => ({
  __esModule: true,
  default: () => <div data-testid='upgrade-plan' />,
}));

jest.mock('@/components/_shared/scroller', () => ({
  AFScroller: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

jest.mock('@/components/_shared/mobile-topbar/MobileTopBar', () => ({
  __esModule: true,
  default: () => <div data-testid='mobile-topbar' />,
}));

jest.mock('@/components/app/Main', () => ({
  __esModule: true,
  default: () => <div data-testid='main-content' />,
}));

jest.mock('@/components/error/PageHasBeenDeleted', () => ({
  __esModule: true,
  default: () => <div data-testid='deleted-page' />,
}));

jest.mock('@/components/error/RecordNotFound', () => ({
  __esModule: true,
  default: ({ error, viewId }: { error?: { type?: ErrorType }; viewId?: string }) => (
    <div data-testid='record-not-found' data-error-type={error?.type} data-view-id={viewId} />
  ),
}));

jest.mock('@/components/error/SomethingError', () => ({
  __esModule: true,
  default: () => <div data-testid='something-error' />,
}));

beforeEach(() => {
  mockRole = Role.Member;
});

it.each([
  [Role.Owner, 1],
  [Role.Member, 0],
])('has the plan comparison only for those who can buy a plan (role %s)', async (role, count) => {
  mockRole = role;
  render(<MobileMainLayout />);
  await screen.findByTestId('mobile-topbar');
  expect(screen.queryAllByTestId('upgrade-plan')).toHaveLength(count);
});

describe('MobileMainLayout access state', () => {
  it('replaces cached page content with the forbidden state after access is revoked', async () => {
    render(<MobileMainLayout />);

    await screen.findByTestId('mobile-topbar');

    const error = screen.getByTestId('record-not-found');

    expect(error.getAttribute('data-error-type')).toBe(ErrorType.Forbidden);
    expect(error.getAttribute('data-view-id')).toBe('revoked-view-id');
    expect(screen.queryByTestId('main-content')).toBeNull();
  });
});
