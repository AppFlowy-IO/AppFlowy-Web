import { useEffect, useMemo, useRef, useState } from 'react';

import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { acquireDisplaySizeImage, DisplaySizeImageHandle } from '@/utils/display-size-image-cache';
import { isAppFlowyAuthenticatedFileUrl } from '@/utils/file-storage-url';

export interface GalleryPhoto {
  src: string;
  thumb: string;
  /** Sizes the image host can produce. An uploaded file has only its original. */
  responsive?: string;
}

/** A transparent pixel that keeps the place of a photo that is still loading. */
export const LOADING_PHOTO = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

const ORIGINAL_SIZE = { width: null, height: null };

/**
 * The gallery's viewers write plain `<img>` elements, which the server refuses
 * for private uploads. Loads those with the session, through the cache that database
 * covers use, and each on its own so a slow photo does not hold back the rest.
 */
export function useDisplayPhotos(photos: GalleryPhoto[]): GalleryPhoto[] {
  const owner = useAuthenticatedUserIdOptional();
  const handles = useRef(new Map<string, DisplaySizeImageHandle>());
  const [urls, setUrls] = useState<Readonly<Record<string, string>>>({});
  // Without a session there is nothing to add to the browser's own request. With
  // one, the account is part of the key: another account never gets its photos.
  const keys = useMemo(
    () =>
      photos.map(({ src }) => (owner && isAppFlowyAuthenticatedFileUrl(src) ? JSON.stringify([owner, src]) : undefined)),
    [owner, photos]
  );

  useEffect(() => {
    const held = handles.current;

    keys.forEach((key, index) => {
      if (!key || held.has(key)) return;
      const { src } = photos[index];
      const handle = acquireDisplaySizeImage(src, ORIGINAL_SIZE, 'contain');

      held.set(key, handle);
      void handle.url.then((url) => {
        // A photo that has left the list was released, and its URL with it.
        if (held.get(key) === handle) setUrls((current) => ({ ...current, [key]: url ?? src }));
      });
    });

    const retained = new Set(keys);
    const removed: string[] = [];

    held.forEach((handle, key) => {
      if (retained.has(key)) return;
      handle.release();
      held.delete(key);
      removed.push(key);
    });

    // Removing an entire gallery should copy the URL cache only once.
    if (removed.length) {
      setUrls((current) => {
        const next = { ...current };

        for (const key of removed) delete next[key];
        return next;
      });
    }
  }, [keys, photos]);

  useEffect(() => {
    const held = handles.current;

    return () => {
      held.forEach((handle) => handle.release());
      held.clear();
    };
  }, []);

  return useMemo(
    () =>
      photos.map((photo, index) => {
        const key = keys[index];

        if (!key) return photo;
        const url = urls[key] ?? LOADING_PHOTO;

        return { src: url, thumb: url };
      }),
    [keys, photos, urls]
  );
}
