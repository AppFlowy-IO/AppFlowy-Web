import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { FieldType } from '@/application/database-yjs';
import { YjsDatabaseKey } from '@/application/types';
import GridNewProperty from '@/components/database/components/grid/grid-column/GridNewProperty';
import PropertySelectTrigger from '@/components/database/components/property/PropertySelectTrigger';
import { useVerificationPropertyConversion } from '@/components/page-verification/useVerificationPropertyConversion';
import { VerificationPropertyControl } from '@/components/page-verification/VerificationPropertyControl';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { SERVER_INFO_LOADING, updateServerInfo } from '@/utils/server-info';

import type { HTMLAttributes, ReactNode } from 'react';

const mockNewProperty = jest.fn(() => 'new-text');
const mockSetActiveProperty = jest.fn();
const mockDeleteProperty = jest.fn();
const mockCreateVerification = jest.fn();
const mockReleaseRecords = jest.fn();
const mockSwitchType = jest.fn();
const mockToastError = jest.fn();
const mockField = new Map<string, unknown>();
let mockVerification: Record<string, unknown>;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key }),
}));
jest.mock('@/application/database-yjs', () => ({
  FieldType: jest.requireActual('@/application/database-yjs/database.type').FieldType,
  isAIFieldType: () => false,
  useFieldSelector: () => ({ field: mockField }),
}));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useNewPropertyDispatch: () => mockNewProperty,
  useDeletePropertyDispatch: () => mockDeleteProperty,
  useSwitchPropertyType: () => mockSwitchType,
}));
jest.mock('@/application/page-verification/database', () => ({
  useDatabaseVerification: () => mockVerification,
}));
jest.mock('@/components/database/grid/useGridContext', () => ({
  useGridContext: () => ({ setActivePropertyId: mockSetActiveProperty }),
}));
jest.mock('@/components/app/app.hooks', () => ({ useAIEnabled: () => true }));
jest.mock('sonner', () => ({ toast: { error: (message: string) => mockToastError(message) } }));
jest.mock('@/components/database/components/field', () => ({ FieldTypeIcon: () => null }));
jest.mock('@/components/database/components/field/FieldLabel', () => ({
  __esModule: true,
  default: ({ type }: { type: number }) => <span>Type {type}</span>,
}));
jest.mock('@/components/database/components/property/PropertyMenu', () => ({ __esModule: true, default: () => null }));
jest.mock('../VerificationUpgrade', () => ({ VerificationUpgrade: () => <div>Upgrade checkout</div> }));
jest.mock('@/components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: () => null,
}));
jest.mock('@/components/ui/dropdown-menu', () => {
  const Wrapper = ({ children }: { children: ReactNode }) => <div>{children}</div>;

  return {
    DropdownMenuGroup: Wrapper,
    DropdownMenuPortal: Wrapper,
    DropdownMenuSub: Wrapper,
    DropdownMenuSubContent: Wrapper,
    DropdownMenuSubTrigger: Wrapper,
    DropdownMenuItem: ({
      children,
      onSelect,
      disabled,
      ...props
    }: HTMLAttributes<HTMLButtonElement> & {
      disabled?: boolean;
      onSelect?: (event: Event) => void;
    }) => (
      <button {...props} disabled={disabled} onClick={(event) => onSelect?.(event.nativeEvent)}>
        {children}
      </button>
    ),
  };
});

function hostServer(self_hosted: boolean) {
  updateServerInfo(getCloudBaseURL(), {
    status: 'available',
    info: { enable_page_history: true, enable_page_verification: true, self_hosted },
  });
}

function Conversion({ onClose, target = FieldType.Verification }: { onClose: () => void; target?: FieldType }) {
  const { convert, feedback } = useVerificationPropertyConversion('new-text', onClose);

  return (
    <>
      <button onClick={() => void convert(target)}>Switch</button>
      {feedback}
    </>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCreateVerification.mockReset().mockResolvedValue({ id: 'generation-A' });
  mockReleaseRecords.mockReset().mockResolvedValue(undefined);
  mockSwitchType.mockReset().mockResolvedValue(undefined);
  mockField.clear();
  mockField.set(YjsDatabaseKey.id, 'new-text');
  mockField.set(YjsDatabaseKey.type, FieldType.RichText);
  mockField.set(YjsDatabaseKey.name, 'Text');
  mockField.set(YjsDatabaseKey.is_primary, false);
  mockVerification = {
    state: { can_edit: true, eligible: true },
    property: null,
    readOnly: false,
    assertEditable: jest.fn(),
    store: { create: mockCreateVerification },
    readColumn: () => undefined,
    releaseRecords: mockReleaseRecords,
  };
});

