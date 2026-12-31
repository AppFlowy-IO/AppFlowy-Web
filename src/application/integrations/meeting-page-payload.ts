import type { CalendarEvent } from '@/application/integrations/google-calendar';
import { meetingApp } from '@/application/integrations/meeting-link';
import { BlockType, type CreatePagePayload, SpacePermission, ViewLayout } from '@/application/types';
import type { AppOperationsContextType } from '@/components/app/contexts/AppOperationsContext';

import type { MeetingDestination } from './meeting-settings';

export type MeetingGridDestination = Extract<MeetingDestination, { kind: 'database' }> & {
  createFromTemplate?: (title: string) => Promise<string | null>;
};

export type MeetingSource =
  | CalendarEvent
  | {
      workspaceId: string;
      start: number;
      attendees: [];
      grid?: MeetingGridDestination;
      connectionId?: undefined;
      seriesId?: undefined;
      relatedSeries?: undefined;
      calendarReadIncomplete?: undefined;
    };

export function calendarAttendees(event: MeetingSource) {
  const seen = new Set<string>();

  return event.attendees.flatMap((person) => {
    const email = person.email.trim();
    const key = email.toLowerCase();

    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [{ email: key, label: person.displayName ? `${person.displayName} (${email})` : email }];
  });
}

export function calendarMeetingPage(event: MeetingSource, title: string, attendeesLabel: string) {
  const paragraph = (text = '') => ({
    type: BlockType.Paragraph as const,
    data: { delta: [{ insert: text }] },
    children: [],
  });
  const attendees = calendarAttendees(event).map(({ label }) => label);

  return {
    layout: ViewLayout.Document as const,
    name: title,
    page_data: {
      type: 'page',
      children: [
        {
          type: BlockType.AIMeetingBlock,
          data: {
            title,
            date: new Date(event.start).toISOString(),
            recording_state: 'idle',
            created_at: new Date().toISOString(),
            // Like Flutter's MeetingPageCreator: open on the attendee notes, not the welcome screen.
            show_notes_directly: true,
            ...('meetUrl' in event && {
              meeting_source: (event.provider ?? 'google-calendar').replace('-', '_'),
              meeting_app_name: meetingApp(event.meetUrl),
              scheduled_start_time: new Date(event.start).toISOString(),
              ...(event.end ? { scheduled_end_time: new Date(event.end).toISOString() } : {}),
            }),
          },
          children: [
            // Childless like Flutter's: its Summary tab appears once a summary is written.
            { type: BlockType.AIMeetingSummaryBlock, children: [] },
            {
              type: BlockType.AIMeetingNotesBlock,
              children: [
                ...(attendees.length ? [paragraph(attendeesLabel), ...attendees.map(paragraph)] : []),
                paragraph(),
              ],
            },
            { type: BlockType.AIMeetingTranscriptionBlock, children: [] },
          ],
        },
      ],
    },
  };
}

export async function createCalendarMeetingPage(
  operations: Pick<AppOperationsContextType, 'addPage' | 'createSpaceWithInitialPage'>,
  privateSpaceId: string | undefined,
  page: CreatePagePayload,
  spaceName: string,
  beforeCreate?: () => void
) {
  if (privateSpaceId && operations.addPage) {
    beforeCreate?.();
    return operations.addPage(privateSpaceId, page);
  }

  if (!operations.createSpaceWithInitialPage) throw new Error('Meeting page creation is unavailable');
  // Never place meeting attendees or transcripts in a shared space by default.
  beforeCreate?.();
  const result = await operations.createSpaceWithInitialPage({
    name: spaceName,
    space_icon: '',
    space_icon_color: '',
    space_permission: SpacePermission.Private,
    initial_page: page,
  });

  return result.page;
}
