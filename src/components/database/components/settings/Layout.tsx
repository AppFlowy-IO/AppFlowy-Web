import { type ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

import { useDatabaseViewId } from '@/application/database-yjs';
import { useDatabaseContext } from '@/application/database-yjs/context';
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
  icon: ViewLayout;
  label: string;
  disabledReason?: string;
}

function Layout({ currentLayout, children }: { currentLayout: DatabaseViewLayout; children?: ReactNode }) {
  const { t } = useTranslation();

  const [open, setOpen] = useState(false);
  const { contentRef, onTriggerPointerLeave } = useSubmenuPointerGuard();
  const { workspaceId, getSubscriptions, isDashboardWidget } = useDatabaseContext();
  const isSelfHosted = useServerHostingMode() === 'self-hosted';
  const { getAction } = useDatabaseViewCreation({
    workspaceId,
    getSubscriptions,
    enabled: open,
  });
  // Switching to Timeline or Dashboard makes a view of that layout, so the
  // workspace plan gates it as it gates creating one.
  const isRefusedLayout = (option: LayoutOption) =>
    option.value !== currentLayout && isProPlanDatabaseViewLayout(option.icon) && getAction(option.icon).type !== 'create';
  const timelineAction = getAction(ViewLayout.Timeline);
  const dashboardAction = getAction(ViewLayout.Dashboard);
  const timelineDisabledReason = timelineAction.type === 'create' ? undefined : timelineAction.reason;
  const dashboardDisabledReason = dashboardAction.type === 'create' ? undefined : dashboardAction.reason;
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
        icon: ViewLayout.Grid,
        label: t('grid.menuName'),
      },
      {
        value: DatabaseViewLayout.Board,
        icon: ViewLayout.Board,
        label: t('board.menuName'),
      },
      {
        value: DatabaseViewLayout.Calendar,
        icon: ViewLayout.Calendar,
        label: t('calendar.menuName'),
      },
      {
        value: DatabaseViewLayout.Timeline,
        icon: ViewLayout.Timeline,
        label: t('timeline.menuName', { defaultValue: 'Timeline' }),
        disabledReason: currentLayout === DatabaseViewLayout.Timeline ? undefined : timelineDisabledReason,
      },
      ...(isSelfHosted || currentLayout === DatabaseViewLayout.Chart
        ? [
            {
              value: DatabaseViewLayout.Chart,
              icon: ViewLayout.Chart,
              label: t('chart.menuName'),
            },
          ]
        : []),
      ...(isSelfHosted || currentLayout === DatabaseViewLayout.Form
        ? [
            {
              value: DatabaseViewLayout.Form,
              icon: ViewLayout.Form,
              label: t('form.menuName'),
            },
          ]
        : []),
      {
        value: DatabaseViewLayout.List,
        icon: ViewLayout.List,
        label: t('list.menuName'),
      },
      {
        value: DatabaseViewLayout.Gallery,
        icon: ViewLayout.Gallery,
        label: t('gallery.menuName'),
      },
      {
        value: DatabaseViewLayout.Feed,
        icon: ViewLayout.Feed,
        label: t('feed.menuName'),
      },
      ...(showDashboard
        ? [
            {
              value: DatabaseViewLayout.Dashboard,
              icon: ViewLayout.Dashboard,
              label: t('dashboard.menuName', { defaultValue: 'Dashboard' }),
              disabledReason: currentLayout === DatabaseViewLayout.Dashboard ? undefined : dashboardDisabledReason,
            },
          ]
        : []),
    ],
    [t, currentLayout, showDashboard, isSelfHosted, timelineDisabledReason, dashboardDisabledReason]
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
            const item = (
              <DropdownMenuItem
                key={option.value}
                className={'w-full'}
                data-testid={`database-layout-option-${option.value}`}
                disabled={Boolean(option.disabledReason) || isRefusedLayout(option)}
                onSelect={() => {
                  if (option.value === currentLayout || option.disabledReason || isRefusedLayout(option)) return;
                  void (async () => {
                    try {
                      await updateLayout(option.value);
                    } catch (error) {
                      toast.error(getErrorMessage(error, 'Failed to change view layout'));
                    }
                  })();
                }}
              >
                {currentLayout === DatabaseViewLayout.Gallery ? <ViewIcon layout={option.icon} size='small' /> : null}
                <span>{option.label}</span>
                {option.value === DatabaseViewLayout.Dashboard && !isDashboard && dashboardAction.requiresPro && (
                  <DatabaseViewProBadge />
                )}
                {currentLayout === option.value && <DropdownMenuItemTick />}
              </DropdownMenuItem>
            );

            return (
              <DatabaseViewCreationHint
                key={option.value}
                enabled={isProPlanDatabaseViewLayout(option.icon)}
                reason={option.disabledReason}
              >
                {item}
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
