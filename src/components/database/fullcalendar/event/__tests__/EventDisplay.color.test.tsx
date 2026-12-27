import { EventApi, EventContentArg } from '@fullcalendar/core';
import { render, screen } from '@testing-library/react';

import { ColoredRows } from '@/components/database/components/conditional-color/__tests__/ColoredRows';

import { EventDisplay } from '../EventDisplay';

jest.mock('../components', () => ({
  MonthAllDayEvent: () => <span>month, all day</span>,
  MonthMultiDayTimedEvent: () => <span>month, several days</span>,
  MonthTimedEvent: () => <span>month, timed</span>,
  WeekAllDayEvent: () => <span>week, all day</span>,
  WeekTimedEvent: () => <span>week, timed</span>,
}));

function renderEvent(extendedProps: Record<string, unknown>, color = 'Aqua') {
  const event = { start: new Date(2030, 6, 3, 11), end: new Date(2030, 6, 3, 13), extendedProps } as unknown as EventApi;

  render(
    <ColoredRows color={color}>
      <EventDisplay event={event} eventInfo={{} as EventContentArg} isWeekView />
    </ColoredRows>
  );
  return screen.getByTestId('calendar-event-row-1');
}

describe('the color of a calendar event', () => {
  it('is the one that a rule gives its row', () => {
    const event = renderEvent({ rowId: 'row-1' });

    expect(event.getAttribute('data-row-color')).toBe('Aqua');
    expect(event.classList.contains('calendar-event-tint')).toBe(true);
    expect(event.style.getPropertyValue('--calendar-event-tint')).toContain('linear-gradient');
  });

  it('stays the usual one for a color that this version does not know', () => {
    const event = renderEvent({ rowId: 'row-1' }, 'Color of tomorrow');

    expect(event.getAttribute('data-row-color')).toBeNull();
    expect(event.classList.contains('calendar-event-tint')).toBe(false);
  });

  it('stays the usual one while the event is a draft without a row', () => {
    expect(renderEvent({ rowId: 'row-1', isDraft: true }).getAttribute('data-row-color')).toBeNull();
  });
});
