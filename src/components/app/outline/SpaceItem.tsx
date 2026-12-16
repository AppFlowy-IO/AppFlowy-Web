import { Tooltip } from '@mui/material';
import React, { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { View } from '@/application/types';
import { canReorderWithinParent } from '@/application/view-utils';
import { ReactComponent as PrivateIcon } from '@/assets/icons/lock.svg';
import OutlineIcon from '@/components/_shared/outline/OutlineIcon';
import SpaceIcon from '@/components/_shared/view-icon/SpaceIcon';
import { useCurrentWorkspaceIdOptional } from '@/components/app/app.hooks';
import { useReorderableItem } from '@/components/_shared/reorder/useReorderableItem';
import AnimatedCollapse from '@/components/app/outline/AnimatedCollapse';
import { useReorderableSidebarList } from '@/components/app/outline/reorder/useReorderableSidebarList';
import ViewItem from '@/components/app/outline/ViewItem';
import DropRowLine from '@/components/database/components/drag-and-drop/DropRowLine';
import { cn } from '@/lib/utils';

// Static, so hoisted out of render to avoid re-allocating the style object.
const DROP_LINE_STYLE: React.CSSProperties = { left: 4 };

function SpaceItem({
  view,
  width,
  renderExtra,
  expandIds,
  toggleExpand,
  onClickView,
  onClickSpace,
  loadingViewIds,
  loadedViewIds,
  canReorder,
  dragInstanceId,
  pageTreeScopeId,
}: {
  view: View;
  width: number;
  expandIds: string[];
  toggleExpand: (id: string, isExpand: boolean) => void;
  renderExtra?: ({ hovered, view }: { hovered: boolean; view: View }) => React.ReactNode;
  onClickView?: (viewId: string) => void;
  onClickSpace?: (viewId: string) => void;
  loadingViewIds?: Set<string>;
  loadedViewIds?: Set<string>;
  canReorder?: boolean;
  dragInstanceId?: symbol;
  /** Shared scope for page reparenting in the workspace sidebar. */
  pageTreeScopeId?: symbol;
}) {
  const { t } = useTranslation();
  const [hovered, setHovered] = React.useState<boolean>(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const workspaceId = useCurrentWorkspaceIdOptional();
  const isExpanded = expandIds.includes(view.view_id);
  const isPrivate = view.is_private;

  const { dragState, shouldSuppressClick } = useReorderableItem({
    elementRef: rowRef,
    id: view.view_id,
    dragType: 'space',
    instanceId: dragInstanceId,
    canDrag: Boolean(canReorder),
  });

  // The space's direct children can be reordered within the space.
  const spaceChildren = useMemo(() => view?.children ?? [], [view?.children]);
  const childAncestorIds = useMemo(() => [view.view_id], [view.view_id]);
  const childReorderEnabled = pageTreeScopeId ? spaceChildren.length > 0 : spaceChildren.length > 1;
  const { orderedItems: orderedChildren, instanceId: childDragInstanceId } = useReorderableSidebarList({
    items: spaceChildren,
    parentId: view.view_id,
    workspaceId,
    dragType: 'sidebar-view',
    enabled: childReorderEnabled,
    errorMessage: 'Failed to reorder pages',
  });

  const renderItem = useMemo(() => {
    if (!view) return null;
    const extra = view?.extra;
    const name = view?.name || '';
    const hasChildren = Boolean(view.has_children || view.children?.length);
    const hasHomePage = extra?.has_space_home_page === true;
    const canOpenHomePage = Boolean(hasHomePage && onClickView && !onClickSpace);

    return (
      <div
        ref={rowRef}
        data-testid={`space-${view.view_id}`}
        data-expanded={isExpanded}
        style={{
          width,
        }}
        onClick={() => {
          if (shouldSuppressClick()) return;

          toggleExpand(view.view_id, !isExpanded);
          // Destination pickers select a space without navigating away from the picker.
          if (onClickSpace) {
            onClickSpace(view.view_id);
          } else if (hasHomePage) {
            onClickView?.(view.view_id);
          }
        }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className={cn(
          'relative flex min-h-[30px] w-full cursor-pointer select-none items-center gap-0.5 rounded-[8px] px-1 py-0.5 text-sm hover:bg-fill-content-hover focus:bg-fill-content-hover focus:outline-none',
          dragState.type === 'dragging' && 'opacity-40'
        )}
      >
        <SpaceIcon
          className={'icon mr-1.5 !h-5 !w-5 !min-w-5'}
          bgColor={extra?.space_icon_color}
          value={extra?.space_icon || ''}
          char={extra?.space_icon ? undefined : name.slice(0, 1)}
        />
        <Tooltip title={name} disableInteractive={true}>
          <div className={'flex flex-1 items-center justify-start gap-1 overflow-hidden text-sm'}>
            {canOpenHomePage ? (
              <button
                type='button'
                data-testid='space-name'
                aria-expanded={hasChildren ? isExpanded : undefined}
                className='truncate rounded-100 text-left font-medium focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border-theme-thick'
              >
                {name}
              </button>
            ) : (
              <div data-testid='space-name' className={'truncate font-medium'}>
                {name}
              </div>
            )}

            {hasChildren && (
              <OutlineIcon
                level={0}
                label={t('sideBar.spacePages', { name })}
                isExpanded={isExpanded}
                setIsExpanded={(expanded) => {
                  if (!shouldSuppressClick()) toggleExpand(view.view_id, expanded);
                }}
              />
            )}
            {isPrivate && (
              <div className={'min-h-5 min-w-5 text-base text-text-primary opacity-80'}>
                <PrivateIcon className='h-5 w-5' />
              </div>
            )}
          </div>
        </Tooltip>
        {renderExtra && renderExtra({ hovered, view })}
      </div>
    );
  }, [
    dragState.type,
    hovered,
    isExpanded,
    isPrivate,
    onClickSpace,
    onClickView,
    renderExtra,
    shouldSuppressClick,
    t,
    toggleExpand,
    view,
    width,
  ]);

  // Gate the open animation on actual child presence (not a loading flag) so the
  // Collapse opens against real content and animates on the first expand.
  const childrenPresent = orderedChildren.length > 0;
  const orderedChildIds = useMemo(() => orderedChildren.map((child) => child.view_id), [orderedChildren]);

  const renderChildren = useMemo(() => {
    // No loading shimmer here: a fixed-height placeholder spikes then collapses
    // (a visible flicker). The content just slides in via AnimatedCollapse once
    // it's ready.
    return (
      <AnimatedCollapse expanded={isExpanded && childrenPresent}>
        <div className={'flex flex-col'}>
          {orderedChildren.map((child) => (
            <ViewItem
              key={child.view_id}
              view={child}
              width={width}
              renderExtra={renderExtra}
              expandIds={expandIds}
              toggleExpand={toggleExpand}
              onClickView={onClickView}
              parentView={view}
              loadingViewIds={loadingViewIds}
              loadedViewIds={loadedViewIds}
              reorderChildren
              reorderInstanceId={childDragInstanceId}
              canReorder={canReorderWithinParent(child, view)}
              pageTreeScopeId={pageTreeScopeId}
              ancestorIds={childAncestorIds}
              siblingIds={orderedChildIds}
            />
          ))}
        </div>
      </AnimatedCollapse>
    );
  }, [
    onClickView,
    isExpanded,
    childrenPresent,
    orderedChildren,
    childDragInstanceId,
    pageTreeScopeId,
    childAncestorIds,
    orderedChildIds,
    view,
    width,
    renderExtra,
    expandIds,
    toggleExpand,
    loadingViewIds,
    loadedViewIds,
  ]);

  return (
    <div className={'relative flex h-fit w-full flex-col'} data-testid='space-item'>
      <div data-testid='space-expanded' data-expanded={isExpanded} style={{ display: 'none' }} />
      {renderItem}
      {renderChildren}
      {/* Outside the row so a `bottom` edge sits under this space's expanded pages — dropping
          "after this space" lands after its whole subtree, and the line has to say so. */}
      {dragState.type === 'over' ? <DropRowLine edge={dragState.closestEdge} style={DROP_LINE_STYLE} /> : null}
    </div>
  );
}

export default SpaceItem;
