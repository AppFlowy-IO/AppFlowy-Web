import { randomUUID } from 'node:crypto';

import { expect } from '@playwright/test';
import { createBdd } from 'playwright-bdd';

import { serverErrorCodes } from '../../../src/application/errors/shared-error-codes';
import {
  checkCapabilities,
  createMeetingNote,
  coordinate,
  localService,
  type MeetingCloud,
  meetingRequest,
  type Session,
  test,
} from '../../support/meeting-cloud';

export { test };
const { Given, When, Then } = createBdd(test, { tags: '@meeting-cloud' });
const grant = { status: 'granted' };
const lost = { status: 'lost' };
const recording = { status: 'granted', ttl_seconds: 90 };
const busy = (session: Session) => ({ status: 'busy', client: session.client, ttl_seconds: expect.any(Number) });

Given('a new meeting workspace on active Cloud', async ({ meetingCloud }) => {
  await checkCapabilities(meetingCloud, 'active');
});

Given('Web owns the Cloud recording lease', async ({ meetingCloud, peers }) => {
  expect(await coordinate(meetingCloud, peers.web, { action: 'acquire' })).toEqual(recording);
});

When('Web returns its recording lease', async ({ meetingCloud, peers }) => {
  expect(await coordinate(meetingCloud, peers.web, { action: 'release' })).toEqual(grant);
});

When(
  /^Web and Desktop concurrently (request the recording lease|claim the same meeting reminder)$/,
  async ({ meetingCloud, peers }, action: string) => {
    const clients = [peers.web, peers.desktop];
    const command =
      action === 'request the recording lease'
        ? { action: 'acquire' as const }
        : { action: 'remind' as const, occurrence_id: peers.occurrence_id };

    const decisions = await Promise.all(clients.map((client) => coordinate(meetingCloud, client, command)));
    const winner = decisions.findIndex((decision) => decision.status === 'granted');

    expect(winner).toBeGreaterThanOrEqual(0);
    peers.race = { winner: clients[winner], other: clients[1 - winner], decisions };
  }
);

Then(
  'exactly one client owns the recording and the other cannot renew or release it',
  async ({ meetingCloud, peers }) => {
    const { winner, other, decisions } = peers.race!;

    expect(decisions).toEqual(expect.arrayContaining([recording, busy(winner)]));
    for (const action of ['renew', 'release'] as const) {
      expect(await coordinate(meetingCloud, other, { action })).toEqual(lost);
    }

    expect(await coordinate(meetingCloud, winner, { action: 'renew' })).toEqual(recording);
  }
);

Then('the other client can take over after the owner stops', async ({ meetingCloud, peers }) => {
  expect(await coordinate(meetingCloud, peers.race!.winner, { action: 'release' })).toEqual(grant);
  expect(await coordinate(meetingCloud, peers.race!.other, { action: 'acquire' })).toEqual(recording);
  expect(await coordinate(meetingCloud, peers.race!.other, { action: 'release' })).toEqual(grant);
});

Then('Cloud suppresses Desktop microphone detection and calendar reminders', async ({ meetingCloud, peers }) => {
  const { desktop, web, occurrence_id } = peers;

  expect(await coordinate(meetingCloud, desktop, { action: 'check' })).toEqual(busy(web));
  expect(await coordinate(meetingCloud, desktop, { action: 'remind', occurrence_id })).toEqual(busy(web));
});

Then('Desktop can detect a meeting and claim the reminder', async ({ meetingCloud, peers }) => {
  expect(await coordinate(meetingCloud, peers.desktop, { action: 'check' })).toEqual(grant);
  expect(
    await coordinate(meetingCloud, peers.desktop, { action: 'remind', occurrence_id: peers.occurrence_id })
  ).toEqual({ status: 'granted', ttl_seconds: 720 });
});

When('Web renews its partially elapsed lease and disappears', async ({ meetingCloud, peers, $testInfo }) => {
  $testInfo.setTimeout(150_000);
  const remaining = async () => {
    const decision = await coordinate(meetingCloud, peers.desktop, { action: 'check' });

    expect(decision).toEqual(busy(peers.web));
    return decision.status === 'busy' ? decision.ttl_seconds : undefined;
  };

  await expect.poll(remaining, { intervals: [2000] }).toBeLessThanOrEqual(84);
  peers.renewedAt = Date.now();
  expect(await coordinate(meetingCloud, peers.web, { action: 'renew' })).toEqual(recording);
  expect(await remaining()).toBeGreaterThan(84);
});

