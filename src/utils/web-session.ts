/** Deployment revisions survive workspace cache cleanup and contain no account data. */
export const WEB_POLICY_DATABASE = 'appflowy-web-policy';

/** Strict web deployments keep all GoTrue credentials in the server-side session. */
export function usesWebSession(): boolean {
  return typeof window !== 'undefined' && window.__APP_CONFIG__?.APPFLOWY_WEB_BFF_ENABLED === 'true';
}
