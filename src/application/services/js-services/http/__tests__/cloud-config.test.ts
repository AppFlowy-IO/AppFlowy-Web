const mockConfig: Record<string, string> = {};

jest.mock('@/utils/runtime-config', () => ({
  getConfigValue: (key: string, fallback: string) => mockConfig[key] ?? fallback,
}));

it.each([
  [{}, window.location.origin, window.location.origin + '/gotrue', window.location.origin.replace(/^http/, 'ws') + '/ws/v2'],
  [{ APPFLOWY_BASE_URL: 'https://self.example/instance/' }, 'https://self.example/instance/', 'https://self.example/instance/gotrue', 'wss://self.example/instance/ws/v2'],
  [{ APPFLOWY_BASE_URL: 'http://localhost:8000', APPFLOWY_GOTRUE_BASE_URL: 'http://localhost:9999', APPFLOWY_WS_BASE_URL: 'ws://localhost:7777/ws' }, 'http://localhost:8000', 'http://localhost:9999', 'ws://localhost:7777/ws'],
] as const)('resolves credentials only against this deployment (%o)', (config, baseURL, gotrueURL, wsURL) => {
  Object.assign(mockConfig, config);
  try {
    jest.isolateModules(() => {
      expect(jest.requireActual<typeof import('../cloud-config')>('../cloud-config').defaultConfig).toEqual({ baseURL, gotrueURL, wsURL });
    });
  } finally {
    Object.keys(mockConfig).forEach((key) => delete mockConfig[key]);
  }
});
