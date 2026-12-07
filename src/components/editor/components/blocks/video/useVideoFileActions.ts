import { useCallback, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { notify } from '@/components/_shared/notify';
import { downloadBlob, fetchFile, openFileUrl } from '@/utils/download';

/** The block owns transfers, so closing an action menu does not cancel them.
 * Replacing the source, changing accounts or unmounting the block does. */
export function useVideoFileActions(source: string, name: string, owner?: string) {
  const { t } = useTranslation();
  const pending = useRef(new Set<AbortController>());

  useLayoutEffect(() => {
    const requests = pending.current;

    return () => {
      requests.forEach((request) => request.abort());
      requests.clear();
    };
  }, [source, owner]);

  return useCallback(
    (action: 'download' | 'open') => {
      if (!source) return;
      const controller = new AbortController();
      const { signal } = controller;

      pending.current.add(controller);
      const transfer = async () => {
        if (action === 'open') return openFileUrl(source, '_blank', name, signal);
        const response = await fetchFile(source, signal);

        if (!response.ok) throw new Error('Download failed');
        const blob = await response.blob();

        if (!signal.aborted) downloadBlob(blob, name);
      };

      void transfer()
        .catch(() => {
          if (!signal.aborted) notify.error(t('web.videoBlock.actionFailed'));
        })
        .finally(() => pending.current.delete(controller));
    },
    [source, name, t]
  );
}
