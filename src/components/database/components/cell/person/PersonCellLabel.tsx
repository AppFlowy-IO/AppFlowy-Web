import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

interface Props {
  displayName: string;
  avatarUrl?: string;
  avatarSize?: 'xs' | 'sm';
  anonymous?: boolean;
}

export function PersonCellLabel({ displayName, avatarUrl, avatarSize = 'xs', anonymous = false }: Props) {
  return (
    <>
      <Avatar size={avatarSize} className={cn(anonymous && 'bg-fill-content')}>
        {!anonymous && <AvatarImage src={avatarUrl} alt={displayName} />}
        <AvatarFallback className={cn('text-xs', anonymous && 'text-text-tertiary')}>
          {anonymous ? '·' : displayName}
        </AvatarFallback>
      </Avatar>
      {/* Compact layouts can hide the label and keep the avatar. */}
      <span
        className={cn('person-cell-name truncate text-sm', anonymous && 'text-text-tertiary')}
        title={anonymous ? undefined : displayName}
      >
        {displayName}
      </span>
    </>
  );
}
