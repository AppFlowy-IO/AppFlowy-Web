import { createContext, useContext } from 'react';

import type { UpdateFilterParams } from './filter-update';

/**
 * Desktop's `FilterEditorBloc.inMemory`: a flat AND list owned by one surface
 * (the chart row popup). While a store is provided, the filter dispatch hooks
 * write to it instead of the view, so the existing filter chips and editors
 * can edit rules that never reach the document.
 */
export interface DetachedFilterStore {
  /** Adds the field's default rule, like `useAddFilter`, and returns its id. */
  addFilter: (fieldId: string) => string | undefined;
  updateFilter: (params: UpdateFilterParams) => void;
  removeFilter: (filterId: string) => void;
}

/** Apart from `detached-filters`, which `context` cannot import without an import cycle. */
export const DetachedFilterStoreContext = createContext<DetachedFilterStore | null>(null);

export function useDetachedFilterStore() {
  return useContext(DetachedFilterStoreContext);
}
