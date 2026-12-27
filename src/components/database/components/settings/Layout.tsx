import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { creationFailureReason } from '@/application/atomic-creation/refusal';
import { useDatabaseViewId } from '@/application/database-yjs';
import { useDatabaseContext } from '@/application/database-yjs/context';
import { DATABASE_VIEW_LAYOUT_TO_VIEW_LAYOUT } from '@/application/database-yjs/database-view-doc-ops';
import { useUpdateDatabaseLayout } from '@/application/database-yjs/dispatch';
import { DatabaseViewLayout, ViewLayout } from '@/application/types';
import { ReactComponent as LayoutIcon } from '@/assets/icons/layout.svg';
import { DatabaseViewCreationHint, DatabaseViewProBadge } from '@/components/_shared/DatabaseViewCreationItem';
import { useSubmenuPointerGuard } from '@/components/_shared/hooks/useSubmenuPointerGuard';
import { ViewIcon } from '@/components/_shared/view-icon/ViewIcon';
import { useDashboardCreationGate } from '@/components/app/hooks/useDashboardCreationGate';
import { useDatabaseViewCreation } from '@/components/app/hooks/useDatabaseViewCreation';
import { useServerHostingMode } from '@/components/app/hooks/useServerInfo';
import {
  DropdownMenuItem,
  DropdownMenuItemTick,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu';
import { getErrorMessage } from '@/utils/errors';
import { isProPlanDatabaseViewLayout } from '@/utils/subscription';

interface LayoutOption {
  value: DatabaseViewLayout;
  label: string;
}

function Layout({ currentLayout, children }: { currentLayout: DatabaseViewLayout; children?: ReactNode }) {
  const { t } = useTranslation();

  const [open, setOpen] = useState(false);
  const { contentRef, onTriggerPointerLeave } = useSubmenuPointerGuard();
  const { workspaceId, getSubscriptions, isDashboardWidget } = useDatabaseContext();
  const isSelfHosted = useServerHostingMode() === 'self-hosted';
  const { getAction, checkCreation } = useDatabaseViewCreation({
    workspaceId,
    getSubscriptions,
    enabled: open,
  });
  const viewId = useDatabaseViewId();
  const updateLayout = useUpdateDatabaseLayout(viewId);
  const { available: canCreateDashboard } = useDashboardCreationGate();
  // Dashboards never nest, so a widget's view cannot become one. Like
  // Timeline, an existing dashboard keeps its option in a mobile context:
  // it still reads as one even where creation is unavailable.
  const isDashboard = currentLayout === DatabaseViewLayout.Dashboard;
  const showDashboard = (canCreateDashboard || isDashboard) && !isDashboardWidget;
  const options = useMemo<LayoutOption[]>(
    () => [
      {
        value: DatabaseViewLayout.Grid,
        label: t('grid.menuName'),
      },
      {
        value: DatabaseViewLayout.Board,
        label: t('board.menuName'),
      },
      {
        value: DatabaseViewLayout.Calendar,
        label: t('calendar.menuName'),
      },
      {
        value: DatabaseViewLayout.Timeline,
        label: t('timeline.menuName', { defaultValue: 'Timeline' }),
      },
      ...(isSelfHosted || currentLayout === DatabaseViewLayout.Chart
        ? [
            {
              value: DatabaseViewLayout.Chart,
              label: t('chart.menuName'),
            },
          ]
        : []),
      ...(isSelfHosted || currentLayout === DatabaseViewLayout.Form
        ? [
            {
              value: DatabaseViewLayout.Form,
              label: t('form.menuName'),
            },
          ]
        : []),
      {
        value: DatabaseViewLayout.List,
        label: t('list.menuName'),
      },
      {
        value: DatabaseViewLayout.Gallery,
        label: t('gallery.menuName'),
      },
      {
        value: DatabaseViewLayout.Feed,
        label: t('feed.menuName'),
      },
      ...(showDashboard
        ? [
            {
              value: DatabaseViewLayout.Dashboard,
              label: t('dashboard.menuName', { defaultValue: 'Dashboard' }),
            },
          ]
        : []),
    ],
    [t, currentLayout, showDashboard, isSelfHosted]
  );

  return (
    <DropdownMenuSub open={open} onOpenChange={setOpen}>
      <DropdownMenuSubTrigger
        aria-label={t('grid.settings.layout')}
        data-testid='database-layout-settings-trigger'
        onPointerLeave={onTriggerPointerLeave}
      >
        {currentLayout === DatabaseViewLayout.Gallery ? (
          <ViewIcon layout={ViewLayout.Gallery} size='small' />
        ) : (
          <LayoutIcon aria-hidden='true' />
        )}
        <span>{t('grid.settings.layout')}</span>
        <span className='ml-auto text-xs text-text-tertiary'>
          {options.find((option) => option.value === currentLayout)?.label}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent ref={contentRef} className={'appflowy-scroller w-[240px] overflow-y-auto'}>
          {options.map((option) => {
            const layout = DATABASE_VIEW_LAYOUT_TO_VIEW_LAYOUT[option.value];
            const selected = currentLayout === option.value;
            // An existing layout stays readable after a downgrade.
            const checkPlan = !selected && isProPlanDatabaseViewLayout(layout);
            const action = checkPlan ? getAction(layout) : undefined;

            return (
              <DatabaseViewCreationHint key={option.value} enabled={checkPlan} reason={action?.reason}>
                <DropdownMenuItem
                  className={'w-full'}
                  data-testid={`database-layout-option-${option.value}`}
                  disabled={action !== undefined && action.type !== 'create'}
                  onSelect={async () => {
                    if (selected || (checkPlan && !checkCreation(layout))) return;
                    try {
                      await updateLayout(option.value);
                    } catch (error) {
                      toast.error(getErrorMessage(creationFailureReason(error), 'Failed to change view layout'));
                    }
                  }}
                >
                  {currentLayout === DatabaseViewLayout.Gallery && <ViewIcon layout={layout} size='small' />}
                  <span>{option.label}</span>
                  {layout === ViewLayout.Dashboard && action?.requiresPro && <DatabaseViewProBadge />}
                  {selected && <DropdownMenuItemTick />}
                </DropdownMenuItem>
              </DatabaseViewCreationHint>
            );
          })}
          {children}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );
}

export default Layout;