it('opens the ordinary Text property editor directly from + New property', () => {
  render(<GridNewProperty rowKey='header' />);
  fireEvent.click(screen.getByTestId('grid-new-property-button'));
  expect(mockNewProperty).toHaveBeenCalledWith(FieldType.RichText);
  expect(mockSetActiveProperty).toHaveBeenCalledWith('new-text', 'header');
  expect(screen.queryByText('New property · Verification')).toBeNull();
  expect(mockCreateVerification).not.toHaveBeenCalled();
});

it('offers Verification alongside the ordinary field types', () => {
  const request = jest.fn();

  render(<PropertySelectTrigger fieldId='new-text' onRequestVerification={request} />);
  expect(screen.getByTestId(`property-type-option-${FieldType.RichText}`)).toBeTruthy();
  fireEvent.click(screen.getByTestId(`property-type-option-${FieldType.Verification}`));
  expect(request).toHaveBeenCalledTimes(1);
  expect(mockSwitchType).not.toHaveBeenCalled();
});

it('does not offer a second Verification property', () => {
  mockVerification.nativeField = new Map([[YjsDatabaseKey.id, 'existing']]);
  const request = jest.fn();

  render(<PropertySelectTrigger fieldId='new-text' onRequestVerification={request} />);
  fireEvent.click(screen.getByTestId(`property-type-option-${FieldType.Verification}`));
  expect(request).not.toHaveBeenCalled();
});

it('preserves the original property until creation succeeds', async () => {
  let finish!: (property: { id: string }) => void;

  mockCreateVerification.mockReturnValue(
    new Promise<{ id: string }>((resolve) => {
      finish = resolve;
    })
  );
  const close = jest.fn();

  render(<Conversion onClose={close} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mockCreateVerification).toHaveBeenCalledTimes(1);
  expect(mockDeleteProperty).not.toHaveBeenCalled();
  expect(mockSwitchType).not.toHaveBeenCalled();
  finish({ id: 'generation-A' });
  await waitFor(() =>
    expect(mockSwitchType).toHaveBeenCalledWith('new-text', FieldType.Verification, {
      expectedFieldType: FieldType.RichText,
      assertEditable: mockVerification.assertEditable,
      expectedVerificationPropertyId: undefined,
      verificationPropertyId: 'generation-A',
    })
  );
  expect(mockDeleteProperty).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledTimes(1);
});

