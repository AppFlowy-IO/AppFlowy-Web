import { ReactComponent as CheckedIcon } from '@/assets/icons/check_filled.svg';
import { ReactComponent as UncheckedIcon } from '@/assets/icons/uncheck.svg';
import { cn } from '@/lib/utils';

/** The database checkbox glyph. The surrounding control owns focus and interaction. */
export function CheckboxIndicator({ checked, className }: { checked: boolean; className?: string }) {
  const Icon = checked ? CheckedIcon : UncheckedIcon;

  return (
    <Icon
      aria-hidden='true'
      className={cn(
        'h-5 w-5',
        checked ? 'text-text-action' : 'text-border-primary hover:text-border-primary-hover',
        className
      )}
      data-testid={checked ? 'checkbox-checked-icon' : 'checkbox-unchecked-icon'}
    />
  );
}
