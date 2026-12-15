import { configuredCloudURL, getConfigValue } from '@/utils/runtime-config';
import { usesWebSession } from '@/utils/web-session';
import './styles/global.css';

// Cloud URLs and session state are captured during module initialization. Keep the
// entire authenticated application graph behind the policy check, including SSR routes.
async function start() {
  const keys = getConfigValue('APPFLOWY_WEB_POLICY_KEYS', '');

  if (keys) {
    try {
      const { selectWebSession } = await import('./utils/web-policy');
      const enabled = await selectWebSession(keys, configuredCloudURL(), location.origin, usesWebSession());

      if (enabled) {
        window.__APP_CONFIG__ = { ...window.__APP_CONFIG__, APPFLOWY_WEB_BFF_ENABLED: 'true' };
      }
    } catch {
      const root = document.getElementById('root')!;

      root.setAttribute('role', 'alert');
      root.textContent = 'AppFlowy could not verify this server’s sign-in policy. Reload to try again.';

      return;
    }
  }

  await import('./mount-app');
}

void start();
