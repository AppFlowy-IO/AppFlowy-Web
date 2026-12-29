import type { PublishErrorPayload } from '../../deploy/publish-error';

export type { PublishErrorPayload };

declare global {
  interface Window {
    __APPFLOWY_PUBLISH_ERROR__?: PublishErrorPayload;
  }
}

export const getPublishError = (): PublishErrorPayload | undefined => {
  if (typeof window === 'undefined') {
    return undefined;
  }

  return window.__APPFLOWY_PUBLISH_ERROR__;
};
