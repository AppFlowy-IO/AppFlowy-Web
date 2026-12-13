import { useCallback, useState } from 'react';

import type { PagePreviewOptions } from '@/components/app/contexts/AppNavigationContext';

export type SetPanelSearch = (update: (previous: URLSearchParams) => URLSearchParams) => void;

function citedSearch(options?: PagePreviewOptions) {
  return new URLSearchParams(options?.rowId ? { r: options.rowId } : undefined);
}

/**
 * The tab and row of a database in the side panel, whose URL belongs to the page beside it.
 * Opening a source passes new options, so choosing the same citation again returns to what it cites.
 */
export function usePanelSearch(options?: PagePreviewOptions): [URLSearchParams, SetPanelSearch] {
  const [opened, setOpened] = useState(() => ({ options, search: citedSearch(options) }));
  const current = opened.options === options ? opened : { options, search: citedSearch(options) };

  if (current !== opened) setOpened(current);

  const setSearch = useCallback<SetPanelSearch>((update) => {
    setOpened((previous) => ({ ...previous, search: update(new URLSearchParams(previous.search)) }));
  }, []);

  return [current.search, setSearch];
}
