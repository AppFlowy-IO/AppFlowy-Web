import { memo, useCallback, useEffect, useRef, useState } from 'react';

import { CalendarEvent, useDatabaseContext } from '@/application/database-yjs';
import DatabaseStickyTopOverlay from '@/components/database/components/sticky-overlay/DatabaseStickyTopOverlay';
import { Log } from '@/utils/log';
import { getPlatform } from '@/utils/platform';

import { CalendarContent } from './CalendarContent';
import { MobileCalendar } from './MobileCalendar';
import { StickyCalendarToolbar } from './StickyCalendarToolbar';
import { StickyWeekHeader } from './StickyWeekHeader';
import { CalendarViewType } from './types';

import type { CalendarApi } from '@fullcalendar/core';

/**
 * Calendar data interface from CalendarContent
 */
interface CalendarData {
  calendarApi: CalendarApi | null;
  currentView: CalendarViewType;
  showStickyToolbar: boolean;
  shouldShowWeekHeader: boolean;
  weekHeaderCells: Array<{
    date: Date;
    dayName: string;
    dayNumber: number;
    isToday: boolean;
    isWeekend: boolean;
  }>;
  weekHeaderScrollLeft: number;
  handleViewChange: (view: CalendarViewType) => void;
  emptyEvents: CalendarEvent[];
}

/**
 * Main Calendar component with separated toolbar and sticky header support
 */
function Calendar() {
  return getPlatform().isMobile ? <MobileCalendar /> : <DesktopCalendar />;
}

function DesktopCalendar() {
  const [calendarData, setCalendarData] = useState<CalendarData | null>(null);
  const normalToolbarRef = useRef<HTMLDivElement>(null);

  // Drag state management
  const [draggingRowId, setDraggingRowId] = useState<string | null>(null);

  // Drag handlers
  const handleDragStart = useCallback((rowId: string) => {
    Log.debug('🎯 Drag started for rowId:', rowId);
    setDraggingRowId(rowId);
  }, []);

  const handleDragEnd = useCallback(() => {
    Log.debug('🎯 Drag ended');
    setDraggingRowId(null);
  }, []);

  const { onRendered } = useDatabaseContext();

  // Notify parent when calendar data is ready (rendered)
  useEffect(() => {
    if (calendarData) {
      onRendered?.();
    }
  }, [calendarData, onRendered]);

  return (
    <div
      className='calendar-wrapper pb-5 outline-none'
      tabIndex={0}
      onPointerDownCapture={(event) => {
        const target = event.target as HTMLElement;

        // React portal events reach this handler even when the menu is outside the calendar.
        if (!event.currentTarget.contains(target)) return;
        const editable = target.closest('[contenteditable]');
        const control = target.closest(
          'input, textarea, select, button, a, [role="textbox"], [role="dialog"], [role="menu"], [role="listbox"], [role="button"]'
        );

        if (
          (!editable || editable.getAttribute('contenteditable') === 'false') &&
          (!control || !event.currentTarget.contains(control))
        ) {
          event.currentTarget.focus({ preventScroll: true });
        }
      }}
    >
      {/* Normal toolbar - always visible */}
      <div ref={normalToolbarRef}>
        <StickyCalendarToolbar
          calendar={calendarData?.calendarApi}
          currentView={calendarData?.currentView}
          onViewChange={calendarData?.handleViewChange}
          emptyEvents={calendarData?.emptyEvents}
          onDragStart={handleDragStart}
          draggingRowId={draggingRowId}
          onDragEnd={handleDragEnd}
        />
      </div>

      {/* Normal week header - always visible for comparison */}
      <StickyWeekHeader
        headerCells={calendarData?.weekHeaderCells}
        visible={true}
        scrollLeft={calendarData?.weekHeaderScrollLeft}
        currentView={calendarData?.currentView}
      />

      {/* Calendar content without toolbar */}
      <CalendarContent
        onDataChange={setCalendarData}
        normalToolbarRef={normalToolbarRef}
        onDragEnd={handleDragEnd}
      />

      {/* Sticky toolbar and week header via DatabaseStickyTopOverlay */}
      {calendarData?.showStickyToolbar && (
        <DatabaseStickyTopOverlay>
          <StickyCalendarToolbar
            calendar={calendarData.calendarApi}
            currentView={calendarData.currentView}
            onViewChange={calendarData.handleViewChange}
            emptyEvents={calendarData.emptyEvents}
            onDragStart={handleDragStart}
            draggingRowId={draggingRowId}
            onDragEnd={handleDragEnd}
          />
          <StickyWeekHeader
            headerCells={calendarData.weekHeaderCells}
            visible={true}
            isSticky={true}
            scrollLeft={calendarData.weekHeaderScrollLeft}
            currentView={calendarData.currentView}
          />
        </DatabaseStickyTopOverlay>
      )}
    </div>
  );
}

// Export the memoized component
export default memo(Calendar);

// Named export for backward compatibility
export { Calendar };
