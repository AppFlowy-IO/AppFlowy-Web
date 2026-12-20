import type publicBuildSettings from '../config/public-build-settings.json';

/** Same keys for the browser build and Docker's window.__APP_CONFIG__. */
export type RuntimeConfig = Partial<Record<keyof typeof publicBuildSettings | 'APPFLOWY_WEB_BFF_ENABLED', string>>;

/**
 * Keys a deployment may leave empty on purpose. The Docker entrypoints inject
 * the four URL keys, an unset one as '', and for these '' means "not set
 * here": a value baked into the build must not win over it. The entrypoints refuse to start
 * with the other URL keys empty and never inject the Google Drive picker
 * keys, so an empty value of any other key falls back as before.
 */
const OPTIONAL_KEYS: ReadonlySet<keyof RuntimeConfig> = new Set(['APPFLOWY_MCP_BASE_URL']);

/**
 * The value of `key`: the injected runtime config, else the build-time env,
 * else `defaultValue`. An optional key the runtime config carries, even
 * empty, never falls back to the build. Without `import.meta`, so Jest can
 * test it (Jest replaces `runtime-config.ts` with a mock).
 */
export function resolveConfigValue(
  key: keyof RuntimeConfig,
  defaultValue: string,
  runtimeConfig: RuntimeConfig | undefined,
  buildEnv: RuntimeConfig
): string {
  if (runtimeConfig?.APPFLOWY_WEB_BFF_ENABLED === 'true' && typeof window !== 'undefined') {
    const base = window.location.origin + '/_af';

    if (key === 'APPFLOWY_BASE_URL') return base;
    if (key === 'APPFLOWY_GOTRUE_BASE_URL') return base + '/auth';
    if (key === 'APPFLOWY_WS_BASE_URL') return base.replace(/^http/, 'ws') + '/ws/v2';
    if (key === 'APPFLOWY_MCP_BASE_URL') return '';
  }

  const runtimeValue = runtimeConfig?.[key];

  // An entrypoint that did not substitute its template leaves `${KEY}` behind.
  if (typeof runtimeValue === 'string' && !runtimeValue.startsWith('${')) {
    if (runtimeValue) return runtimeValue;
    if (OPTIONAL_KEYS.has(key)) return defaultValue;
  }

  // A runtime Cloud override chooses the deployment. Avoid falling back to
  // credentials endpoints baked for a different Cloud into the static build.
  if ((key === 'APPFLOWY_GOTRUE_BASE_URL' || key === 'APPFLOWY_WS_BASE_URL') &&
      runtimeConfig?.APPFLOWY_BASE_URL && !runtimeConfig.APPFLOWY_BASE_URL.startsWith('${')) {
    return defaultValue;
  }

  const envValue = buildEnv[key];

  return typeof envValue === 'string' && envValue ? envValue : defaultValue;
}
