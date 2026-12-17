import { executeAPIRequest, executeAPIVoidRequest, getAxios } from './core';

export interface UnsplashPhoto {
  id: string;
  full: string;
  thumb: string;
  alt: string | null;
  author: string;
  username: string;
  download_id: string;
}

// Results contain short-lived selection IDs bound to the current user.
const requestOptions = { timeout: 15_000, skipResponseCache: true, skipTransportRetry: true };

export function getUnsplashPhotos(query: string, signal: AbortSignal): Promise<UnsplashPhoto[]> {
  return executeAPIRequest<UnsplashPhoto[]>(
    () => getAxios()?.post('/api/integrations/unsplash/photos', { query: query.trim() }, { ...requestOptions, signal }),
    { suppressResponseDataLogging: true }
  );
}

export function trackUnsplashDownload(downloadId: string): Promise<void> {
  // A best-effort notification must never start login recovery after insertion.
  return executeAPIVoidRequest(() =>
    getAxios()?.post('/api/integrations/unsplash/download', { download_id: downloadId }, {
      ...requestOptions,
      skipAuthRefresh: true,
    })
  );
}
