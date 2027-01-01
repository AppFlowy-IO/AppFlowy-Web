import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useFiltersSelector, useConditionsReadOnly } from '@/application/database-yjs';
import { useAddFilter } from '@/application/database-yjs/dispatch';
import { DatabaseConditionButton } from '@/components/database/components/conditions/DatabaseConditionButton';
import PropertiesMenu from '@/components/database/components/conditions/PropertiesMenu';
import { FILTER_EXCLUDED_FIELD_TYPES } from '@/components/database/components/filters/filter-field-types';

import { useConditionsContext } from './context';

/**
 * The toolbar's Filter button. It reveals the conditions bar (the state of
 * the conditions context), or opens the property picker when there is no
 * filter yet. A dashboard widget has its own tool (`WidgetFilterTool`).
 */
function FiltersButton({ compact = false }: { compact?: boolean }) {
  const filters = useFiltersSelector();
  const readOnly = useConditionsReadOnly();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const addFilter = useAddFilter();
  const conditionsContext = useConditionsContext();
  const expanded = conditionsContext?.expanded;
  const toggleExpanded = conditionsContext?.toggleExpanded;
  const setOpenFilterId = conditionsContext?.setOpenFilterId;
  const setExpanded = conditionsContext?.setExpanded;
  const prevFiltersLengthRef = useRef(filters.length);
  const active = filters.length > 0;

  // Auto-expand conditions panel when first filter is added.
  useEffect(() => {
    const prevLength = prevFiltersLengthRef.current;
    const currentLength = filters.length;

    // If filters went from 0 to 1+, expand the panel
    if (prevLength === 0 && currentLength > 0) {
      setExpanded?.(true);
    }

    prevFiltersLengthRef.current = currentLength;
  }, [filters.length, setExpanded]);

  return (
    <PropertiesMenu
      open={open}
      onOpenChange={setOpen}
      searchPlaceholder={t('grid.settings.filterBy')}
      excludedTypes={FILTER_EXCLUDED_FIELD_TYPES}
      onSelect={(fieldId) => {
        const filterId = addFilter(fieldId);

        setOpenFilterId?.(filterId);
      }}
      asChild
    >
      <div>
        <DatabaseConditionButton
          kind='filter'
          compact={compact}
          active={active}
          expanded={expanded}
          readOnly={readOnly}
          toggleExpanded={toggleExpanded}
          openPicker={() => setOpen(true)}
        />
      </div>
    </PropertiesMenu>
  );
}

export default FiltersButton;
