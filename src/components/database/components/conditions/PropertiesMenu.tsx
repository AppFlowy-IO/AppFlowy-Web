import { type ReactNode, useMemo } from 'react';

import { FieldType, usePropertiesSelector } from '@/application/database-yjs';
import { DatabasePropertyPicker } from '@/components/database/components/conditions/DatabasePropertyPicker';
import { FieldDisplay } from '@/components/database/components/field';

const DEFAULT_EXCLUDED_TYPES = [FieldType.Summary, FieldType.Translate, FieldType.Media];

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

      return !propertyFilter || propertyFilter(property);
    });
  }, [properties, filteredOut, excludedTypeSet, propertyFilter]);

  return (
    <DatabasePropertyPicker
      open={open}
      onSelect={onSelect}
      onOpenChange={onOpenChange}
      searchPlaceholder={searchPlaceholder}
      properties={filteredProperties}
      hideWhenEmpty={!!filteredOut}
      asChild={asChild}
      renderProperty={(id) => (
        <FieldDisplay className={'max-w-[240px] flex-1 gap-[10px] truncate'} fieldId={id} showRelationDatabaseName />
      )}
    >
      {children}
    </DatabasePropertyPicker>
  );
}

export default PropertiesMenu;
