import { resolveConfigValue, type RuntimeConfig } from '../runtime-config-value';

const cloud = 'https://cloud.example.test';
const mockVerify = jest.fn<Promise<boolean>, [string, string, string, boolean]>();
const mockMount = jest.fn();

jest.mock('@/utils/runtime-config', () => ({
  configuredCloudURL: () => cloud,
  getConfigValue: () => window.__APP_CONFIG__?.APPFLOWY_WEB_POLICY_KEYS,
}));

jest.mock('../web-policy', () => ({ selectWebSession: mockVerify }));
jest.mock('../../mount-app', () => {
  mockMount(window.__APP_CONFIG__);

  return {};
});

async function start(config: RuntimeConfig) {
  window.__APP_CONFIG__ = config;
  document.body.innerHTML = '<div id="root"></div>';
  await import('../../main');
  await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => {
  jest.resetModules();
  jest.resetAllMocks();
  delete window.__APP_CONFIG__;
  localStorage.clear();
});

it('skips discovery completely on an unconfigured installation', async () => {
  await start({ APPFLOWY_BASE_URL: cloud });
  expect(mockVerify).not.toHaveBeenCalled();
  expect(mockMount).toHaveBeenCalledWith({ APPFLOWY_BASE_URL: cloud });
});

it('loads Web clients with the verified API, auth and WebSocket configuration', async () => {
  mockVerify.mockResolvedValue(true);
  await start({ APPFLOWY_WEB_POLICY_KEYS: 'pins' });
  expect(mockVerify).toHaveBeenCalledWith('pins', cloud, location.origin, false);
  const [config] = mockMount.mock.calls[0] as [RuntimeConfig];
  const base = location.origin + '/_af';

  expect(config.APPFLOWY_BASE_URL).toBe(cloud);
  expect(resolveConfigValue('APPFLOWY_BASE_URL', '', config, {})).toBe(base);
  expect(resolveConfigValue('APPFLOWY_GOTRUE_BASE_URL', '', config, {})).toBe(base + '/auth');
  expect(resolveConfigValue('APPFLOWY_WS_BASE_URL', '', config, {})).toBe(base.replace(/^http/, 'ws') + '/ws/v2');
});

it('keeps explicit server sessions on installations without automatic discovery', async () => {
  await start({ APPFLOWY_BASE_URL: cloud, APPFLOWY_WEB_BFF_ENABLED: 'true' });
  expect(mockVerify).not.toHaveBeenCalled();
  expect(mockMount).toHaveBeenCalledWith({ APPFLOWY_BASE_URL: cloud, APPFLOWY_WEB_BFF_ENABLED: 'true' });
});

it('withholds startup on verification failure and preserves credentials and the explicit session floor', async () => {
  localStorage.setItem('token', 'existing');
  mockVerify.mockRejectedValue(new Error('offline'));
  await start({ APPFLOWY_BASE_URL: cloud, APPFLOWY_WEB_BFF_ENABLED: 'true', APPFLOWY_WEB_POLICY_KEYS: 'pins' });
  expect(mockVerify).toHaveBeenCalledWith('pins', cloud, location.origin, true);
  expect(mockMount).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('Reload');
  expect(localStorage.getItem('token')).toBe('existing');
});
