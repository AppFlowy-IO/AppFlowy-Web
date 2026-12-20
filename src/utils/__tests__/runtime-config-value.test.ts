import { resolveConfigValue } from '../runtime-config-value';

const BUILD = { APPFLOWY_BASE_URL: 'https://build.example.com', APPFLOWY_MCP_BASE_URL: 'http://localhost:8002' };

describe('resolveConfigValue', () => {
  it('routes hosted sessions to the same origin even with explicit external build and runtime settings', () => {
    const runtime = {
      ...BUILD,
      APPFLOWY_WEB_BFF_ENABLED: 'true',
      APPFLOWY_WS_BASE_URL: 'wss://cloud.example/ws/v2',
      APPFLOWY_GOTRUE_BASE_URL: 'https://cloud.example/gotrue',
    };
    const base = window.location.origin + '/_af';

    expect(resolveConfigValue('APPFLOWY_BASE_URL', '', runtime, BUILD)).toBe(base);
    expect(resolveConfigValue('APPFLOWY_GOTRUE_BASE_URL', '', runtime, BUILD)).toBe(base + '/auth');
    expect(resolveConfigValue('APPFLOWY_WS_BASE_URL', '', runtime, BUILD)).toBe(base.replace(/^http/, 'ws') + '/ws/v2');
    expect(resolveConfigValue('APPFLOWY_MCP_BASE_URL', '', runtime, BUILD)).toBe('');
  });

  it('prefers the injected runtime value, then the build, then the default', () => {
    expect(
      resolveConfigValue('APPFLOWY_BASE_URL', 'fallback', { APPFLOWY_BASE_URL: 'https://runtime.example.com' }, BUILD)
    ).toBe('https://runtime.example.com');
    expect(resolveConfigValue('APPFLOWY_BASE_URL', 'fallback', undefined, BUILD)).toBe('https://build.example.com');
    expect(resolveConfigValue('APPFLOWY_WS_BASE_URL', 'fallback', {}, BUILD)).toBe('fallback');
  });

  it.each(['APPFLOWY_GOTRUE_BASE_URL', 'APPFLOWY_WS_BASE_URL'] as const)(
    'uses the runtime deployment for an omitted %s instead of a baked credential endpoint', (key) => {
      const build = { ...BUILD, [key]: 'https://other.example.test/service' };
      const runtime = { APPFLOWY_BASE_URL: 'https://self.example.test' };

      expect(resolveConfigValue(key, 'runtime-default', runtime, build)).toBe('runtime-default');
      expect(resolveConfigValue(key, 'runtime-default', { ...runtime, [key]: 'custom' }, build)).toBe('custom');
    }
  );

  it('keeps an MCP override the deployment left empty, instead of one baked into the build', () => {
    // The Docker entrypoints inject an unset APPFLOWY_MCP_BASE_URL as '': use server-info, not a dev .env.
    expect(resolveConfigValue('APPFLOWY_MCP_BASE_URL', '', { APPFLOWY_MCP_BASE_URL: '' }, BUILD)).toBe('');
  });

  it('uses the build value for an MCP override the runtime config leaves out', () => {
    // Playwright and Vercel inject no key when it is unset, and `pnpm dev` injects nothing.
    expect(resolveConfigValue('APPFLOWY_MCP_BASE_URL', '', { APPFLOWY_BASE_URL: 'https://a' }, BUILD)).toBe(
      'http://localhost:8002'
    );
    expect(resolveConfigValue('APPFLOWY_MCP_BASE_URL', '', undefined, BUILD)).toBe('http://localhost:8002');
  });

  it('falls back to the build for an unsubstituted template or an empty required key', () => {
    expect(
      resolveConfigValue('APPFLOWY_MCP_BASE_URL', '', { APPFLOWY_MCP_BASE_URL: '${APPFLOWY_MCP_BASE_URL}' }, BUILD)
    ).toBe('http://localhost:8002');
    expect(resolveConfigValue('APPFLOWY_BASE_URL', 'fallback', { APPFLOWY_BASE_URL: '' }, BUILD)).toBe(
      'https://build.example.com'
    );
  });
});