Then('Desktop can take over only after the renewed lease expires', async ({ meetingCloud, peers }) => {
  // Use Redis wall time. No mocked clocks, key deletion or shortened test TTL.
  await expect
    .poll(
      async () => {
        const decision = await coordinate(meetingCloud, peers.desktop, { action: 'acquire' });

        if (decision.status !== 'granted') expect(decision).toEqual(busy(peers.web));
        return decision;
      },
      { timeout: 105_000, intervals: [80_000, 2000] }
    )
    .toEqual(recording);
  expect(Date.now() - peers.renewedAt!).toBeGreaterThanOrEqual(90_000);
});

Then('late Web requests cannot end the replacement recording', async ({ meetingCloud, peers }) => {
  expect(await coordinate(meetingCloud, peers.web, { action: 'renew' })).toEqual(lost);
  expect(await coordinate(meetingCloud, peers.web, { action: 'release' })).toEqual(lost);
  expect(await coordinate(meetingCloud, peers.desktop, { action: 'renew' })).toEqual(recording);
  expect(await coordinate(meetingCloud, peers.desktop, { action: 'release' })).toEqual(grant);
});

Then('only the winning client can repeat its claim', async ({ meetingCloud, peers }) => {
  const remind = { action: 'remind' as const, occurrence_id: peers.occurrence_id };

  expect(peers.race!.decisions).toEqual(
    expect.arrayContaining([{ ...grant, ttl_seconds: 720 }, busy(peers.race!.winner)])
  );
  expect(await coordinate(meetingCloud, peers.race!.winner, remind)).toMatchObject(grant);
  expect(await coordinate(meetingCloud, peers.race!.other, remind)).toEqual(busy(peers.race!.winner));
});

Then('the other client can claim a later occurrence of the same call', async ({ meetingCloud, peers }) => {
  expect(
    await coordinate(meetingCloud, peers.race!.other, { action: 'remind', occurrence_id: peers.nextOccurrence })
  ).toMatchObject(grant);
});

Given('Desktop reserves a meeting page', async ({ meetingCloud, peers }) => {
  expect(
    await coordinate(meetingCloud, peers.desktop, { action: 'reserve', occurrence_id: peers.occurrence_id })
  ).toEqual({ ...grant, ttl_seconds: 120 });
});

When('Desktop publishes the page reference before syncing its document', async ({ meetingCloud, peers }) => {
  const view_id = randomUUID();

  peers.viewId = view_id;
  expect(
    await coordinate(meetingCloud, peers.desktop, {
      action: 'publish',
      occurrence_id: peers.occurrence_id,
      view_id,
      document_id: view_id,
    })
  ).toMatchObject(grant);
});

Then('Web cannot open the missing document or reserve a duplicate page', async ({ meetingCloud, peers }) => {
  const { web, occurrence_id } = peers;

  // The missing document must keep returning a lookup error, never a new reservation.
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await meetingRequest(meetingCloud, meetingCloud.url, 'coordinate', {
      ...web,
      action: 'reserve',
      occurrence_id,
    });

    expect(response.status()).toBe(200);
    const body = await response.json();

    expect(body.code).toBe(serverErrorCodes.RecordNotFound);
    expect(body.data ?? null).toBeNull();
    expect(JSON.stringify(body)).not.toContain(peers.viewId!);
  }
});

Then('Web cannot cancel the reservation or publish a different page over it', async ({ meetingCloud, peers }) => {
  const { web, desktop, occurrence_id } = peers;
  const view_id = randomUUID();

  expect(await coordinate(meetingCloud, web, { action: 'cancel', occurrence_id })).toEqual(lost);
  expect(
    await coordinate(meetingCloud, web, { action: 'publish', occurrence_id, view_id, document_id: view_id })
  ).toEqual(lost);
  expect(await coordinate(meetingCloud, web, { action: 'reserve', occurrence_id })).toEqual(busy(desktop));
});

When('Desktop cancels its reservation', async ({ meetingCloud, peers }) => {
  expect(
    await coordinate(meetingCloud, peers.desktop, { action: 'cancel', occurrence_id: peers.occurrence_id })
  ).toEqual(grant);
});

Then('Web can reserve the page and a late Desktop cancellation has no effect', async ({ meetingCloud, peers }) => {
  const { web, desktop, occurrence_id } = peers;

  expect(await coordinate(meetingCloud, web, { action: 'reserve', occurrence_id })).toMatchObject(grant);
  expect(await coordinate(meetingCloud, desktop, { action: 'cancel', occurrence_id })).toEqual(lost);
  expect(await coordinate(meetingCloud, desktop, { action: 'reserve', occurrence_id })).toEqual(busy(web));
  expect(await coordinate(meetingCloud, web, { action: 'cancel', occurrence_id })).toEqual(grant);
});

