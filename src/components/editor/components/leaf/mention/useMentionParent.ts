import type { View } from '@/application/types';
import { isDatabaseContainer, isDatabaseLayout } from '@/application/view-utils';
import { useEditorContext } from '@/components/editor/EditorContext';

import { usePageReferenceMetadata } from './usePageReferenceMetadata';

// The tab remains the navigation and icon target. Only a readable database
// container can replace its label. Embedded views keep their own names.
export function useMentionParent(view: View | null) {
  const { loadViewMeta, eventEmitter, workspaceId } = useEditorContext();
  const tab = view && isDatabaseLayout(view.layout) && !isDatabaseContainer(view);
  const id = view?.parent_view_id;
  const parentId = tab && id && id !== workspaceId && id !== view?.view_id ? id : '';
  const { view: parent } = usePageReferenceMetadata({
    pageId: parentId,
    loadViewMeta,
    eventEmitter,
    metadataOnly: true,
  });
  const direct = parent && parent.view_id === parentId ? parent : undefined;
  const container = tab && direct && isDatabaseContainer(direct) ? direct : undefined;

  // A tab's parent is already tracked here, even after access is revoked.
  // Only fetch the next breadcrumb level when the card actually opens.
  const locationId = (tab ? container : view)?.parent_view_id;

  return { container, locationId, location: container ? undefined : direct };
}
