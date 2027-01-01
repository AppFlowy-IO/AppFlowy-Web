import { useCallback, useMemo } from 'react';

import { View } from '@/application/types';
import AddPageActions from '@/components/app/view-actions/AddPageActions';
import MorePageActions from '@/components/app/view-actions/MorePageActions';
import MoreSpaceActions from '@/components/app/view-actions/MoreSpaceActions';
import { useSpaceActionPermissions } from '@/components/app/view-actions/useSpaceActionPermissions';
import { useViewActionPermissions } from '@/components/app/view-actions/useViewActionPermissions';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';

import type { ComponentProps, ReactNode } from 'react';

function PermissionLoadingItem({ testId }: { testId: string }) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuItem data-testid={testId} disabled>
        <Progress variant='primary' />
      </DropdownMenuItem>
    </DropdownMenuGroup>
  );
}

function ViewActionsPopover({
  popoverType,
  view,
  children,
  open,
  onOpenChange,
  onImportClick,
  viewActionPermissions,
}: {
  view?: View;
  popoverType?: {
    category: 'space' | 'page';
    type: 'more' | 'add';
  };
  children: ReactNode;
  // Forwarded to AddPageActions. The dialog itself must live in a persistent
  // ancestor (e.g. Outline) since this popover is unmounted as soon as the
  // dropdown closes.
  onImportClick?: (view: View) => void;
  // A row that already resolves canonical permissions can share that result.
  viewActionPermissions?: Pick<
    ReturnType<typeof useViewActionPermissions>,
    'canCreateViewActions' | 'canManageViewActions' | 'hasLoadedViewActionPermissions' | 'isLoadingViewActionPermissions'
  >;
} & ComponentProps<typeof DropdownMenu>) {
  const ownViewActionPermissions = useViewActionPermissions(
    view,
    Boolean(open && popoverType && !viewActionPermissions)
  );
  const { canCreateViewActions, canManageViewActions, hasLoadedViewActionPermissions, isLoadingViewActionPermissions } =
    viewActionPermissions ?? ownViewActionPermissions;
  const shouldLoadSpaceActionPermissions = Boolean(
    open && popoverType?.category === 'space' && popoverType.type === 'more'
  );
  const { canOpenManageSpace, hasLoadedSpaceActionPermissions, isLoadingSpaceActionPermissions } =
    useSpaceActionPermissions(view, shouldLoadSpaceActionPermissions);
  const isResolvingViewActionPermissions =
    isLoadingViewActionPermissions ||
    !hasLoadedViewActionPermissions ||
    isLoadingSpaceActionPermissions ||
    !hasLoadedSpaceActionPermissions;

  const onClose = useCallback(() => {
    onOpenChange?.(false);
  }, [onOpenChange]);

  const popoverContent = useMemo(() => {
    if (!popoverType || !view) return null;

    if (popoverType.type === 'add') {
      if (isResolvingViewActionPermissions) {
        return <PermissionLoadingItem testId='add-page-permission-loading' />;
      }

      if (!canCreateViewActions) return null;

      return <AddPageActions view={view} onImportClick={onImportClick} onClose={onClose} />;
    }

    if (popoverType.category === 'space') {
      return (
        <MoreSpaceActions
          onClose={onClose}
          view={view}
          canManageActions={canManageViewActions}
          canOpenManageActions={canOpenManageSpace}
          isLoadingActions={isResolvingViewActionPermissions}
        />
      );
    } else {
      return (
        <MorePageActions
          view={view}
          onClose={onClose}
          canDuplicateActions={canCreateViewActions}
          canEditActions={canCreateViewActions}
          canManageActions={canManageViewActions}
          isLoadingActions={isResolvingViewActionPermissions}
        />
      );
    }
  }, [
    canCreateViewActions,
    canOpenManageSpace,
    canManageViewActions,
    isResolvingViewActionPermissions,
    onClose,
    popoverType,
    view,
    onImportClick,
  ]);

  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      {/* Radix can constrain the full menu to the space measured for the single loading row. */}
      <DropdownMenuContent
        key={isResolvingViewActionPermissions ? 'loading' : 'ready'}
        data-testid='view-actions-popover'
        align={'start'}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
        }}
      >
        {popoverContent}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export default ViewActionsPopover;
