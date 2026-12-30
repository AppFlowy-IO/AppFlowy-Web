import EventEmitter from 'events';

import { act, renderHook } from '@testing-library/react';
import { createElement, type PropsWithChildren } from 'react';

import { APP_EVENTS } from '@/application/constants';
import { notifyConnectionsChanged } from '@/application/integrations/connection-events';
import { saveGoTrueAuth } from '@/application/session/token';
import { AppEventEmitterContext } from '@/components/app/contexts/AppEventEmitterContext';

import { useUpcomingEventsPreview } from '../upcoming-events-preview';

async function advance(ms = 0) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe('upcoming events preview', () => {
  function signIn() {
    saveGoTrueAuth(
      JSON.stringify({ access_token: 'test', refresh_token: 'test', expires_at: 2000000000, user: { id: 'user' } })
    );
  }

  function sidebar() {
    const events = new EventEmitter();
    const owner = renderHook(() => useUpcomingEventsPreview('work', 'user', true), {
      wrapper: ({ children }) => createElement(AppEventEmitterContext.Provider, { value: events }, children),
    });
    return { owner, events };
  }

  beforeEach(signIn);
  afterEach(() => localStorage.removeItem('token'));

  it('keeps a complete upcoming schedule separately and expires old occurrences before the next fetch', async () => {
    const { owner, events } = sidebar();
    const preview = owner.result.current!;
    const start = Date.now() + 30_000;
    const invite = {
      id: 'one', workspaceId: 'work', connectionId: 'calendar', summary: 'Standup',
      start, end: start + 30_000, meetUrl: 'https://meet.google.com/abc-defg-hij', attendees: [],
    };
    const schedule = { events: [invite], connected: true, incomplete: false, sources: [] };

    preview.replaceUpcoming(schedule);
    expect(preview.readUpcoming('other')).toBeUndefined();
    expect(preview.readUpcoming('work')).toMatchObject({ cached: true, events: [invite] });
    await advance(60_000);
    expect(preview.readUpcoming('work')?.events).toEqual([]);
    await advance(240_000);
    expect(preview.readUpcoming('work')).toBeUndefined();

    preview.replaceUpcoming(schedule);
    preview.replaceUpcoming({ ...schedule, incomplete: true });
    expect(preview.readUpcoming('work')).toBeUndefined();
    preview.replaceUpcoming(schedule);
    notifyConnectionsChanged('work');
    expect(preview.readUpcoming('work')).toBeUndefined();
    preview.replaceUpcoming(schedule);
    events.emit(APP_EVENTS.UPCOMING_EVENTS_CHANGED, { workspaceId: 'work', eventsJson: '[]' });
    expect(preview.readUpcoming('work')).toBeUndefined();
    preview.replaceUpcoming(schedule);
    signIn();
    expect(preview.readUpcoming('work')).toBeUndefined();
  });
});