async function expectToken(cloud: MeetingCloud, url: string, session?: Session, denied = false) {
  const response = await meetingRequest(cloud, url, 'streaming-token', {
    expires_in_seconds: 60,
    max_session_duration_seconds: 10_800,
    ...(session && { recording_session_id: session.session_id }),
  });
  const { code, message, data } = await response.json();

  if (denied) {
    expect(code, message).toBe(1127);
    expect(message).toContain('recording lease is no longer active');
    expect(data?.token).toBeUndefined();
  } else {
    expect(response.status()).toBe(200);
    expect(code, message).toBe(0);
    expect(Boolean(data?.token)).toBe(true);
  }
}

Then('Gateway issues a token for the owner and rejects a different session', async ({ meetingCloud, peers }) => {
  const gateway = localService('MEETING_GATEWAY_URL');

  await expectToken(meetingCloud, gateway, peers.web);
  await expectToken(meetingCloud, gateway, peers.desktop, true);
  // A direct Cloud endpoint accepts the same token requests but always returns
  // u32::MAX on usage updates. Require real Gateway accounting for this workspace.
  const usage = await meetingRequest(meetingCloud, gateway, 'update-used-transcribe-duration', { used_duration: 1 });
  const { code, data } = await usage.json();

  expect(usage.status()).toBe(200);
  expect(code).toBe(0);
  expect(data.remaining_duration).toBeGreaterThanOrEqual(0);
  expect(data.remaining_duration).toBeLessThan(0xffffffff);
});

Then(
  'Gateway rejects the stale session and accepts a legacy request without a session ID',
  async ({ meetingCloud, peers }) => {
    const gateway = localService('MEETING_GATEWAY_URL');

    await expectToken(meetingCloud, gateway, peers.web, true);
    await expectToken(meetingCloud, gateway);
  }
);

When('new claims reach draining and disabled Cloud replicas', async ({ meetingCloud, peers }) => {
  for (const mode of ['drain', 'off'] as const) {
    const url = localService(mode === 'drain' ? 'MEETING_DRAIN_URL' : 'MEETING_OFF_URL');

    await checkCapabilities(meetingCloud, mode, url);
    for (const action of ['presence', 'check', 'acquire', 'remind', 'reserve']) {
      const response = await meetingRequest(meetingCloud, url, 'coordinate', {
        ...peers.desktop,
        action,
        occurrence_id: peers.occurrence_id,
      });

      expect(response.status(), `${mode} ${action}`).toBe(mode === 'drain' ? 503 : 404);
    }
  }
});

Then('those replicas still enforce ownership on renewals and token requests', async ({ meetingCloud, peers }) => {
  for (const url of [localService('MEETING_DRAIN_URL'), localService('MEETING_OFF_URL')]) {
    expect(await coordinate(meetingCloud, peers.web, { action: 'renew' }, url)).toEqual(recording);
    expect(await coordinate(meetingCloud, peers.desktop, { action: 'renew' }, url)).toEqual(lost);
    expect(await coordinate(meetingCloud, peers.desktop, { action: 'release' }, url)).toEqual(lost);
    await expectToken(meetingCloud, url, peers.web);
    await expectToken(meetingCloud, url, peers.desktop, true);
  }
});

Then(
  'the owner can release on a disabled replica and Desktop can acquire on active Cloud',
  async ({ meetingCloud, peers }) => {
    expect(await coordinate(meetingCloud, peers.web, { action: 'release' }, localService('MEETING_OFF_URL'))).toEqual(
      grant
    );
    expect(await coordinate(meetingCloud, peers.desktop, { action: 'acquire' })).toEqual(recording);
    expect(await coordinate(meetingCloud, peers.desktop, { action: 'release' })).toEqual(grant);
  }
);

When('Desktop publishes the page through a draining Cloud replica', async ({ meetingCloud, peers }) => {
  const view_id = await createMeetingNote(meetingCloud, 'Desktop meeting');
  const publish = { action: 'publish' as const, occurrence_id: peers.occurrence_id, view_id, document_id: view_id };

  peers.viewId = view_id;
  expect(await coordinate(meetingCloud, peers.desktop, publish, localService('MEETING_DRAIN_URL'))).toMatchObject(grant);
  expect(await coordinate(meetingCloud, peers.desktop, publish, localService('MEETING_OFF_URL'))).toMatchObject(grant);
});

Then(
  'an active replica returns that same page to Web and suppresses another reminder',
  async ({ meetingCloud, peers }) => {
    const { web, desktop, occurrence_id, viewId } = peers;

    expect(await coordinate(meetingCloud, web, { action: 'reserve', occurrence_id })).toMatchObject({
      status: 'existing',
      view_id: viewId,
      document_id: viewId,
    });
    expect(await coordinate(meetingCloud, web, { action: 'remind', occurrence_id })).toEqual(busy(desktop));
  }
);
