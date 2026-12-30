import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { MeetingDatabaseDialog } from '../MeetingDatabaseDialog';

const mockCreate = jest.fn();
const mockParent = { name: 'Team', view_id: 'space', children: [{ name: 'Locked', view_id: 'locked' }] };
const source = { kind: 'database', name: 'Notes', id: 'tab', databaseId: 'database' };

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/components/app/app.hooks', () => ({ useAppOutline: () => [mockParent] }));
jest.mock('@/application/view-utils', () => ({ isDatabaseContainer: () => false }));
jest.mock('@/utils/errors', () => ({ getErrorMessage: (_: unknown, fallback: string) => fallback }));
jest.mock('@/components/app/hooks/useMeetingDatabaseCreation', () => ({
  useMeetingDatabaseCreation: () => ({
    enabled: true,
    workspaceId: 'workspace',
    create: mockCreate,
    canCreateIn: (view: typeof mockParent) => view === mockParent,
  }),
}));

function setup() {
  const onCreated = jest.fn();
  const onClose = jest.fn();
  const { unmount } = render(<MeetingDatabaseDialog onCreated={onCreated} onClose={onClose} />);
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'button.create' });
  const name = screen.getByRole('textbox', { name: 'settings.meetingNotes.databaseName' });

  expect(submit.disabled).toBe(true);
  expect(screen.queryByRole('option', { name: /Locked/ })).toBeNull();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'space' } });
  fireEvent.change(name, { target: { value: ' ' } });
  expect(submit.disabled).toBe(true);
  fireEvent.change(name, { target: { value: 'Notes' } });
  expect(submit.disabled).toBe(false);
  return { submit, onCreated, onClose, unmount };
}

beforeEach(() => mockCreate.mockReset());

it('requires a writable location and disables duplicate submissions until the tab is linked', async () => {
  let finish!: (value: typeof source) => void;

  mockCreate.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const { submit, onCreated, onClose } = setup();

  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(mockCreate).toHaveBeenCalledWith(mockParent, 'Notes');
  expect(onCreated).not.toHaveBeenCalled();
  expect(submit.disabled).toBe(true);
  await act(async () => finish(source));
  expect(onCreated).toHaveBeenCalledWith(source);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('shows an error and allows retry with the same name and parent', async () => {
  mockCreate.mockRejectedValueOnce(new Error()).mockResolvedValueOnce(source);
  const { submit, onCreated, onClose } = setup();

  fireEvent.click(submit);
  expect((await screen.findByRole('alert')).textContent).toBe('settings.meetingNotes.creationFailed');
  expect(onClose).not.toHaveBeenCalled();
  fireEvent.click(submit);
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith(source));
  expect(mockCreate).toHaveBeenNthCalledWith(2, mockParent, 'Notes');
});

it('drops late callbacks when the workspace dialog unmounts', async () => {
  mockCreate.mockResolvedValueOnce(source);
  const { submit, onCreated, onClose, unmount } = setup();

  fireEvent.click(submit);
  unmount();
  await act(() => Promise.resolve());
  expect(onCreated).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});
