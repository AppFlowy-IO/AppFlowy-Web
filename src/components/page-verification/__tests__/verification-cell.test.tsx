import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';

import { PageVerification } from '@/application/page-verification/types';
import { DateFormat } from '@/application/types';
import { MetadataKey } from '@/application/user-metadata';
import { PageVerificationControl } from '@/components/page-verification/PageVerificationControl';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { date?: string }) => (options?.date ? `${key} ${options.date}` : key),
    i18n: { language: 'fr' },
  }),
}));
let mockData: PageVerification;
let mockUser: { metadata: Record<string, unknown> } | undefined;
const mockStore = { snapshot: () => ({ data: mockData }), refresh: jest.fn().mockResolvedValue(undefined) };

jest.mock('@/application/page-verification/database', () => ({ useDatabaseVerification: () => ({}) }));
jest.mock('@/application/page-verification/store', () => ({
  verificationStore: () => mockStore,
  useVerification: () => ({ data: mockData }),
}));
jest.mock('@/application/publish', () => ({ usePublishContext: () => undefined }));
jest.mock('@/components/app/app.hooks', () => ({ useCurrentWorkspaceIdOptional: () => 'workspace' }));
jest.mock('@/components/main/app.hooks', () => ({
  useAuthenticatedUserIdOptional: () => 'user',
  useCurrentUserOptional: () => mockUser,
}));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => ({
  useMentionableUsersWithAutoFetch: () => ({ usersByUid: new Map() }),
}));
jest.mock('../VerificationUpgrade', () => ({ VerificationUpgrade: () => null }));
jest.mock('@/components/editor/components/leaf/mention/MentionDatePicker', () => ({
  __esModule: true,
  default: () => null,
}));

const cell = { targetId: 'row', expectedPropertyId: 'generation-a', displayMode: 'cell' } as const;

/** A grid cell: a click beside the value or Enter on the cell asks to edit it. */
function GridCell() {
  const [editing, setEditing] = useState(false);

  return (
    <div data-testid='cell' data-active={editing} onClick={() => setEditing(true)}>
      <PageVerificationControl {...cell} editing={editing} setEditing={setEditing} />
    </div>
  );
}

beforeAll(() => {
  window.PointerEvent = MouseEvent as typeof PointerEvent;
  global.ResizeObserver = class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  mockUser = undefined;
  mockData = {
    target_id: 'row',
    database_id: 'db',
    property: { id: 'generation-a', database_id: 'db' },
    verification: {
      id: 'record',
      verified_by: { uid: 42, name: 'Reviewer' },
      verified_at: '2026-10-15T12:00:00Z',
      expires_at: '2027-02-03T12:00:00Z',
    },
    status: 'verified',
    can_edit: true,
    eligible: true,
  };
});

it.each([
  [undefined, '02/03/2027'],
  [DateFormat.ISO, '2027-02-03'],
  // The month follows the language of the app.
  [DateFormat.Friendly, '3 févr. 2027'],
])('shows the expiry in the date format of the account (%s)', (dateFormat, date) => {
  mockUser = { metadata: { [MetadataKey.DateFormat]: dateFormat } };
  render(<PageVerificationControl {...cell} />);

  expect(screen.getByRole('button').textContent).toBe(`grid.field.verificationUntil ${date}`);
});

it('takes the text style of the other values on a card and a smaller icon', () => {
  render(<PageVerificationControl {...cell} readOnly style={{ fontSize: 12 }} />);
  const value = screen.getByRole('button');

  expect(value.style.fontSize).toBe('12px');
  expect(value.querySelector('svg')?.getAttribute('class')).toContain('h-3.5');
});

it('shows nothing on a card when the row is unverified', () => {
  mockData = { ...mockData, verification: null, status: 'unverified' };
  const { container } = render(<PageVerificationControl {...cell} readOnly style={{ fontSize: 12 }} />);

  expect(container.childElementCount).toBe(0);
});

it.each([
  ['details of a verified row', 'Reviewer'],
  ['periods of an unverified row', 'grid.verification.for90Days'],
])('opens the %s from anywhere in the cell and frees the cell again', async (_case, content) => {
  if (content !== 'Reviewer') mockData = { ...mockData, verification: null, status: 'unverified' };
  render(<GridCell />);
  const gridCell = screen.getByTestId('cell');

  fireEvent.click(gridCell);
  expect(await screen.findByText(content)).toBeTruthy();

  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(screen.queryByText(content)).toBeNull();
  expect(gridCell.dataset.active).toBe('false');

  // The value itself opens it as well, and marks the cell as active.
  fireEvent.click(screen.getByRole('button'));
  expect(await screen.findByText(content)).toBeTruthy();
  expect(gridCell.dataset.active).toBe('true');
});

it('opens once the value arrives when the cell was clicked before', async () => {
  const loaded = mockData;

  mockData = undefined as never;
  const { rerender } = render(<GridCell />);

  fireEvent.click(screen.getByTestId('cell'));
  mockData = loaded;
  rerender(<GridCell />);
  expect(await screen.findByText('Reviewer')).toBeTruthy();
});

it('opens at the edge of the cell and not at the value in it', async () => {
  const page = document.documentElement;

  Object.defineProperty(page, 'clientWidth', { configurable: true, value: 1200 });
  Object.defineProperty(page, 'clientHeight', { configurable: true, value: 800 });

  try {
    render(<GridCell />);
    const cell = screen.getByTestId('cell');

    // Only the element over the whole cell has a size here, so the popover can only stand there.
    cell.querySelector('.inset-0')!.getBoundingClientRect = () =>
      ({ x: 100, y: 40, left: 100, top: 40, width: 150, height: 36, right: 250, bottom: 76 }) as DOMRect;
    fireEvent.click(cell);
    const popover = (await screen.findByRole('dialog')).parentElement as HTMLElement;

    await waitFor(() => expect(popover.style.transform).toBe('translate(100px, 80px)'));
  } finally {
    Reflect.deleteProperty(page, 'clientWidth');
    Reflect.deleteProperty(page, 'clientHeight');
  }
});

it('closes in the cell when the row belongs to another property', async () => {
  const { rerender } = render(<GridCell />);

  fireEvent.click(screen.getByTestId('cell'));
  expect(await screen.findByText('Reviewer')).toBeTruthy();
  mockData = { ...mockData, can_edit: false };
  rerender(<GridCell />);
  expect(screen.queryByText('Reviewer')).toBeNull();
  expect(screen.getByTestId('cell').dataset.active).toBe('false');
});
