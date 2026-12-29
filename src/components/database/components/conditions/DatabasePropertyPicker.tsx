import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';

import { useNavigationKey } from '@/components/database/components/conditions/useNavigationKey';
import { dropdownMenuItemVariants } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SearchInput } from '@/components/ui/search-input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

type Property = { id: string; name: string };

/** The searchable property menu, independent of the source of its fields. */
export function DatabasePropertyPicker({
  open,
  onSelect,
  onOpenChange,
  searchPlaceholder,
  properties,
  renderProperty,
  hideWhenEmpty,
  children,
  asChild,
}: {
  onSelect: (id: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  searchPlaceholder?: string;
  properties: readonly Property[];
  renderProperty: (id: string) => ReactNode;
  hideWhenEmpty?: boolean;
  children?: ReactNode;
  asChild?: boolean;
}) {
  const [searchInput, setSearchInput] = useState('');
  const filteredProperties = useMemo(
    () => properties.filter((property) => property.name.toLowerCase().includes(searchInput.toLowerCase())),
    [properties, searchInput]
  );
  const [element, setElement] = useState<HTMLElement | null>(null);

  const handleSelect = useCallback(
    (id: string) => {
      // A previous keyboard highlight may have disappeared while typing.
      if (!filteredProperties.some((item) => item.id === id)) return;
      onSelect(id);
      onOpenChange?.(false);
    },
    [filteredProperties, onOpenChange, onSelect]
  );

  const { selectedId, setSelectedId } = useNavigationKey({
    element,
    onToggleItemId: handleSelect,
  });

  useEffect(() => {
    if (!open) {
      setSearchInput('');
      setSelectedId(null);
    }
  }, [open, setSelectedId]);

  return (
    <Popover modal='backdrop' open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        asChild={asChild}
        className={cn(filteredProperties.length === 0 && hideWhenEmpty ? 'invisible' : 'visible', 'h-7')}
        disabled={filteredProperties.length === 0}
      >
        {children || <button className={'absolute left-0 top-0 z-[-1] h-full w-full'} />}
      </PopoverTrigger>
      <PopoverContent
        className={'p-2'}
        onClick={(e) => {
          e.stopPropagation();
        }}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <div ref={setElement}>
          <SearchInput
            aria-label={searchPlaceholder}
            placeholder={searchPlaceholder}
            className={'mb-2 w-full'}
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
            }}
          />
          <div className={'appflowy-scroller flex max-h-[320px] flex-col overflow-hidden overflow-y-auto '}>
            {filteredProperties.map((property) => (
              <div
                data-item-id={property.id}
                className={cn(
                  dropdownMenuItemVariants({ variant: 'default' }),
                  selectedId === property.id && 'bg-fill-content-hover'
                )}
                key={property.id}
                onClick={() => {
                  handleSelect(property.id);
                }}
                onMouseEnter={() => setSelectedId(property.id)}
              >
                <Tooltip delayDuration={1000}>
                  <TooltipTrigger>{renderProperty(property.id)}</TooltipTrigger>
                  <TooltipContent side={'right'}>{property.name}</TooltipContent>
                </Tooltip>
              </div>
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