it('keeps the original property when the server rejects creation', async () => {
  mockCreateVerification.mockRejectedValue(new Error('Connection lost'));
  render(<Conversion onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Connection lost'));
  expect(mockDeleteProperty).not.toHaveBeenCalled();
});

afterEach(() => updateServerInfo(getCloudBaseURL(), SERVER_INFO_LOADING));

it('keeps the property when an upgrade is needed', () => {
  hostServer(false);
  mockVerification.state = { can_edit: true, eligible: false };
  const close = jest.fn();

  render(<Conversion onClose={close} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  expect(screen.getByText('Upgrade checkout')).toBeTruthy();
  expect(close).not.toHaveBeenCalled();
  expect(mockCreateVerification).not.toHaveBeenCalled();
  expect(mockDeleteProperty).not.toHaveBeenCalled();
});

it('changes the type on a self-hosted server without any plan', async () => {
  hostServer(true);
  mockVerification.state = { can_edit: true, eligible: false };
  render(<Conversion onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  await waitFor(() => expect(mockSwitchType).toHaveBeenCalledTimes(1));
  expect(screen.queryByText('Upgrade checkout')).toBeNull();
});

it.each([
  ['asks for Pro on the official Cloud', false, 'Upgrade to Pro'],
  ['adds the property on a self-hosted server', true, 'Add Verification'],
])('%s when the workspace has no plan', (_, selfHosted, action) => {
  mockVerification.state = { can_edit: true, eligible: false };
  render(<VerificationPropertyControl />);
  fireEvent.click(screen.getByRole('button', { name: 'Verification' }));
  // The answer about the hosting may arrive while the menu is open.
  act(() => hostServer(selfHosted));
  expect(screen.getByRole('button', { name: action })).toBeTruthy();
  expect(screen.queryAllByText(/\bPro\b/).length === 0).toBe(selfHosted);
});

function bindVerification(propertyId = 'generation-A', keepsRecords = false) {
  mockField.set(YjsDatabaseKey.type, FieldType.Verification);
  mockField.set(
    YjsDatabaseKey.type_option,
    new Map([[String(FieldType.Verification), new Map([[YjsDatabaseKey.property_id, propertyId]])]])
  );
  mockVerification.nativeField = mockField;
  mockVerification.readColumn = (fieldId: string) => ({ fieldId, propertyId, keepsRecords });
}

it('routes leaving Verification through the guarded conversion flow', () => {
  bindVerification();
  const request = jest.fn();

  render(<PropertySelectTrigger fieldId='new-text' onRequestVerification={request} />);
  fireEvent.click(screen.getByTestId(`property-type-option-${FieldType.Number}`));
  expect(request).toHaveBeenCalledWith(FieldType.Number);
  expect(mockSwitchType).not.toHaveBeenCalled();
});

it('asks before leaving Verification and keeps the field on cancel', async () => {
  bindVerification();
  render(<Conversion target={FieldType.Number} onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  await screen.findByText('grid.verification.conversionTitle');
  expect(screen.getByRole('dialog').textContent).toContain('grid.verification.conversionDescription');
  fireEvent.click(screen.getByRole('button', { name: 'button.cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(mockSwitchType).not.toHaveBeenCalled();
});

it('preserves the native field ID when converting Verification to Number', async () => {
  bindVerification();
  render(<Conversion target={FieldType.Number} onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  fireEvent.click(await screen.findByRole('button', { name: 'grid.verification.conversionConfirm' }));
  await waitFor(() =>
    expect(mockSwitchType).toHaveBeenCalledWith('new-text', FieldType.Number, {
      expectedFieldType: FieldType.Verification,
      assertEditable: expect.any(Function),
      expectedVerificationPropertyId: 'generation-A',
      beforeChange: expect.any(Function),
      undoable: false,
    })
  );
  expect(mockDeleteProperty).not.toHaveBeenCalled();
});

it('goes on after the question when the menu is gone, and still tells about a failure', async () => {
  let fail!: (error: Error) => void;

  mockSwitchType.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
  bindVerification();
  const view = render(<Conversion target={FieldType.Number} onClose={jest.fn()} />);

  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  fireEvent.click(await screen.findByRole('button', { name: 'grid.verification.conversionConfirm' }));
  await waitFor(() => expect(mockSwitchType).toHaveBeenCalled());
  view.unmount();
  mockSwitchType.mock.calls[0][2].assertEditable();
  expect(mockVerification.assertEditable).toHaveBeenLastCalledWith(true);
  fail(new Error('Connection lost'));
  await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Connection lost'));
});

it('leaves it to the change when the records are deleted, for the column the user was asked about', async () => {
  bindVerification();
  render(<Conversion target={FieldType.RichText} onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  await screen.findByText('grid.verification.conversionTitle');
  bindVerification('generation-B');
  fireEvent.click(screen.getByRole('button', { name: 'grid.verification.conversionConfirm' }));
  await waitFor(() => expect(mockSwitchType).toHaveBeenCalledTimes(1));
  expect(mockReleaseRecords).not.toHaveBeenCalled();
  const guard = mockSwitchType.mock.calls[0][2];

  expect(guard.expectedVerificationPropertyId).toBe('generation-A');
  await guard.beforeChange();
  expect(mockReleaseRecords).toHaveBeenCalledWith({ fieldId: 'new-text', propertyId: 'generation-A', keepsRecords: false });
});

it('keeps the records and shows the reason when the change cannot be made', async () => {
  bindVerification();
  mockSwitchType.mockRejectedValue(new Error('Database row 7 could not be opened for the field-type switch'));
  const close = jest.fn();

  render(<Conversion target={FieldType.SingleSelect} onClose={close} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  fireEvent.click(await screen.findByRole('button', { name: 'grid.verification.conversionConfirm' }));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('could not be opened'));
  expect(mockReleaseRecords).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it('says that pages keep their verification when there are two columns, and lets undo bring it back', async () => {
  bindVerification('generation-A', true);
  render(<Conversion target={FieldType.Number} onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  expect((await screen.findByRole('dialog')).textContent).toContain('grid.verification.conversionPropertyOnlyDescription');
  fireEvent.click(screen.getByRole('button', { name: 'grid.verification.conversionConfirm' }));
  await waitFor(() => expect(mockSwitchType).toHaveBeenCalledTimes(1));
  expect(mockSwitchType.mock.calls[0][2].undoable).toBe(true);
});

it('offers no Verification where the columns are only a copy', () => {
  mockVerification = { ...mockVerification, isColumnCopy: true };
  render(
    <>
      <PropertySelectTrigger fieldId='new-text' onSelectProperty={jest.fn()} />
      <VerificationPropertyControl />
    </>
  );
  expect(screen.getByTestId(`property-type-option-${FieldType.Number}`)).toBeTruthy();
  expect(screen.queryByTestId(`property-type-option-${FieldType.Verification}`)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Verification' })).toBeNull();
});

it.each([
  ['pages start Unverified', null, /^Add one Verification property .* Rows start Unverified\.$/],
  ['pages keep their verification', { id: 'generation-A' }, /^Show the Verification property again .* keep their verification\.$/],
])('says in the settings that %s, as Cloud has it', (_, property, description) => {
  mockVerification = { ...mockVerification, state: { can_edit: true, eligible: true, property } };
  render(<VerificationPropertyControl />);
  fireEvent.click(screen.getByRole('button', { name: 'Verification' }));
  expect(screen.getByText(description)).toBeTruthy();
});
