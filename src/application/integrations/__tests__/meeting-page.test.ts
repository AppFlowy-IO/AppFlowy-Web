import { AccessLevel, BlockType, SpacePermission, ViewLayout } from '@/application/types';
import type { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';

import { calendarMeetingPage, createCalendarMeetingPage, fileCalendarMeeting } from '../meeting-page';
import { getMeetingPolicy, getMeetingSettings } from '../meeting-settings';

jest.mock('../meeting-settings', () => ({ getMeetingPolicy: jest.fn(), getMeetingSettings: jest.fn() }));

const event = {
  id: 'event',
  workspaceId: 'workspace',
  connectionId: 'account',
  summary: 'Planning',
  start: Date.parse('2026-09-21T08:00:00Z'),
  end: Date.parse('2026-09-21T09:00:00Z'),
  meetUrl: 'https://meet.google.com/abc-defg-hij',
  attendees: [{ email: 'a@example.com', displayName: 'Alice' }],
};

it('creates the same native meeting sections, scheduling metadata and attendee notes', () => {
  const payload = calendarMeetingPage(event, 'Planning - 08:00', 'Attendees:');

  expect(payload).toMatchObject({
    layout: ViewLayout.Document,
    name: 'Planning - 08:00',
    page_data: {
      children: [
        {
          type: BlockType.AIMeetingBlock,
          data: {
            show_notes_directly: true,
            meeting_source: 'google_calendar',
            scheduled_start_time: '2026-09-21T08:00:00.000Z',
            scheduled_end_time: '2026-09-21T09:00:00.000Z',
          },
          children: [
            { type: BlockType.AIMeetingSummaryBlock, children: [] },
            {
              type: BlockType.AIMeetingNotesBlock,
              children: [
                expect.anything(),
                { data: { delta: [{ insert: 'Alice (a@example.com)' }] } },
                expect.anything(),
              ],
            },
            { type: BlockType.AIMeetingTranscriptionBlock, children: [] },
          ],
        },
      ],
    },
  });
  expect(JSON.stringify(payload)).not.toContain('auto_start_recording');
});

it('creates a private space when no private parent exists', async () => {
  const addPage = jest.fn();
  const createSpaceWithInitialPage = jest.fn().mockResolvedValue({ page: { view_id: 'new-page' } });
  const page = calendarMeetingPage(event, 'Planning', 'Attendees:');

  await expect(
    createCalendarMeetingPage({ addPage, createSpaceWithInitialPage }, undefined, page, 'Meeting')
  ).resolves.toEqual({ view_id: 'new-page' });
  expect(addPage).not.toHaveBeenCalled();
  expect(createSpaceWithInitialPage).toHaveBeenCalledWith({
    name: 'Meeting',
    space_icon: '',
    space_icon_color: '',
    space_permission: SpacePermission.Private,
    initial_page: page,
  });
});

it('adds the notes to an existing private space without creating a second space', async () => {
  const addPage = jest.fn().mockResolvedValue({ view_id: 'notes' });
  const createSpaceWithInitialPage = jest.fn();
  const page = calendarMeetingPage(event, 'Planning', 'Attendees:');

  await expect(createCalendarMeetingPage({ addPage, createSpaceWithInitialPage }, 'private', page, 'Meeting'))
    .resolves.toEqual({ view_id: 'notes' });
  expect(addPage).toHaveBeenCalledWith('private', page);
  expect(createSpaceWithInitialPage).not.toHaveBeenCalled();
});

describe('private Calendar destinations', () => {
  const uid = '626259007224418304';
  const owned = { view_id: 'mine', is_private: true, is_space: true, created_by: uid };
  const page = calendarMeetingPage(event, 'Planning', 'Attendees');
  const addPage = jest.fn().mockResolvedValue({ view_id: 'notes' });
  const createSpaceWithInitialPage = jest.fn().mockResolvedValue({ page: { view_id: 'new-page' } });
  const loadViewMeta = jest.fn();
  const ops = { addPage, createSpaceWithInitialPage, loadViewMeta } as unknown as AppOperationsContextType;
  const file = (creator: string | null = uid) =>
    fileCalendarMeeting(ops, event, creator, page, 'Meetings', new AbortController().signal);

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getMeetingSettings).mockRejectedValue({ httpStatus: 404 });
    jest.mocked(getMeetingPolicy).mockResolvedValue(undefined);
    loadViewMeta.mockResolvedValue({ view_id: event.workspaceId, children: [owned] });
  });

  it('rechecks ownership and skips another user’s shared private space', async () => {
    loadViewMeta.mockResolvedValue({
      view_id: event.workspaceId,
      children: [{ ...owned, view_id: 'shared', created_by: '626259007224418305' }, owned],
    });
    await file();
    expect(loadViewMeta).toHaveBeenCalledWith(event.workspaceId, undefined, { authoritative: true });
    expect(addPage).toHaveBeenCalledWith('mine', page);
    expect(createSpaceWithInitialPage).not.toHaveBeenCalled();
  });

  it.each([
    { created_by: undefined },
    { created_by: Number(uid) },
    { is_private: false },
    { is_space: false, extra: { is_space: true } },
    { extra: { space_permission: SpacePermission.Public } },
    { is_published: true },
    { is_locked: true },
    { access_level: AccessLevel.ReadOnly },
    { workspace_id: 'other' },
  ])('creates a private space instead of writing to an ineligible parent %j', async (changes) => {
    loadViewMeta.mockResolvedValue({ view_id: event.workspaceId, children: [{ ...owned, ...changes }] });
    await file();
    expect(addPage).not.toHaveBeenCalled();
    expect(createSpaceWithInitialPage).toHaveBeenCalledWith(expect.objectContaining({ space_permission: SpacePermission.Private }));
  });

  it('requires an exact current profile UID to reuse a space', async () => {
    await file(null);
    expect(loadViewMeta).not.toHaveBeenCalled();
    expect(addPage).not.toHaveBeenCalled();
    expect(createSpaceWithInitialPage).toHaveBeenCalledTimes(1);
  });

  it('refreshes coordination after lookup and before the final destination check', async () => {
    const refresh = async () => {
      expect(loadViewMeta).toHaveBeenCalledTimes(1);
      expect(getMeetingPolicy).toHaveBeenCalledTimes(1);
      throw new Error('Meeting coordination changed');
    };

    await expect(fileCalendarMeeting(ops, event, uid, page, 'Meetings', new AbortController().signal, undefined, refresh))
      .rejects.toThrow('Meeting coordination changed');
    expect(addPage).not.toHaveBeenCalled();
    expect(createSpaceWithInitialPage).not.toHaveBeenCalled();
  });

  it.each(['creator', 'addPage'])('respects a new mandatory rule without %s', async (missing) => {
    const operations = missing === 'addPage' ? { ...ops, addPage: undefined } : ops;
    const refresh = async () => {
      jest.mocked(getMeetingPolicy).mockResolvedValue({
        mode: 'database', required_for_all: true, database_id: 'db', view_id: 'tab',
      });
    };

    await expect(fileCalendarMeeting(
      operations, event, missing === 'creator' ? null : uid, page, 'Meetings', new AbortController().signal,
      undefined, refresh
    )).rejects.toThrow('Meeting destination changed');
    expect(createSpaceWithInitialPage).not.toHaveBeenCalled();
    expect(addPage).not.toHaveBeenCalled();
  });

  it.each([true, false])('respects a newly mandatory database with an existing private space = %s', async (exists) => {
    loadViewMeta.mockResolvedValue({ view_id: event.workspaceId, children: exists ? [owned] : [] });
    jest.mocked(getMeetingPolicy).mockResolvedValueOnce(undefined).mockResolvedValueOnce({
      mode: 'database', required_for_all: true, database_id: 'db', view_id: 'tab',
    });
    await expect(file()).rejects.toThrow('Meeting destination changed');
    expect(addPage).not.toHaveBeenCalled();
    expect(createSpaceWithInitialPage).not.toHaveBeenCalled();
  });
});
