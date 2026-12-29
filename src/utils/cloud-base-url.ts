import { getConfigValue } from '@/utils/runtime-config';

export function getCloudBaseURL(): string {
  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  return getConfigValue('APPFLOWY_BASE_URL', origin);
}
