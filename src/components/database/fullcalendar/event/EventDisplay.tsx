import { EventApi, EventContentArg } from '@fullcalendar/core';
import { CSSProperties } from 'react';

import { useRowTint } from '@/components/database/components/conditional-color/useRowColors';
import { cn } from '@/lib/utils';

import { useCalendarEventPast } from './eventAppearance';

import {
  MonthAllDayEvent,
  MonthMultiDayTimedEvent,
  MonthTimedEvent,
  WeekAllDayEvent,
  WeekTimedEvent,
} from './components';

interface EventDisplayProps {
  event: EventApi;
  eventInfo: EventContentArg;
  onClick?: (event: EventApi) => void;
  isWeekView?: boolean;
  showLeftIndicator?: boolean;
  className?: string;
}

export function EventDisplay({
  event,
  eventInfo,
  onClick,
  isWeekView = false,
  showLeftIndicator = true,
  className,
}: EventDisplayProps) {
  const rowId = event.extendedProps?.rowId;
  const isPast = useCalendarEventPast(event.extendedProps?.completionTime);
  // A draft has no row yet that a rule could be about.
  const tint = useRowTint(event.extendedProps?.isDraft ? undefined : rowId);

  if (!rowId) return null;

  const isMultiDay = event.start && event.end && event.start.toDateString() !== event.end.toDateString();

  const getEventComponent = () => {
    if (isWeekView) {
      return event.allDay ? WeekAllDayEvent : WeekTimedEvent;
    } else {
      if (event.allDay) {
        return MonthAllDayEvent;
      } else {
        return isMultiDay ? MonthMultiDayTimedEvent : MonthTimedEvent;
      }
    }
  };

  const EventComponent = getEventComponent();

  return (
    <div
      data-testid={`calendar-event-${rowId}`}
      className={cn(isPast && 'calendar-event-past', tint && 'calendar-event-tint') || undefined}
      data-row-color={tint?.props['data-row-color']}
      // The stylesheet paints it: which element does depends on the view.
      style={tint && ({ '--calendar-event-tint': tint.props.style.background } as CSSProperties)}
    >
      <EventComponent
        event={event}
        eventInfo={eventInfo}
        onClick={onClick}
        showLeftIndicator={showLeftIndicator}
        className={className}
        rowId={rowId}
      />
    </div>
  );
}

// Export alias for backward compatibility
export { EventDisplay as EventContent };
