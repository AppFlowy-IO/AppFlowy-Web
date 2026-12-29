import { type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';

import { FieldType, usePropertiesSelector } from '@/application/database-yjs';
import { useNavigationKey } from '@/components/database/components/conditions/useNavigationKey';
import { FieldDisplay } from '@/components/database/components/field';
import { dropdownMenuItemVariants } from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SearchInput } from '@/components/ui/search-input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

const DEFAULT_EXCLUDED_TYPES = [FieldType.Summary, FieldType.Translate, FieldType.Media, FieldType.Button];

function PropertiesMenu({
  open,
  onSelect,
  onOpenChange,
  searchPlaceholder,
  filteredOut,
  excludedTypes,
  propertyFilter,
  children,
  asChild,
}: {
  onSelect: (id: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  searchPlaceholder?: string;
  filteredOut?: string[];
  excludedTypes?: FieldType[];
  propertyFilter?: (property: { id: string; visible: boolean; name: string; type: FieldType }) => boolean;
  children?: ReactNode;
  asChild?: boolean;
}) {
  const { properties } = usePropertiesSelector(false);
  const [searchInput, setSearchInput] = useState('');
  const excludedTypeSet = useMemo(() => {
    const set = new Set(DEFAULT_EXCLUDED_TYPES);

    (excludedTypes ?? []).forEach((type) => set.add(type));
    return set;
  }, [excludedTypes]);

  const filteredProperties = useMemo(() => {
    return properties.filter((property) => {
      if (filteredOut?.includes(property.id)) {
        return false;
      }

      if (excludedTypeSet.has(property.type)) {
        return false;
      }

      if (propertyFilter && !propertyFilter(property)) {
        return false;
      }

      return property.name.toLowerCase().includes(searchInput.toLowerCase());
    });
  }, [searchInput, properties, filteredOut, excludedTypeSet, propertyFilter]);

  const handleSelect = useCallback(
    (id: string) => {
      onSelect(id);
      onOpenChange?.(false);
    },
    [onOpenChange, onSelect]
  );

  const { selectedId, setSelectedId, listRef, onKeyDown } = useNavigationKey(
    filteredProperties,
    Boolean(searchInput),
    handleSelect
  );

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
        className={cn(filteredProperties.length === 0 && filteredOut ? 'invisible' : 'visible', 'h-7')}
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
        <div>
          <SearchInput
            placeholder={searchPlaceholder}
            className={'mb-2 w-full'}
            value={searchInput}
            onKeyDown={onKeyDown}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setSelectedId(null);
              if (listRef.current) listRef.current.scrollTop = 0;
            }}
          />
          <div
            ref={listRef}
            className='appflowy-scroller flex max-h-[320px] flex-col overflow-hidden overflow-y-auto scroll-auto'
          >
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
                onMouseMove={() => setSelectedId(property.id)}
              >
                <Tooltip delayDuration={1000}>
                  <TooltipTrigger>
                    <FieldDisplay
                      className={'max-w-[240px] flex-1 gap-[10px] truncate'}
                      fieldId={property.id}
                      showRelationDatabaseName
                    />
                  </TooltipTrigger>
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

export default PropertiesMenu;
