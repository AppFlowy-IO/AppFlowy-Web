import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

import type { VerificationColumn } from '@/application/page-verification/native';
import { PropertyMutationConfirm } from '@/components/database/components/property/PropertyMutationConfirm';

let mockVerification: { readColumn: jest.Mock; remove: jest.Mock; clear: jest.Mock };
const mockDelete = jest.fn();
const mockClear = jest.fn();

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/application/database-yjs/dispatch', () => ({
  useDeletePropertyDispatch: () => mockDelete,
  useClearCellsWithFieldDispatch: () => mockClear,
}));
jest.mock('@/application/page-verification/database', () => ({
  useDatabaseVerification: () => mockVerification,
}));

const column: VerificationColumn = { fieldId: 'field', propertyId: 'generation-a', keepsRecords: false };

beforeAll(() => {
  window.PointerEvent = MouseEvent as typeof PointerEvent;
});

beforeEach(() => {
  jest.clearAllMocks();
  mockVerification = {
    readColumn: jest.fn().mockReturnValue(column),
    remove: jest.fn().mockResolvedValue(undefined),
    clear: jest.fn().mockResolvedValue(undefined),
  };
});

it.each(['delete', 'clear'] as const)(
  'keeps the captured lifecycle action when a %s confirmation sees a replacement property',
  async (kind) => {
    const captured = kind === 'delete' ? mockVerification.remove : mockVerification.clear;
    const close = jest.fn();
    const { rerender } = render(<PropertyMutationConfirm fieldId='field' kind={kind} onClose={close} />);

    mockVerification = {
      readColumn: jest.fn().mockReturnValue({ ...column, propertyId: 'generation-b' }),
      remove: jest.fn(),
      clear: jest.fn(),
    };
    rerender(<PropertyMutationConfirm fieldId='field' kind={kind} onClose={close} />);
    fireEvent.click(screen.getByRole('button', { name: `button.${kind}` }));
    await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
    expect(captured).toHaveBeenCalledTimes(1);
    expect(captured).toHaveBeenCalledWith(column);
    expect(mockVerification.remove).not.toHaveBeenCalled();
    expect(mockVerification.clear).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    expect(mockClear).not.toHaveBeenCalled();
  }
);

it('keeps a rejected native mutation open with a translated error and lets the person try again', async () => {
  mockVerification.remove.mockRejectedValueOnce(new Error('Property generation changed'));
  const close = jest.fn();

  render(<PropertyMutationConfirm fieldId='field' kind='delete' onClose={close} />);
  fireEvent.click(screen.getByRole('button', { name: 'button.delete' }));
  expect((await screen.findByRole('alert')).textContent).toBe('grid.verification.updateFailed');
  expect(close).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'button.delete' }));
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(mockVerification.remove).toHaveBeenCalledTimes(2);
});

it('waits for the answer of the server before it can be closed', async () => {
  let finish!: () => void;

  mockVerification.remove.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
  const close = jest.fn();

  render(<PropertyMutationConfirm fieldId='field' kind='delete' onClose={close} />);
  const dialog = screen.getByRole('dialog');

  expect(screen.getByRole('button', { name: 'button.close' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'button.delete' }));
  expect(dialog.getAttribute('aria-busy')).toBe('true');
  fireEvent.keyDown(dialog, { key: 'Escape' });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'button.cancel' }).disabled).toBe(true);
  expect(close).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(close).toHaveBeenCalledTimes(1));
});

it('does not speak of Verification when another property could not be deleted', async () => {
  mockVerification.readColumn.mockReturnValue(undefined);
  mockDelete.mockImplementationOnce(() => {
    throw new Error('Field not found');
  });
  render(<PropertyMutationConfirm fieldId='field' kind='delete' onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'button.delete' }));
  expect((await screen.findByRole('alert')).textContent).toBe('grid.verification.conversionError');
});

it('retains ordinary property deletion behavior', async () => {
  mockVerification.readColumn.mockReturnValue(undefined);
  render(<PropertyMutationConfirm fieldId='field' kind='delete' onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'button.delete' }));
  await waitFor(() => expect(mockDelete).toHaveBeenCalledWith('field'));
  expect(mockVerification.remove).not.toHaveBeenCalled();
});

it.each([
  { keepsRecords: false, text: 'grid.verification.deletePropertyDescription' },
  { keepsRecords: true, text: 'grid.verification.deletePropertyOnlyDescription' },
])('says whether the verifications go with the column (they stay: $keepsRecords)', ({ keepsRecords, text }) => {
  mockVerification.readColumn.mockReturnValue({ ...column, keepsRecords });
  render(<PropertyMutationConfirm fieldId='field' kind='delete' onClose={jest.fn()} />);
  expect(screen.getByRole('dialog').textContent).toContain(text);
});

describe.each(['delete', 'clear'] as const)('a double click on "%s" in the menu', (kind) => {
  const place = { clientX: 700, clientY: 450 };
  let time: jest.SpyInstance;

  function Menu() {
    const [open, setOpen] = useState(false);

    return open ? (
      <PropertyMutationConfirm fieldId='field' kind={kind} onClose={() => setOpen(false)} />
    ) : (
      <button onClick={() => setOpen(true)}>Menu item</button>
    );
  }

  beforeEach(() => {
    time = jest.spyOn(Event.prototype, 'timeStamp', 'get').mockReturnValue(1000);
    render(<Menu />);
    fireEvent.click(screen.getByText('Menu item'), { ...place, detail: 1 });
    time.mockReturnValue(1150);
  });
  afterEach(() => time.mockRestore());

  it('does not answer the question that has come there', async () => {
    const action = kind === 'delete' ? mockVerification.remove : mockVerification.clear;
    const answer = screen.getByRole('button', { name: `button.${kind}` });

    fireEvent.click(answer, { ...place, detail: 2 });
    expect(action).not.toHaveBeenCalled();
    time.mockReturnValue(1600);
    fireEvent.click(answer, { ...place, detail: 1 });
    expect(action).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('does not close the question either', async () => {
    const outside = document.querySelector('[data-slot="dialog-overlay"]') as Element;

    // The dialog listens for presses outside of it a moment after it has opened.
    await act(() => new Promise((resolve) => setTimeout(resolve)));
    fireEvent.pointerDown(outside, { ...place, button: 0 });
    expect(screen.queryByRole('dialog')).not.toBeNull();
    time.mockReturnValue(1600);
    fireEvent.pointerDown(outside, { ...place, button: 0 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is not what a quick answer at another place is', () => {
    const action = kind === 'delete' ? mockVerification.remove : mockVerification.clear;

    fireEvent.click(screen.getByRole('button', { name: `button.${kind}` }), { ...place, clientX: 800, detail: 1 });
    expect(action).toHaveBeenCalledTimes(1);
  });
});

it('says that clearing a column is final', () => {
  render(<PropertyMutationConfirm fieldId='field' kind='clear' onClose={jest.fn()} />);
  expect(screen.getByRole('dialog').textContent).toContain('grid.verification.clearPropertyDescription');
});
