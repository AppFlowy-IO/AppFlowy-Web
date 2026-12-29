import { useEffect, useState } from 'react';

import { useAuthenticatedUserIdOptional } from '@/components/main/app.hooks';
import { fetchFile } from '@/utils/download';
import { isAppFlowyAuthenticatedFileUrl, isLocalFilePath } from '@/utils/file-storage-url';

/** Only source/account changes or explicit Retry acquire a new playback resource. */
export function useVideoSource(source: string, attempt: number) {
  const userId = useAuthenticatedUserIdOptional();
  const protectedFile = isAppFlowyAuthenticatedFileUrl(source);
  const owner = protectedFile ? userId : undefined;
  const local = isLocalFilePath(source);
  const [resolved, setResolved] = useState<{
    source: string;
    owner?: string;
    attempt: number;
    url: string;
    error: boolean;
  }>();

  useEffect(() => {
    if (!source || !protectedFile || local) return;
    const controller = new AbortController();
    let blobUrl: string | undefined;
    const timeout = setTimeout(() => {
      controller.abort();
      setResolved({ source, owner, attempt, url: '', error: true });
    }, 30_000);

    void fetchFile(source, controller.signal)
      .then(async (response) => {
        if (!response.ok) throw new Error('Video unavailable');
        const blob = await response.blob();

        if (controller.signal.aborted) return;
        blobUrl = URL.createObjectURL(blob);
        setResolved({ source, owner, attempt, url: blobUrl, error: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResolved({ source, owner, attempt, url: '', error: true });
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [source, owner, attempt, protectedFile, local]);

  if (local) return { url: '', error: true };
  if (!protectedFile) return { url: source, error: false };
  return resolved?.source === source && resolved.owner === owner && resolved.attempt === attempt
    ? resolved
    : { url: '', error: false };
}
