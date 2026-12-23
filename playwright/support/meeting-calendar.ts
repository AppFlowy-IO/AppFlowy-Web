import { randomUUID } from 'node:crypto';

import type { Page } from '@playwright/test';

export function newMeetingCalendarEvent(summary = 'Cloud planning') {
  const start = Date.now() + 60_000;

  return {
    id: randomUUID(),
    summary,
    hangoutLink: 'https://meet.google.com/abc-defg-hij',
    start: { dateTime: new Date(start).toISOString() },
    end: { dateTime: new Date(start + 30 * 60_000).toISOString() },
    attendees: [{ email: 'attendee@example.test', displayName: 'Meeting attendee' }],
  };
}

// Only replace the external calendar and conference. All meeting, settings,
// workspace, coordination and collab requests still go to the isolated Cloud.
export async function mockMeetingCalendar(page: Page, event = newMeetingCalendarEvent()) {
  const connection = { id: 'meeting-calendar', provider: 'google-calendar', status: 'active' };
  const events = '/calendar/v3/calendars/primary/events';

  await page
    .context()
    .route('https://meet.google.com/**', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<title>Test conference</title>' })
    );
  await page.route('**/api/integrations/connections{,?**}', (route) =>
    route.fulfill({ json: { code: 0, data: { connections: [connection] } } })
  );
  await page.route('**/api/integrations/proxy', (route) => {
    const { endpoint, connection_id: id } = route.request().postDataJSON();

    if (id !== connection.id || (endpoint !== events && endpoint !== events + '/' + event.id)) {
      return route.fulfill({ status: 400 });
    }

    const data = endpoint === events ? { items: [event] } : event;

    return route.fulfill({ json: { code: 0, data: { data } } });
  });

  return event;
}
