export type PublishErrorCode =
  | 'NO_DEFAULT_PAGE'
  | 'PUBLISH_VIEW_LOOKUP_FAILED'
  | 'FETCH_ERROR'
  | 'UNKNOWN_FALLBACK';

/** Public landing-page fields. Keep the upstream response and exceptions on the server. */
export type PublishErrorPayload = {
  code: PublishErrorCode;
  message: string;
  namespace?: string;
  publishName?: string;
};
