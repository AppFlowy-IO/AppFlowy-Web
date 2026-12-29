import { createHmac } from 'node:crypto';

import { expect, type Page } from '@playwright/test';

import { apiGet } from './dashboard-shared-helpers';

export interface Webhook {
  kind: 'Webhook';
  payload: string;
  timestamp: string;
  signature: string;
  id: string;
  path: string;
  team: string | null;
}

export interface Slack {
  kind: 'Slack';
  channel: string;
  text: string;
  client_msg_id: string;
}

export interface Gmail {
  kind: 'Gmail';
  From: string;
  To?: string;
  Cc?: string;
  Bcc?: string;
  'Reply-To'?: string;
  Subject: string;
  body: string;
}

type Receipt = Slack | Gmail | Webhook;

function loopback(value: string | undefined) {
  if (!value || !/^http:\/\/127\.0\.0\.1:\d+$/.test(value)) throw new Error('Start the local delivery fixture first');
  return value;
}

export function checkDeliveryServer() {
  loopback(process.env.BASE_URL);
  loopback(process.env.APPFLOWY_BASE_URL);
  loopback(process.env.MAILPIT_BASE_URL);
  loopback(process.env.AUTOMATION_DELIVERY_URL);
  if (!process.env.AUTOMATION_DELIVERY_TOKEN) throw new Error('Missing local receiver token');
}

// Only provider discovery is local test data. Cloud reads the real encrypted grants and the
// worker makes each authenticated HTTPS request to a loopback receiver using a private CA.
export async function setupReceiver(page: Page, token: string) {
  await page.route('**/api/integrations/proxy', async (route) => {
    const { endpoint, method } = route.request().postDataJSON();

    if (method !== 'GET' || endpoint !== 'conversations.list') return route.abort();
    await route.fulfill({
      json: { code: 0, data: { data: { channels: [{ id: 'C12345678', name: 'team-triage' }] } } },
    });
  });
  expect(await receiver(page, token, 'setup')).toEqual([]);
}

export async function receiver(page: Page, token: string, action: 'setup' | 'messages') {
  const res = await page.request.post(`${loopback(process.env.AUTOMATION_DELIVERY_URL)}/${action}`, {
    headers: { Authorization: 'Bearer ' + token, 'X-Receiver-Token': process.env.AUTOMATION_DELIVERY_TOKEN! },
    maxRedirects: 0,
  });

  expect(res.status()).toBe(200);
  return (await res.json()) as Receipt[];
}

export async function deliveries(page: Page, token: string, url: string, row: string, status = 'succeeded') {
  await expect
    .poll(
      async () => {
        const history = await apiGet<{ items: unknown[] }>(page.request, token, url + '/runs');

        return history.items;
      },
      { timeout: 60_000 }
    )
    .toEqual([expect.objectContaining({ row_id: row, status })]);
  return receiver(page, token, 'messages');
}

export function signedPayload(hook: Webhook, key: string, retiredKey?: string) {
  expect(hook).toMatchObject({ kind: 'Webhook', path: '/private/callback' });
  const sign = (secret: string) =>
    'v1,' +
    createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64'))
      .update(`${hook.id}.${hook.timestamp}.${hook.payload}`)
      .digest('base64');

  expect(hook.signature === sign(key)).toBe(true);
  if (retiredKey) expect(hook.signature === sign(retiredKey)).toBe(false);
  const payload = JSON.parse(hook.payload);

  expect(payload.delivery_id).toBe(hook.id);
  const allowed = ['database_id', 'delivery_id', 'message', 'row_id', 'workspace_id'];

  if ('properties' in payload) allowed.push('properties');
  expect(Object.keys(payload).sort()).toEqual(allowed.sort());
  return payload;
}

export async function smtpMessage(page: Page, address: string, subject: string) {
  const url = loopback(process.env.MAILPIT_BASE_URL) + '/api/v1';
  const res = await page.request.get(url + '/search?query=' + encodeURIComponent('to:' + address));
  const data = await res.json();
  const found = data.messages.filter((message: { Subject: string }) => message.Subject === subject);

  expect(found).toHaveLength(1);
  const mail = await (await page.request.get(url + '/message/' + found[0].ID)).json();

  expect(mail.To).toEqual([expect.objectContaining({ Address: address })]);
  return { To: mail.To[0].Address, Subject: mail.Subject, Body: mail.Text.trim() };
}

interface Card {
  title: string;
  entries: Record<string, string | undefined>;
}

export function senderCopy(mail: Gmail): Card {
  return {
    title: 'Gmail · outgoing envelope',
    entries: {
      From: mail.From,
      To: mail.To,
      Cc: mail.Cc,
      Bcc: mail.Bcc,
      'Reply-To': mail['Reply-To'],
      Subject: mail.Subject,
      Message: mail.body,
    },
  };
}

export function channelPost(message: Slack): Card {
  expect(message).toMatchObject({
    kind: 'Slack',
    channel: 'C12345678',
    mrkdwn: false,
    unfurl_links: false,
    unfurl_media: false,
  });
  return { title: 'Slack · #team-triage', entries: { Channel: message.channel, Message: message.text } };
}

// Render the captured provider payloads separately from AppFlowy. Use DOM text, never inject
// submitted row values as HTML. Do not display tokens, signatures or generated signing keys.
export async function showReceipts(page: Page, ...cards: Card[]) {
  await page.goto('about:blank');
  await page.setContent(`<!doctype html>
    <html lang="en"><head><title>Local test receiver</title><style>
    body {margin:0; background:#f4f7fb; font: 22px/1.4 system-ui; color:#162b44}
    main {width:min(1120px,90vw); margin:95px auto 0}
    h1 {font-size:36px; letter-spacing:-1px; margin-bottom:8px}
    p {color:#4c637e; margin:0 0 35px}
    section {display:flex; gap:24px}
    article {background:white; border:1px solid #dde6f1; border-radius:14px; padding:30px; flex:1;}
    h2 {color:#075c63; font-size:26px; margin:0 0 20px}
    div {display:grid; grid-template-columns:145px auto; border-top:1px solid #e4eaf1; padding:12px 0;}
    span {color:#576c84} strong {font-weight:550; overflow-wrap:anywhere}
    </style></head><body><main><h1>Local test receiver</h1>
    <p>Captured from the automation worker on this test server.</p><section></section></main></body></html>`);
  await page.locator('section').evaluate((section, captured) => {
    for (const card of captured) {
      const article = document.createElement('article');
      const heading = document.createElement('h2');

      heading.textContent = card.title;
      article.append(heading);
      for (const [label, value] of Object.entries(card.entries)) {
        if (value === undefined) continue;
        const entry = document.createElement('div');
        const key = document.createElement('span');
        const text = document.createElement('strong');

        key.textContent = label;
        text.textContent = value;
        entry.append(key, text);
        article.append(entry);
      }

      section.append(article);
    }
  }, cards);
}
