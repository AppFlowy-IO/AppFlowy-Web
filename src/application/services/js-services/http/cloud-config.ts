import type { AFCloudConfig } from '@/application/services/services.type';
import { getCloudBaseURL } from '@/utils/cloud-base-url';
import { getConfigValue } from '@/utils/runtime-config';

/**
 * Runtime cloud endpoints shared by the authenticated app and lightweight
 * anonymous routes. Keeping this in a dependency-free module prevents public
 * pages from pulling the authenticated provider graph into their entry chunk.
 */
const baseURL = getCloudBaseURL();
const serviceRoot = baseURL.replace(/\/+$/, '');

export const defaultConfig: AFCloudConfig = {
  baseURL,
  gotrueURL: getConfigValue('APPFLOWY_GOTRUE_BASE_URL', `${serviceRoot}/gotrue`),
  wsURL: getConfigValue('APPFLOWY_WS_BASE_URL', `${serviceRoot.replace(/^http/i, 'ws')}/ws/v2`),
};
