import { useTranslation } from 'react-i18next';

import { ReactComponent as FilterIcon } from '@/assets/icons/filter.svg';
import { ReactComponent as SortIcon } from '@/assets/icons/sort.svg';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

// Single-source and aggregate views share the same toolbar. Only the caller
// knows which properties can be selected and where a new rule is stored.
export function DatabaseConditionButton({
  kind,
  compact,
  active,
  readOnly,
  expanded,
  toggleExpanded,
  openPicker,
}: {
  kind: 'sort' | 'filter';
  compact?: boolean;
  active: boolean;
  readOnly?: boolean;
  expanded?: boolean;
  toggleExpanded?: () => void;
  openPicker?: () => void;
}) {
  const { t } = useTranslation();
  const label = t(`grid.settings.${kind}`);
  const Icon = kind === 'sort' ? SortIcon : FilterIcon;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={label}
          variant='ghost'
          size={compact ? 'icon-sm' : 'icon'}
          data-testid={`database-actions-${kind}`}
          onClick={(e) => {
            e.stopPropagation();
            // The Filter button always collapses an open bar first.
            if ((kind === 'filter' && expanded) || readOnly || active) toggleExpanded?.();
            else openPicker?.();
          }}
          style={{ color: active ? 'var(--icon-info-thick)' : undefined }}
          type='button'
        >
          <Icon aria-hidden='true' className='h-5 w-5' />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
