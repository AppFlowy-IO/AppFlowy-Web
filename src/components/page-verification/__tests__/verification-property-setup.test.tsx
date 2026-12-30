import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import {
  VerificationPropertyControl,
  VerificationSetupHost,
} from '@/components/page-verification/VerificationPropertyControl';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { SERVER_INFO_LOADING, updateServerInfo } from '@/utils/server-info';

const mockCreate = jest.fn();
const mockRefresh = jest.fn();
let mockVerification: Record<string, unknown>;
let mockCanUpgrade: boolean;

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/page-verification/database', () => ({ useDatabaseVerification: () => mockVerification }));
jest.mock('../VerificationUpgrade', () => ({
  VerificationUpgrade: () => <div>Upgrade checkout</div>,
  useCanUpgrade: () => mockCanUpgrade,
}));

const view = () => (
  <VerificationSetupHost>
    <DropdownMenu>
      <DropdownMenuTrigger>Settings</DropdownMenuTrigger>
      <DropdownMenuContent>
        <VerificationPropertyControl />
      </DropdownMenuContent>
    </DropdownMenu>
  </VerificationSetupHost>
);

function openSetup() {
  const { rerender } = render(view());

  fireEvent.keyDown(screen.getByText('Settings'), { key: 'Enter' });
  fireEvent.click(screen.getByTestId('verification-setup'));
  return { rerender: () => rerender(view()) };
}

function hostServer(self_hosted: boolean) {
  updateServerInfo(getCloudBaseURL(), {
    status: 'available',
    info: { enable_page_history: true, enable_page_verification: true, self_hosted },
  });
}

afterEach(() => updateServerInfo(getCloudBaseURL(), SERVER_INFO_LOADING));

beforeEach(() => {
  mockCanUpgrade = true;
  mockCreate.mockReset().mockResolvedValue(undefined);
  mockRefresh.mockReset().mockResolvedValue(undefined);
  mockVerification = {
    state: { can_edit: true, eligible: true },
    store: { refresh: mockRefresh },
    create: mockCreate,
    readOnly: false,
  };
});

it('adds the property in a dialog that stays when the menu closes and until the server has answered', async () => {
  let finish!: () => void;

  mockCreate.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  openSetup();
  expect(screen.queryByRole('menu')).toBeNull();
  const dialog = screen.getByRole('dialog', { name: 'grid.verification.addProperty' });

  expect(screen.getByText('grid.verification.addPropertyDescription')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'grid.verification.addProperty' }));
  expect(dialog.getAttribute('aria-busy')).toBe('true');
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBe(dialog);
  finish();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mockCreate).toHaveBeenCalledTimes(1);
});

it('shows a failure in the dialog and tries again from there', async () => {
  mockCreate.mockRejectedValueOnce(new Error('Connection lost'));
  openSetup();
  const add = screen.getByRole('button', { name: 'grid.verification.addProperty' });

  fireEvent.click(add);
  expect((await screen.findByRole('alert')).textContent).toBe('grid.verification.updateFailed');
  fireEvent.click(add);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mockCreate).toHaveBeenCalledTimes(2);
});

it('starts the upgrade instead of adding the property without a plan', () => {
  hostServer(false);
  mockVerification.state = { can_edit: true, eligible: false };
  openSetup();
  expect(screen.getByRole('dialog', { name: 'grid.verification.upgradeTitle' })).toBeTruthy();
  expect(screen.getByText('grid.verification.upgradePageDescription')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'grid.verification.upgrade' }));
  expect(screen.getByText('Upgrade checkout')).toBeTruthy();
  expect(mockCreate).not.toHaveBeenCalled();
});

it('tells a member whom to ask for a plan instead of offering a button that fails', () => {
  mockCanUpgrade = false;
  hostServer(false);
  mockVerification.state = { can_edit: true, eligible: false };
  openSetup();
  expect(screen.getByText('grid.verification.upgradePageDescription')).toBeTruthy();
  expect(screen.getByText('presentationErrors.askOwner')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'grid.verification.upgrade' })).toBeNull();
  expect(screen.getByRole('dialog').querySelectorAll('[data-slot="dialog-footer"] button')).toHaveLength(1);
});

it('asks for no plan on a self-hosted server, also when that becomes known while the dialog is open', async () => {
  mockVerification.state = { can_edit: true, eligible: false };
  openSetup();
  act(() => hostServer(true));
  expect(screen.queryByText('grid.verification.upgradePageDescription')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'grid.verification.addProperty' }));
  await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
});

it('explains a missing permission without offering an action', () => {
  mockVerification.state = { can_edit: false, eligible: true };
  openSetup();
  expect(screen.getByText('grid.verification.editPermissionRequired')).toBeTruthy();
  expect(screen.getByRole('dialog').querySelectorAll('[data-slot="dialog-footer"] button')).toHaveLength(1);
});

it('says that the records of an earlier column come back', () => {
  mockVerification.state = { can_edit: true, eligible: true, property: { id: 'property' } };
  openSetup();
  expect(screen.getByText('grid.verification.addPropertyAgainDescription')).toBeTruthy();
});

it.each([
  ['asks the server again when it did not answer', undefined, 'unavailable', 'button.tryAgain', mockRefresh],
  [
    'connects a property that lost its connection',
    { can_edit: true, eligible: true },
    'reconnectDescription',
    'grid.verification.reconnect',
    mockCreate,
  ],
])('%s', async (_case, state, description, label, action) => {
  mockVerification = { ...mockVerification, state, nativeField: new Map() };
  openSetup();
  expect(screen.getByText(`grid.verification.${description}`)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: label }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(action).toHaveBeenCalledTimes(1);
  expect(mockCreate.mock.calls.length + mockRefresh.mock.calls.length).toBe(1);
});

it('closes when the property is connected by somebody else', () => {
  const { rerender } = openSetup();

  mockVerification = { ...mockVerification, nativeField: new Map(), fieldId: 'verification' };
  rerender();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it.each([
  ['the property is connected', { fieldId: 'verification', nativeField: new Map() }],
  ['the database has no server state', { store: undefined, state: undefined }],
  ['it is unknown whether the server offers Verification', { state: undefined }],
  ['the columns are only a copy', { isColumnCopy: true }],
])('shows no row when %s', (_case, verification) => {
  mockVerification = { ...mockVerification, ...verification };
  render(view());
  fireEvent.keyDown(screen.getByText('Settings'), { key: 'Enter' });
  expect(screen.getByRole('menu')).toBeTruthy();
  expect(screen.queryByTestId('verification-setup')).toBeNull();
});
