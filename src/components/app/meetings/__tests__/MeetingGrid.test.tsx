import { act, fireEvent, render, screen, within } from '@testing-library/react';

import { listMeetingNotes, type MeetingNote } from '@/application/integrations/meeting-history';
import { PersonCellLabel } from '@/components/database/components/cell/person/PersonCellLabel';
import type { ColumnResizeHandle } from '@/components/database/components/grid/ColumnResizeHandle';

import { MeetingGrid } from '../MeetingGrid';
import { MeetingNotes } from '../MeetingNotes';

import type { MeetingGridState } from '../useMeetingGrid';

type Resize = Parameters<typeof ColumnResizeHandle>[0];
const mockHandles: Record<string, Resize> = {};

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
jest.mock('@/components/database/chart/hooks/useElementSize', () => ({
  useElementSize: () => [() => undefined, { width: 800, height: 400 }],
}));
jest.mock('@/components/database/components/field/FieldTypeIcon', () => ({ FieldTypeIcon: () => null }));
jest.mock('@/components/database/components/cell/person/PersonCellLabel', () => ({
  PersonCellLabel: jest.fn(({ displayName }: { displayName: string }) => <>{displayName}</>),
}));
jest.mock('@/components/database/components/grid/ColumnResizeHandle', () => ({
  ColumnResizeHandle: (props: Resize) => {
    mockHandles[props.fieldId] = props;
    return null;
  },
}));

const label = jest.mocked(PersonCellLabel);
const people = ['Ada', 'Grace', 'Linus'].map((name) => ({ id: name, name }));
const rows = Array.from({ length: 20 }, (_, i) => ({
  note: {
    meeting_id: 'note-' + i,
    title: 'Note ' + i,
    started_at_ms: 1,
    created_at_ms: 1,
    filing_label: '',
    target: { view_id: 'view', document_id: 'doc', block_id: 'block' },
  } satisfies MeetingNote,
  title: 'Note ' + i,
  createdAt: 1,
  people,
}));
const grid = {
  view: { groupBy: 'none' },
  visibleGroups: [{ id: 'all', label: '', rows }],
  visibleColumns: ['title', 'attendees', 'createdTime'],
} as unknown as MeetingGridState;

const template = () =>
  screen.getByRole('table').parentElement!.parentElement!.style.getPropertyValue('--meeting-columns');

beforeEach(() => label.mockClear());

it('opens a note matched by its body even when the title does not contain the query', async () => {
  const open = jest.fn();
  const match = { ...rows[1].note, title: 'Planning' };
  const list = jest.mocked(listMeetingNotes);

  // Only Cloud sees the note body. The grid receives the usual summary for each hit.
  list.mockResolvedValueOnce({ items: [rows[0].note] }).mockResolvedValueOnce({ items: [match] });
  render(
    <MeetingNotes
      workspaceId='work'
      supported
      refresh={0}
      revalidate={0}
      busy={false}
      onOpen={open}
      onCreate={jest.fn()}
    />
  );
  await screen.findByRole('button', { name: 'Note 0' });
  fireEvent.click(screen.getByRole('button', { name: 'meetings.search' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'meetings.search' }), { target: { value: 'orchid' } });

  fireEvent.click(await screen.findByRole('button', { name: 'Planning' }));
  expect(list).toHaveBeenLastCalledWith('work', expect.any(AbortSignal), 'orchid', 'newest', undefined, undefined);
  expect(screen.queryByRole('button', { name: 'Note 0' })).toBeNull();
  expect(open).toHaveBeenCalledWith(match);
});

it('moves the columns during a drag without rendering the rows again', () => {
  render(<MeetingGrid grid={grid} busy={false} searching={false} onOpen={jest.fn()} />);
  const before = template();

  expect(label).toHaveBeenCalledTimes(rows.length * 2);
  label.mockClear();
  for (let width = 300; width < 330; width++) act(() => mockHandles.title.onResize('title', width));
  expect(template()).toMatch(/^329px /);
  expect(mockHandles.title.width).toBe(329);
  expect(label).not.toHaveBeenCalled();

  act(() => mockHandles.title.onResize('title', null));
  expect(template()).toBe(before);
});

it('shows more attendees as soon as their column has room', () => {
  render(<MeetingGrid grid={grid} busy={false} searching={false} onOpen={jest.fn()} />);
  const row = within(screen.getAllByRole('row')[1]);

  expect(row.getByText('+1')).toBeTruthy();
  act(() => mockHandles.attendees.onResize('attendees', 320));
  expect(row.queryByText('+1')).toBeNull();
});

it('opens notes with the latest handler without rendering the rows for it', () => {
  const [first, latest] = [jest.fn(), jest.fn()];
  const { rerender } = render(<MeetingGrid grid={grid} busy={false} searching={false} onOpen={first} />);

  label.mockClear();
  rerender(<MeetingGrid grid={grid} busy={false} searching={false} onOpen={latest} />);
  expect(label).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Note 3' }));
  expect(first).not.toHaveBeenCalled();
  expect(latest).toHaveBeenCalledWith(rows[3].note);
});
