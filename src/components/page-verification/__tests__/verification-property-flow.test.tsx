import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { FieldType } from '@/application/database-yjs';
import { YjsDatabaseKey } from '@/application/types';
import { notify } from '@/components/_shared/notify';
import GridNewProperty from '@/components/database/components/grid/grid-column/GridNewProperty';
import PropertySelectTrigger from '@/components/database/components/property/PropertySelectTrigger';
import { useVerificationPropertyConversion } from '@/components/page-verification/useVerificationPropertyConversion';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { SERVER_INFO_LOADING, updateServerInfo } from '@/utils/server-info';

import type { HTMLAttributes, ReactNode } from 'react';

const mockNewProperty = jest.fn(() => 'new-text');
const mockSetActiveProperty = jest.fn();
const mockDeleteProperty = jest.fn();
const mockCreateVerification = jest.fn();
const mockReleaseRecords = jest.fn();
const mockSwitchType = jest.fn();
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
jest.mock('@/components/_shared/notify', () => ({ notify: { error: jest.fn() } }));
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
  TooltipContent: ({ children }: { children: ReactNode }) => <div role='tooltip'>{children}</div>,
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

function Conversion({
  onClose,
  onResult,
  target = FieldType.Verification,
}: {
  onClose: () => void;
  onResult?: (converted: boolean) => void;
  target?: FieldType;
}) {
  const { convert, feedback } = useVerificationPropertyConversion('new-text', onClose);

  return (
    <>
      <button onClick={() => void convert(target).then(onResult)}>Switch</button>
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

it('says that the database already has a Verification property instead of offering a second one', () => {
  mockVerification.nativeField = new Map([[YjsDatabaseKey.id, 'existing']]);
  const request = jest.fn();

  render(<PropertySelectTrigger fieldId='new-text' onRequestVerification={request} />);
  const option = screen.getByTestId(`property-type-option-${FieldType.Verification}`);

  expect(option.textContent).toContain('grid.verification.alreadyAdded');
  fireEvent.click(option);
  expect(request).not.toHaveBeenCalled();
});

it('tells the person when the type could not be changed', async () => {
  mockSwitchType.mockRejectedValue(new Error('Field not found'));
  render(<PropertySelectTrigger fieldId='new-text' />);
  fireEvent.click(screen.getByTestId(`property-type-option-${FieldType.Number}`));
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('grid.verification.conversionError'));
});

it('explains the fixed type of the primary property with the translated sentence', () => {
  render(<PropertySelectTrigger fieldId='new-text' disabled />);
  expect(screen.getByText('grid.field.switchPrimaryFieldTooltip')).toBeTruthy();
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
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('grid.verification.conversionError'));
  expect(mockSwitchType).not.toHaveBeenCalled();
  expect(mockDeleteProperty).not.toHaveBeenCalled();
});

it.each([
  ['the status cannot be read', undefined, 'grid.verification.conversionError'],
  ['the person may not edit', { can_edit: false, eligible: true }, 'grid.verification.editPermissionRequired'],
])('says why the type stays when %s', async (_case, state, message) => {
  bindVerification();
  mockVerification.state = state;
  render(<Conversion target={FieldType.Number} onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith(message));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(mockSwitchType).not.toHaveBeenCalled();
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
  const converted = jest.fn();

  render(<Conversion target={FieldType.Number} onClose={jest.fn()} onResult={converted} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  await screen.findByText('grid.verification.conversionTitle');
  expect(screen.getByRole('dialog').textContent).toContain('grid.verification.conversionDescription');
  fireEvent.click(screen.getByRole('button', { name: 'button.cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(converted).toHaveBeenCalledWith(false);
  expect(mockSwitchType).not.toHaveBeenCalled();
});

it('keeps the question open until the property has changed', async () => {
  bindVerification();
  let finish!: () => void;
  const close = jest.fn();

  mockSwitchType.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  render(<Conversion target={FieldType.Number} onClose={close} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  fireEvent.click(await screen.findByRole('button', { name: 'grid.verification.conversionConfirm' }));
  await waitFor(() => expect(mockSwitchType).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBe('true');
  expect(close).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(close).toHaveBeenCalledTimes(1);
});

it('keeps the records and shows a failure in the question itself, which can be tried again from there', async () => {
  bindVerification();
  mockSwitchType.mockRejectedValueOnce(new Error('Connection lost'));
  const converted = jest.fn();

  render(<Conversion target={FieldType.Number} onClose={jest.fn()} onResult={converted} />);
  fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
  const confirm = await screen.findByRole('button', { name: 'grid.verification.conversionConfirm' });

  fireEvent.click(confirm);
  expect((await screen.findByRole('alert')).textContent).toBe('grid.verification.conversionError');
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(mockReleaseRecords).not.toHaveBeenCalled();
  expect(converted).not.toHaveBeenCalled();

  fireEvent.click(confirm);
  await waitFor(() => expect(converted).toHaveBeenCalledWith(true));
  expect(screen.queryByRole('dialog')).toBeNull();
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
  await waitFor(() => expect(notify.error).toHaveBeenCalledWith('grid.verification.conversionError'));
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
  render(<PropertySelectTrigger fieldId='new-text' onSelectProperty={jest.fn()} />);
  expect(screen.getByTestId(`property-type-option-${FieldType.Number}`)).toBeTruthy();
  expect(screen.queryByTestId(`property-type-option-${FieldType.Verification}`)).toBeNull();
});
