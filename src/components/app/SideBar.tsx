import { lazy, Suspense, useCallback, useState } from 'react';

import { Role, UIVariant } from '@/application/types';
import { OutlineDrawer } from '@/components/_shared/outline';
import { useUserWorkspaceInfo } from '@/components/app/app.hooks';
import { Meetings } from '@/components/app/meetings/Meetings';
import { Outline } from '@/components/app/outline/Outline';
import { Search } from '@/components/app/search';
import NewPage from '@/components/app/view-actions/NewPage';
import { Workspaces } from '@/components/app/workspaces';
import { NotificationBell } from '@/components/notifications';

const SideBarBottom = lazy(() => import('@/components/app/SideBarBottom'));

interface SideBarProps {
  drawerWidth: number;
  drawerOpened: boolean;
  toggleOpenDrawer: (status: boolean) => void;
  onResizeDrawerWidth: (width: number) => void;
}

function SideBar({ drawerWidth, drawerOpened, toggleOpenDrawer, onResizeDrawerWidth }: SideBarProps) {
  const [scrolled, setScrolled] = useState(false);

  const handleOnScroll = useCallback((scrollTop: number) => {
    setScrolled(scrollTop > 10);
  }, []);

  const userWorkspaceInfo = useUserWorkspaceInfo();

  const role = userWorkspaceInfo?.selectedWorkspace.role;

  return (
    <OutlineDrawer
      onResizeWidth={onResizeDrawerWidth}
      width={drawerWidth}
      open={drawerOpened}
      variant={UIVariant.App}
      onClose={() => toggleOpenDrawer(false)}
      header={
        <div className="flex flex-1 items-center overflow-hidden">
          <Workspaces />
        </div>
      }
      rightActions={<NotificationBell />}
      onScroll={handleOnScroll}
    >
      <div className={'flex w-full flex-1 flex-col gap-1'}>
        <div className='group/actions sticky top-12 z-[1] bg-surface-container-layer-00 px-2 pt-1.5'>
          <Search />
          <Meetings />
          {role === Role.Guest ? null : (
            <div
              style={{
                borderColor: scrolled ? 'var(--border-primary)' : undefined,
              }}
              className='mt-1.5 flex w-full border-b border-transparent pb-3'
            >
              <NewPage />
            </div>
          )}
        </div>

        <Outline width={drawerWidth} />

        {/* Local boundary: without it the first mount of this lazy chunk suspends
            up to the root Suspense and hides the already-rendered app. */}
        {role === Role.Guest ? null : (
          <Suspense fallback={null}>
            <SideBarBottom />
          </Suspense>
        )}
      </div>
    </OutlineDrawer>
  );
}

export default SideBar;
