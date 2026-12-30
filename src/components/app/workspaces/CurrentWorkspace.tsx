import { UserWorkspaceInfo, Workspace } from '@/application/types';
import { ReactComponent as AppFlowyLogo } from '@/assets/icons/appflowy.svg';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Progress } from '@/components/ui/progress';

function CurrentWorkspace({
  userWorkspaceInfo,
  selectedWorkspace,
  onChangeWorkspace,
  changeLoading,
  avatarSize = 'xs',
}: {
  userWorkspaceInfo?: UserWorkspaceInfo;
  selectedWorkspace?: Workspace;
  onChangeWorkspace: (selectedId: string) => void;
  avatarSize?: 'xs' | 'sm' | 'md' | 'xl';
  changeLoading?: boolean;
}) {
  if (!userWorkspaceInfo || !selectedWorkspace) {
    return (
      <span
        className={'flex h-[48px] cursor-pointer items-center gap-1 p-1 text-text-primary'}
        onClick={async () => {
          const selectedId = userWorkspaceInfo?.selectedWorkspace?.id || userWorkspaceInfo?.workspaces[0]?.id;

          if (!selectedId) return;

          void onChangeWorkspace(selectedId);
        }}
      >
        <AppFlowyLogo className='!h-full !w-[118px]' />
      </span>
    );
  }

  return (
    <span className={'flex min-h-[48px] min-w-0 flex-1 items-center gap-2'}>
      {(
        <Avatar shape={'square'} size={avatarSize}>
          <AvatarImage src={selectedWorkspace.icon} alt={''} />
          <AvatarFallback name={selectedWorkspace.name}>
            {selectedWorkspace.icon ? <span className='text-lg'>{selectedWorkspace.icon}</span> : selectedWorkspace.name}
          </AvatarFallback>
        </Avatar>
      )}

      <span data-testid='current-workspace-name' className={'flex-1 truncate font-semibold text-text-primary'}>
        {selectedWorkspace.name}
      </span>
      {changeLoading && <Progress variant={'primary'} />}
    </span>
  );
}

export default CurrentWorkspace;
