import { nativeInvitationLink, nativePageLink } from '../native-app-link';

const workspaceId = '3694e181-2717-4b24-8177-e790e3663b1b';
const viewId = '9625afb4-cb98-48d7-89be-5ba304df37ad';
const rowId = 'cfbfe122-8264-4a1e-9b57-58e688dd9900';
const email = 'a+b&c@example.test';

function page(query = '') {
  return nativePageLink({ workspaceId, viewId, email, searchParams: new URLSearchParams(query) });
}

afterEach(() => {
  delete window.__APP_CONFIG__;
});

it('uses the configured API origin even when Web traffic goes through a different session proxy', () => {
  window.__APP_CONFIG__ = { APPFLOWY_BASE_URL: 'https://Cloud.Example.test:8443/cloud/', APPFLOWY_WEB_BFF_ENABLED: 'true' };
  const link = page(`r=${rowId}&server_origin=https://untrusted.test&email=fake&access_token=secret&redirect_to=/x`);

  expect(link).toBe(
    `appflowy-flutter://open-page?workspace_id=${workspaceId}&email=a%2Bb%26c%40example.test` +
    `&server_origin=https%3A%2F%2Fcloud.example.test%3A8443&view_id=${viewId}&row_id=${rowId}`
  );
});

it('sends a block anchor and the browser origin without copying browser credentials or other query parameters', () => {
  const link = new URL(page('blockId=paragraph-1&token=secret')!);

  expect(Object.fromEntries(link.searchParams)).toEqual({
    workspace_id: workspaceId, view_id: viewId, email, server_origin: window.location.origin, block_id: 'paragraph-1',
  });
});

it.each([
  ['http://127.0.0.1:8080', 'http://127.0.0.1:8080'],
  ['http://[::1]:8080/api', 'http://[::1]:8080'],
  ['https://appflowy.com:443', 'https://appflowy.com'],
  ['/cloud', window.location.origin],
])('supports workspace invitations on %s', (configured, origin) => {
  window.__APP_CONFIG__ = { APPFLOWY_BASE_URL: configured };
  const link = new URL(nativeInvitationLink({ workspaceId, email })!);

  expect(link.protocol).toBe('appflowy-flutter:');
  expect(link.host).toBe('invitation-callback');
  expect(Object.fromEntries(link.searchParams)).toEqual({ workspace_id: workspaceId, email, server_origin: origin });
});

it.each(['not a URL', '//other.example', 'ftp://host', 'https://user:pass@host', 'https://host?token=x', 'https://host#x'])(
  'refuses invalid or credential-bearing configuration %s', (configured) => {
    window.__APP_CONFIG__ = { APPFLOWY_BASE_URL: configured };
    expect(page()).toBeUndefined();
    expect(nativeInvitationLink({ workspaceId, email })).toBeUndefined();
  }
);

it('preserves legacy row IDs without allowing them to append query parameters', () => {
  expect(new URL(page('r=legacy-row_07')!).searchParams.get('row_id')).toBe('legacy-row_07');
  expect(page('r=row%26server_origin%3Dother')).toBeUndefined();
});

it('never emits placeholders or interprets a supplied URL as an ID', () => {
  const searchParams = new URLSearchParams();

  expect(nativePageLink({ workspaceId, email, searchParams })).toBeUndefined();
  expect(nativePageLink({ viewId, email, searchParams })).toBeUndefined();
  expect(nativePageLink({ workspaceId, viewId, searchParams })).toBeUndefined();
  expect(nativeInvitationLink({ workspaceId })).toBeUndefined();
  expect(page('r=https://example.test')).toBeUndefined();
  expect(page('blockId=paragraph%26token%3Dx')).not.toContain('block_id');
});
