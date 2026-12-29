import { act, fireEvent, render, screen } from '@testing-library/react';

import { listMeetingNotes } from '@/application/integrations/meeting-history';

import { MeetingNotes } from '../MeetingNotes';

jest.mock('react-i18next', () => {
  const t = (key: string) => key;

  return { useTranslation: () => ({ t }) };
});
jest.mock('@/i18n/useAppLocale', () => ({ useAppLocale: () => 'en-US' }));
jest.mock('@/application/integrations/meeting-history', () => ({ listMeetingNotes: jest.fn() }));
jest.mock('@/components/database/components/cell/person/useMentionableUsers', () => {
  const users: never[] = [];

  return { useMentionableUsersWithAutoFetch: () => ({ users }) };
});
jest.mock('../MeetingGrid', () => ({ MeetingGrid: () => null }));

const list = jest.mocked(listMeetingNotes);
const note = {
  meeting_id: 'one',
  title: 'Planning',
  filing_label: 'Team',
  started_at_ms: 100,
  target: { document_id: 'doc', view_id: 'view', block_id: 'block' },
};

async function advance(ms = 0) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

beforeEach(async () => {
  jest.useFakeTimers();
  list.mockReset().mockResolvedValue({
    items: [note, { ...note, meeting_id: 'two', filing_label: '' }],
  });
  render(
    <MeetingNotes
      workspaceId='work'
      supported
      refresh={0}
      revalidate={0}
      busy={false}
      onOpen={jest.fn()}
      onCreate={jest.fn()}
    />
  );
  await advance();
  expect(list).toHaveBeenCalledTimes(1);
});

afterEach(() => {
  jest.useRealTimers();
});

it('keeps IME drafts out of the server query and debounces once', async () => {
  fireEvent.click(screen.getByRole('button', { name: 'meetings.search' }));
  const input = screen.getByRole('textbox', { name: 'meetings.search' });

  expect(document.activeElement).toBe(input);
  fireEvent.compositionStart(input);
  fireEvent.change(input, { target: { value: 'mei' } });
  fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
  await advance(500);
  expect(list).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: ' 每 ' } });
  fireEvent.compositionEnd(input);
  await advance(200);
  fireEvent.change(input, { target: { value: ' 每周 ' } });
  await advance(249);
  expect(list).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(list).toHaveBeenCalledTimes(2);
  expect(list.mock.calls.at(-1)?.[2]).toBe('每周');
});

it('keeps search inline while clearing, collapses on empty blur, and cancels pending text on Escape', async () => {
  const expand = () => {
    fireEvent.click(screen.getByRole('button', { name: 'meetings.search' }));
    return screen.getByRole('textbox', { name: 'meetings.search' });
  };

  const input = expand();

  expect(input.closest('[role="search"]')?.parentElement).toBe(
    screen.getByRole('button', { name: 'meetings.newMeeting' }).parentElement
  );
  fireEvent.change(input, { target: { value: 'team' } });
  await advance(250);
  fireEvent.blur(input);
  expect(screen.getByRole('textbox')).toBe(input);
  fireEvent.click(screen.getByRole('button', { name: 'button.clear' }));
  expect(document.activeElement).toBe(input);
  await advance();
  expect(list.mock.calls.at(-1)?.[2]).toBe('');
  fireEvent.blur(input);
  expect(screen.queryByRole('textbox')).toBeNull();
  const again = expand();

  fireEvent.change(again, { target: { value: 'discard' } });
  fireEvent.keyDown(again, { key: 'Escape' });
  await advance(300);
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(list.mock.calls.some((call) => call[2] === 'discard')).toBe(false);
});

it('keeps an empty filing label distinct from clearing the condition, including when hidden', async () => {
  const filter = screen.getByRole('button', { name: 'grid.settings.filter' });

  fireEvent.click(filter);
  fireEvent.click(screen.getByRole('button', { name: 'meetings.filedIn' }));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'grid.textFilter.isEmpty' }));
  await advance();
  expect(list.mock.calls.at(-1)?.[5]).toBe('');
  const chip = () => screen.queryByRole('button', { name: 'meetings.filedIn: grid.textFilter.isEmpty' });

  expect(chip()).toBeTruthy();
  fireEvent.click(filter);
  expect(chip()).toBeNull();
  fireEvent.click(filter);
  expect(list).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(chip()!, { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: 'grid.filter.clearSelection' }));
  await advance();
  expect(chip()).toBeNull();
  expect(list.mock.calls.at(-1)?.[5]).toBeUndefined();
});

it('removes a private filing label from the chip on access failure while keeping Clear accessible', async () => {
  fireEvent.click(screen.getByRole('button', { name: 'grid.settings.filter' }));
  fireEvent.click(screen.getByRole('button', { name: 'meetings.filedIn' }));
  list.mockRejectedValueOnce(new Error('Permission denied'));
  fireEvent.click(screen.getByRole('menuitemradio', { name: 'Team' }));
  await advance();
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByText(/Team/)).toBeNull();
  fireEvent.keyDown(screen.getByRole('button', { name: 'meetings.filedIn' }), { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: 'grid.filter.clearSelection' }));
  await advance();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(list.mock.calls.at(-1)?.[5]).toBeUndefined();
});
