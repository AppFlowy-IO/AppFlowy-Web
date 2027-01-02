import { randomUUID } from 'node:crypto';

import { type APIRequestContext, expect, type Page } from '@playwright/test';
import { test as bdd } from 'playwright-bdd';
import { v5 as uuidv5 } from 'uuid';

import { calendarMeetingPage, createCalendarMeetingPage } from '../../src/application/integrations/meeting-page-payload';
import { type CreateSpaceWithInitialPageResponse, SpacePermission } from '../../src/application/types';

import { signInWithPasswordViaUi } from './auth-flow-helpers';
import { createConfirmedPasswordUser, DEFAULT_LOCAL_FIXTURE_PASSWORD } from './auth-utils';
import { apiGet, apiPost } from './dashboard-shared-helpers';
import { createFixtureGrid } from './page-context-fixture';
import { signInPageContextActor } from './page-context-manifest';
import { grantWorkspaceProSubscription } from './subscription-test-helpers';
import { generateRandomEmail } from './test-config';

import type { MeetingDecision } from '../../src/application/services/js-services/http/meeting-api';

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

export async function coordinate(cloud: MeetingCloud, session: Session, command: Command) {
  const response = await meetingRequest(cloud, cloud.url, 'coordinate', { ...session, ...command });

  expect(response.status(), `${session.client} ${command.action}`).toBe(200);
  const body = await response.json();

  expect(body.code, body.message).toBe(0);
  expect(body.data).not.toHaveProperty('session_id');
  return body.data as MeetingDecision;
}

export async function checkCapabilities(cloud: MeetingCloud, version: 'current' | 'legacy') {
  const response = await cloud.request.get(`${cloud.url}/api/server-info`, {
    headers: { 'x-platform': 'web' },
  });

  expect(response.status()).toBe(200);
  const { code, data } = await response.json();

  expect(code).toBe(0);
  expect(data).toMatchObject({ ai_enabled: true, enable_meeting: true });
  if (version === 'legacy') expect(data).not.toHaveProperty('enable_meeting_coordination');
  else expect(data.enable_meeting_coordination).toBe(true);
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
    const { email, password, token } = await createMeetingActor(request, url);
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

async function createMeetingActor(request: APIRequestContext, url: string) {
  const email = generateRandomEmail('example.test');
  const password = DEFAULT_LOCAL_FIXTURE_PASSWORD;

  await createConfirmedPasswordUser(request, email, password);
  const { token } = await signInPageContextActor(request, email, password);
  const verify = await request.get(`${url}/api/user/verify/${encodeURIComponent(token)}`);

  expect(verify.status()).toBe(200);
  expect((await verify.json()).code).toBe(0);
  return { email, password, token };
}

export async function joinMeetingWorkspace(owner: MeetingCloud): Promise<MeetingCloud> {
  const { request, url, workspaceId } = owner;
  const { email, password, token } = await createMeetingActor(request, url);
  const path = `/api/workspace/${workspaceId}/invite-code`;

  // Hosted Cloud limits a free workspace to its owner. The fixture created
  // this workspace for this scenario, independently of any browser session.
  grantWorkspaceProSubscription(workspaceId);
  const invite = await apiPost<{ code: string | null }>(request, owner.token, path, { validity_period_hours: 24 });
  const code = invite.code ?? (await apiGet<{ code: string | null }>(request, owner.token, path)).code;

  expect(code).toBeTruthy();
  await apiPost(request, token, '/api/workspace/join-by-invite-code', { code });
  return {
    request,
    url,
    token,
    workspaceId,
    async openApp(page) {
      const meetings = `/app/${workspaceId}/meetings`;

      await signInWithPasswordViaUi(page, email, password, 0, meetings);
      await expect(page).toHaveURL(new URL(meetings, localService('BASE_URL')).href);
    },
  };
}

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

export async function createMeetingGrid(
  { request, token, workspaceId }: MeetingCloud,
  name: string,
  tabName = name,
  permission = SpacePermission.Public
) {
  const parent = randomUUID();

  await apiPost(request, token, `/api/workspace/${workspaceId}/space`, {
    view_id: parent,
    name: 'Team notes',
    space_permission: permission,
    space_icon: '',
    space_icon_color: '',
  });
  return createFixtureGrid(request, token, workspaceId, parent, name, tabName);
}
