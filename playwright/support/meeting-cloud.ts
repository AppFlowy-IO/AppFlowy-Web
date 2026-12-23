import { randomUUID } from 'node:crypto';

import { type APIRequestContext, expect, type Page } from '@playwright/test';
import { test as bdd } from 'playwright-bdd';
import { v5 as uuidv5 } from 'uuid';

import { calendarMeetingPage, createCalendarMeetingPage } from '../../src/application/integrations/meeting-page-payload';
import type { CreateSpaceWithInitialPageResponse } from '../../src/application/types';
import type { MeetingDecision } from '../../src/application/services/js-services/http/meeting-api';

import { signInWithPasswordViaUi } from './auth-flow-helpers';
import { createConfirmedPasswordUser, DEFAULT_LOCAL_FIXTURE_PASSWORD } from './auth-utils';
import { apiGet, apiPost } from './dashboard-shared-helpers';
import { createFixtureGrid } from './page-context-fixture';
import { signInPageContextActor } from './page-context-manifest';
import { generateRandomEmail } from './test-config';

export interface MeetingCloud {
  request: APIRequestContext;
  url: string;
  token: string;
  workspaceId: string;
  openApp(page: Page): Promise<void>;
}

export function localService(name: string) {
  const value = process.env[name];

  if (!value) throw new Error(`Set ${name} to the disposable local meeting test service`);
  const url = new URL(value);

  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error(`Meeting tests require a loopback ${name}`);
  }

  return value.replace(/\/$/, '');
}

type Client = 'web' | 'desktop';
export type Session = { client: Client; session_id: string };
type Command =
  | { action: 'presence' | 'check' | 'acquire' | 'renew' | 'release' }
  | { action: 'remind' | 'reserve' | 'cancel'; occurrence_id: string }
  | { action: 'publish'; occurrence_id: string; view_id: string; document_id: string };

export function meetingRequest(
  cloud: MeetingCloud,
  url: string,
  path: 'coordinate' | 'streaming-token' | 'update-used-transcribe-duration',
  data: object
) {
  return cloud.request.post(`${url}/api/meeting/${cloud.workspaceId}/v2/${path}`, {
    headers: { Authorization: `Bearer ${cloud.token}` },
    data,
    maxRedirects: 0,
  });
}

export async function coordinate(cloud: MeetingCloud, session: Session, command: Command, url = cloud.url) {
  const response = await meetingRequest(cloud, url, 'coordinate', { ...session, ...command });

  expect(response.status(), `${session.client} ${command.action}`).toBe(200);
  const body = await response.json();

  expect(body.code, body.message).toBe(0);
  expect(body.data).not.toHaveProperty('session_id');
  return body.data as MeetingDecision;
}

export async function checkCapabilities(
  cloud: MeetingCloud,
  mode: 'active' | 'drain' | 'off' | 'legacy',
  url = cloud.url
) {
  const response = await cloud.request.get(`${url}/api/server-info`, {
    headers: { 'x-platform': 'web' },
  });

  expect(response.status()).toBe(200);
  const { code, data } = await response.json();

  expect(code).toBe(0);
  expect(data).toMatchObject({ ai_enabled: true, enable_meeting: true });
  if (mode === 'legacy') expect(data).not.toHaveProperty('enable_meeting_coordination');
  else expect(data.enable_meeting_coordination).toBe(mode !== 'off');
}

// Per-scenario actors keep Redis state (including 24-hour calendar claims) independent
// across parallel runs. Never derive a workspace from an existing browser session.
export interface Participants {
  web: Session;
  desktop: Session;
  occurrence_id: string;
  nextOccurrence: string;
  race?: { winner: Session; other: Session; decisions: MeetingDecision[] };
  renewedAt?: number;
  viewId?: string;
  browserActions: string[];
  browserWrites: string[];
  browserTokens: (string | undefined)[];
  capturedFrames: number;
}

export const test = bdd.extend<{ meetingCloud: MeetingCloud; peers: Participants }>({
  // Playwright requires an object pattern even when a fixture has no dependencies.
  // eslint-disable-next-line no-empty-pattern
  peers: async ({}, use) => {
    const start = Date.now();
    const occurrence = (time: number) => uuidv5(`https://meet.google.com/abc-defg-hij|${time}`, uuidv5.URL);

    await use({
      web: { client: 'web', session_id: randomUUID() },
      desktop: { client: 'desktop', session_id: randomUUID() },
      occurrence_id: occurrence(start),
      nextOccurrence: occurrence(start + 86_400_000),
      browserWrites: [],
      browserActions: [],
      browserTokens: [],
      capturedFrames: 0,
    });
  },
  meetingCloud: async ({ request }, use) => {
    const url = localService('APPFLOWY_BASE_URL');

    localService('APPFLOWY_GOTRUE_BASE_URL');
    localService('APPFLOWY_WS_BASE_URL');
    localService('BASE_URL');
    const email = generateRandomEmail('example.test');
    const password = DEFAULT_LOCAL_FIXTURE_PASSWORD;

    await createConfirmedPasswordUser(request, email, password);
    const { token } = await signInPageContextActor(request, email, password);
    const verify = await request.get(`${url}/api/user/verify/${encodeURIComponent(token)}`);

    expect(verify.status()).toBe(200);
    expect((await verify.json()).code).toBe(0);
    const { latest_workspace_id: workspaceId } = await apiGet<{ latest_workspace_id: string }>(
      request,
      token,
      '/api/user/profile'
    );

    expect(workspaceId).toMatch(/^[0-9a-f-]{36}$/);
    await use({
      url,
      request,
      token,
      workspaceId,
      async openApp(page) {
        await signInWithPasswordViaUi(page, email, password, 0);
        await expect(page).toHaveURL(new RegExp(`/app/${workspaceId}(?:[/?#]|$)`));
      },
    });
  },
});

export async function createMeetingNote(cloud: MeetingCloud, title: string) {
  const page = calendarMeetingPage(
    {
      workspaceId: cloud.workspaceId,
      id: randomUUID(),
      connectionId: 'meeting-calendar',
      summary: title,
      start: Date.now(),
      meetUrl: 'https://meet.google.com/abc-defg-hij',
      attendees: [{ email: 'desktop@example.test' }],
    },
    title,
    'Attendees'
  );
  const created = await createCalendarMeetingPage(
    {
      createSpaceWithInitialPage: (data) =>
        apiPost<CreateSpaceWithInitialPageResponse>(
          cloud.request,
          cloud.token,
          `/api/workspace/${cloud.workspaceId}/v2/space`,
          data
        ),
    },
    undefined,
    page,
    'Meeting'
  );

  return created.view_id;
}

export async function createMeetingGrid({ request, token, workspaceId }: MeetingCloud, name: string, tabName = name) {
  const parent = randomUUID();

  await apiPost(request, token, `/api/workspace/${workspaceId}/space`, {
    view_id: parent,
    name: 'Team notes',
    space_permission: 0,
    space_icon: '',
    space_icon_color: '',
  });
  return createFixtureGrid(request, token, workspaceId, parent, name, tabName);
}
