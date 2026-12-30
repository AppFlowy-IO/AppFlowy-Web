import { render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { toast } from 'sonner';

import { Role } from '@/application/types';

import { VerificationUpgrade } from '../VerificationUpgrade';

let mockRole: Role | undefined;

jest.mock('sonner', () => ({ toast: { error: jest.fn() } }));
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/app.hooks', () => ({
  useUserWorkspaceInfoOptional: () => ({ selectedWorkspace: { id: 'workspace', role: mockRole } }),
}));
jest.mock('@/components/app/hooks/useServerInfo', () => ({ useIsOfficialHosted: () => true }));
jest.mock('@/components/main/app.hooks', () => ({ useCurrentUserOptional: () => ({ uid: '1' }) }));

function Address() {
  return <output>{useLocation().search}</output>;
}

function upgrade(role: Role) {
  mockRole = role;
  const onDone = jest.fn();

  render(
    <MemoryRouter initialEntries={['/app/workspace/page?r=row']}>
      <VerificationUpgrade onDone={onDone} />
      <Address />
    </MemoryRouter>
  );
  expect(onDone).toHaveBeenCalledTimes(1);
}

beforeEach(() => jest.mocked(toast.error).mockClear());

it('opens the plan comparison for the owner of the workspace', () => {
  upgrade(Role.Owner);
  expect(screen.getByRole('status').textContent).toBe('?r=row&action=change_plan');
  expect(toast.error).not.toHaveBeenCalled();
});

it('tells a member that the workspace has to be upgraded', () => {
  upgrade(Role.Member);
  expect(screen.getByRole('status').textContent).toBe('?r=row');
  expect(toast.error).toHaveBeenCalledWith('billingLimits.workspaceProRequired');
});
