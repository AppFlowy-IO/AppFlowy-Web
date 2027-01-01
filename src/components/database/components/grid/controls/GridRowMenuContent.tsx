import type { ReactComponent as UpIcon } from '@/assets/icons/arrow_up.svg';
import type { GridOptions } from '@/components/database/grid/useGridContext';
import { DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';

export interface RowMenuAction {
  testId: string;
  label: string;
  icon: typeof UpIcon;
  action: 'insertAbove' | 'insertBelow' | 'duplicate' | 'delete';
  loading?: boolean;
  /** A returned promise keeps the menu open until it settles. */
  onSelect: () => void | Promise<void>;
}

export function GridRowMenuContent({
  actions,
  onClose,
  menu,
}: {
  actions: RowMenuAction[];
  onClose: () => void;
  menu: NonNullable<GridOptions['rows']>['menu'];
}) {
  return (
    <DropdownMenuContent side={'right'} onCloseAutoFocus={(e) => e.preventDefault()}>
      <DropdownMenuGroup>
        {actions
          .filter((item) => menu !== 'deleteOnly' || item.action === 'delete')
          .map((item) => (
            <DropdownMenuItem
              key={item.label}
              data-testid={item.testId}
              onSelect={async (e) => {
                e.preventDefault();
                if (item.loading) return;
                await item.onSelect();
                onClose();
              }}
            >
              {item.loading ? <Progress variant={'primary'} /> : <item.icon />}
              {item.label}
            </DropdownMenuItem>
          ))}
      </DropdownMenuGroup>
    </DropdownMenuContent>
  );
}
