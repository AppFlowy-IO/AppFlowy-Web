import { useEffect, useState } from 'react';

import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { isAppFlowyAuthenticatedFileUrl, isLocalFilePath } from '@/utils/file-storage-url';

import { retainAudioFile } from './audio-file-cache';

type Resolved = { source: string; owner?: string; attempt: number; url: string; error: boolean };

/**
 * The native player cannot send AppFlowy credentials, so protected audio plays
 * from a blob URL. Its bytes download only once playback is `requested`, and
 * are shared with AI actions and Download through the file cache. Public links
 * stream natively with HTTP ranges. Each Retry `attempt` downloads again.
 */
export function useAudioSource(source: string, attempt: number, requested: boolean) {
  const userId = useAuthenticatedUserIdOptional();
  const protectedFile = isAppFlowyAuthenticatedFileUrl(source);
  const owner = protectedFile ? userId : undefined;
  const local = isLocalFilePath(source);
  const managed = !!source && protectedFile && !local;
  const [resolved, setResolved] = useState<Resolved>();

  useEffect(() => {
    if (!managed) return;
    // Holding the file without loading it keeps bytes another consumer
    // downloads for this player's first Play.
    const file = retainAudioFile(source, owner);

    if (!requested) return () => file.release();
    const controller = new AbortController();
    let blobUrl: string | undefined;

    file
      .load(controller.signal, { fresh: attempt > 0 })
      .then((blob) => {
        if (controller.signal.aborted) return;
        blobUrl = URL.createObjectURL(blob);
        setResolved({ source, owner, attempt, url: blobUrl, error: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResolved({ source, owner, attempt, url: '', error: true });
      });
    return () => {
      controller.abort();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      file.release();
    };
  }, [managed, source, owner, requested, attempt]);

  if (local) return { url: '', error: true, loading: false };
  if (!protectedFile) return { url: source, error: false, loading: false };
  const current =
    resolved?.source === source && resolved.owner === owner && resolved.attempt === attempt ? resolved : undefined;

  return current
    ? { url: current.url, error: current.error, loading: false }
    : { url: '', error: false, loading: requested };
}
