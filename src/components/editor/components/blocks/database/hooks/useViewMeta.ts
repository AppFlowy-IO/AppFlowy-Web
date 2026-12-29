import { useCallback, useEffect, useRef, useState } from 'react';

import { LoadViewMeta, View } from '@/application/types';
import { Log } from '@/utils/log';

interface UseViewMetaProps {
  viewId: string;
  loadViewMeta?: LoadViewMeta;
  includeChildren?: boolean;
  /**
   * If true, meta loading errors won't set notFound state.
   * Used for embedded databases where block data is sufficient.
   */
  ignoreMetaErrors?: boolean;
  onNotFound?: () => void;
}

interface UseViewMetaResult {
  databaseName: string;
  loadViewMeta: (id: string, callback?: (meta: View | null) => void) => Promise<View | null>;
  viewMeta: View | null;
}

/**
 * Hook for loading view metadata.
 *
 * Handles:
 * - Loading view meta with retry logic
 * - Extracting database name from meta
 * - Error handling based on database type
 */
export function useViewMeta({
  viewId,
  loadViewMeta: loadViewMetaFn,
  includeChildren = false,
  ignoreMetaErrors = false,
  onNotFound,
}: UseViewMetaProps): UseViewMetaResult {
  const [loaded, setLoaded] = useState<{ reader: LoadViewMeta; view: View } | null>(null);
  const onNotFoundRef = useRef(onNotFound);

  onNotFoundRef.current = onNotFound;

  const loadWithRetry = useCallback(
    async (id: string, callback?: (meta: View | null) => void): Promise<View | null> => {
      if (!loadViewMetaFn) return null;

      const retries = 3;

      for (let attempt = 1; attempt <= retries; attempt++) {
        try {
          // The outline may hold only a child hint. Legacy blocks need the direct Folder response.
          const result = includeChildren && id === viewId
            ? await loadViewMetaFn(id, callback, { authoritative: true, metadataOnly: false })
            : await loadViewMetaFn(id, callback);

          if (result) return result;
        } catch (error) {
          if (attempt === retries) {
            throw error;
          }

          await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
        }
      }

      return null;
    },
    [loadViewMetaFn, includeChildren, viewId]
  );
  const currentReader = useRef(loadWithRetry);

  currentReader.current = loadWithRetry;

  const loadViewMeta = useCallback(
    async (id: string, callback?: (meta: View | null) => void): Promise<View | null> => {
      try {
        const meta = await loadWithRetry(id, callback);

        if (meta) {
          if (id === viewId && currentReader.current === loadWithRetry && (!includeChildren || meta.view_id === id)) {
            setLoaded({ reader: loadWithRetry, view: meta });
          }

          return meta;
        }

        // For embedded databases, return null instead of rejecting
        if (ignoreMetaErrors) {
          return null;
        }

        return Promise.reject(new Error('View not found'));
      } catch (error) {
        Log.debug('[useViewMeta] Meta load failed', { id, error, ignoreMetaErrors });

        if (ignoreMetaErrors) {
          return null;
        }

        onNotFoundRef.current?.();
        throw error;
      }
    },
    [loadWithRetry, ignoreMetaErrors, viewId, includeChildren]
  );

  // Initial load
  useEffect(() => {
    if (!viewId) return;

    const reload = () => void loadViewMeta(viewId).catch((error) => {
      console.error('[useViewMeta] Initial load failed', { viewId, error });
    });

    reload();
    if (!includeChildren) return;
    window.addEventListener('online', reload);
    return () => window.removeEventListener('online', reload);
  }, [viewId, loadViewMeta, includeChildren]);

  const viewMeta = loaded?.reader === loadWithRetry ? loaded.view : null;

  return {
    databaseName: viewMeta?.name ?? '',
    loadViewMeta,
    viewMeta,
  };
}
