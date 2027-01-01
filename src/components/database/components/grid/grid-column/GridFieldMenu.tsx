import React, { RefObject, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FieldType, useDatabaseView, useFieldSelector, useFieldWrap } from '@/application/database-yjs';
import {
  useAddAdvancedFilterAndRebuild,
  useAddFilter,
  useAddPropertyLeftDispatch,
  useAddPropertyRightDispatch,
  useDuplicatePropertyDispatch,
  useHidePropertyDispatch,
  useTogglePropertyWrapDispatch,
} from '@/application/database-yjs/dispatch';
import { hasAdvancedFilterRoot } from '@/application/database-yjs/filter';
import { useDatabaseVerification } from '@/application/page-verification/database';
import { getVerificationPropertyId } from '@/application/page-verification/native';
import { YDatabaseField, YjsDatabaseKey } from '@/application/types';
import { ReactComponent as LeftIcon } from '@/assets/icons/arrow_left.svg';
import { ReactComponent as RightIcon } from '@/assets/icons/arrow_right.svg';
import { ReactComponent as EditIcon } from '@/assets/icons/controller.svg';
import { ReactComponent as DeleteIcon } from '@/assets/icons/delete.svg';
import { ReactComponent as DuplicateIcon } from '@/assets/icons/duplicate.svg';
import { ReactComponent as EraserIcon } from '@/assets/icons/eraser.svg';
import { ReactComponent as FilterIcon } from '@/assets/icons/filter.svg';
import { ReactComponent as HideIcon } from '@/assets/icons/hide.svg';
import { useConditionsActions } from '@/components/database/components/conditions/context';
import { FILTER_EXCLUDED_FIELD_TYPES } from '@/components/database/components/filters/filter-field-types';
import ClearCellsConfirm from '@/components/database/components/property/ClearCellsConfirm';
import DeletePropertyConfirm from '@/components/database/components/property/DeletePropertyConfirm';
import PropertyMenu from '@/components/database/components/property/PropertyMenu';
import { PropertyMenuActions } from '@/components/database/components/property/PropertyMenuContent';
import PropertyProfile from '@/components/database/components/property/PropertyProfile';
import { useGridContext } from '@/components/database/grid/useGridContext';
import { isFieldEditingDisabled } from '@/components/database/utils/field-editing';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';

type FieldOperation = {
  testId: string;
  label: string;
  icon: React.ReactNode;
  onSelect: () => void;
  disabled?: boolean;
  variant?: 'destructive';
};

/** Mounted with the open menu only: the headers of a wide table must not all listen to its verification. */
function GridFieldActions({
  field,
  operations,
  firstItemRef,
}: {
  field?: YDatabaseField;
  operations: FieldOperation[];
  firstItemRef: RefObject<HTMLDivElement>;
}) {
  const { property } = useDatabaseVerification();
  const isVerification = Number(field?.get(YjsDatabaseKey.type)) === FieldType.Verification;
  // A column that is not connected to the property of Cloud shows no verification that could be cleared.
  const hasNothingToClear = isVerification && (!property || getVerificationPropertyId(field) !== property.id);

  return (
    <PropertyMenuActions
      operations={hasNothingToClear ? operations.filter(({ testId }) => testId !== 'clear') : operations}
      testIdPrefix='grid-field'
      preservePointerFocus
      firstItemRef={firstItemRef}
    />
  );
}

/** A header cell's field menu, with its property editor and confirmations; the cell renders it beside its content. */
function GridFieldMenu({
  fixedColumns,
  fieldId,
  rowKey,
  isSticky,
  menuOpen,
  setMenuOpen,
}: {
  fixedColumns?: boolean;
  fieldId: string;
  /** The render key of the cell's header row. */
  rowKey: string;
  /** Whether the cell is in the sticky header, which holds every field menu while it shows. */
  isSticky?: boolean;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
}) {
  const { field } = useFieldSelector(fieldId);
  const isPrimary = field?.get(YjsDatabaseKey.is_primary);
  const type = Number(field?.get(YjsDatabaseKey.type)) as FieldType;
  const isEditingDisabled = isFieldEditingDisabled(type);
  const wrap = useFieldWrap(fieldId);
  const onToggleWrap = useTogglePropertyWrapDispatch();
  const onAddPropertyLeft = useAddPropertyLeftDispatch();
  const onAddPropertyRight = useAddPropertyRightDispatch();
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [clearCellsConfirmOpen, setClearCellsConfirmOpen] = useState(false);

  const { activePropertyId, activePropertyRowKey, setActivePropertyId } = useGridContext();
  // A grouped grid repeats its header row once per group, and one copy of the
  // cell shows the property editor: the sticky header's while it holds the
  // field menus, else the one in the header row `activePropertyRowKey` names.
  const propertyMenuOpen = activePropertyId === fieldId && (isSticky || activePropertyRowKey === rowKey);

  const onDuplicateProperty = useDuplicatePropertyDispatch();
  const onHideProperty = useHidePropertyDispatch();

  const { t } = useTranslation();

  // Desktop parity: the field editor exposes a "Filter" action that creates a
  // filter on this field and immediately opens its editor in the filter bar.
  // Only the stable actions context is consumed here, and advanced mode is
  // read from the view on demand — column headers must not re-render (or hold
  // Yjs observers) for filter-state churn they only need at click time.
  const conditionsActions = useConditionsActions();
  const databaseView = useDatabaseView();
  const addFilter = useAddFilter();
  const addAdvancedFilter = useAddAdvancedFilterAndRebuild();
  const canCreateFilter = !FILTER_EXCLUDED_FIELD_TYPES.includes(type) && Boolean(conditionsActions);

  const handleCreateFilter = React.useCallback(() => {
    if (!conditionsActions) return;

    conditionsActions.setExpanded(true);

    if (hasAdvancedFilterRoot(databaseView?.get(YjsDatabaseKey.filters))) {
      addAdvancedFilter(fieldId);
      conditionsActions.setAdvancedPanelOpen(true);
    } else {
      const filterId = addFilter(fieldId);

      conditionsActions.setOpenFilterId(filterId);
    }

    setMenuOpen(false);
  }, [addAdvancedFilter, addFilter, conditionsActions, databaseView, fieldId, setMenuOpen]);

  const operations = useMemo<FieldOperation[]>(() => {
    const items: FieldOperation[] = [];

    if (!isEditingDisabled && (!fixedColumns || type === FieldType.Relation || type === FieldType.CreatedTime)) {
      items.push({
        testId: 'edit-property',
        label: t('grid.field.editProperty'),
        icon: <EditIcon />,
        onSelect: () => {
          setActivePropertyId(fieldId, rowKey);
          setMenuOpen(false);
        },
      });
    }

    const filter = canCreateFilter
      ? [{
          testId: 'filter',
          label: t('grid.settings.filter'),
          icon: <FilterIcon />,
          onSelect: handleCreateFilter,
        }]
      : [];

    // A fixed embed can configure its existing properties, including an
    // unbound Relation, without exposing schema or visibility mutations.
    if (fixedColumns) return [...items, ...filter];

    items.push(
      {
        testId: 'insert-left',
        label: t('grid.field.insertLeft'),
        icon: <LeftIcon />,
        onSelect: () => {
          const id = onAddPropertyLeft(fieldId);

          setActivePropertyId(id, rowKey);
        },
      },
      {
        testId: 'insert-right',
        label: t('grid.field.insertRight'),
        icon: <RightIcon />,
        onSelect: () => {
          const id = onAddPropertyRight(fieldId);

          setActivePropertyId(id, rowKey);
        },
      },
      {
        testId: 'hide',
        label: t('grid.field.hide'),
        icon: <HideIcon />,
        onSelect: () => {
          onHideProperty(fieldId);
        },
      },
      ...filter,
      // A database holds one Verification property.
      ...(type === FieldType.Verification
        ? []
        : [
            {
              testId: 'duplicate',
              label: t('grid.field.duplicate'),
              icon: <DuplicateIcon />,
              disabled: isPrimary,
              onSelect: () => {
                onDuplicateProperty(fieldId);
              },
            },
          ]),
      // A formula column has no stored cells, so there is nothing to clear.
      ...(type === FieldType.Formula
        ? []
        : [
            {
              testId: 'clear',
              label: t('grid.field.clear'),
              icon: <EraserIcon />,
              onSelect: () => {
                setClearCellsConfirmOpen(true);
              },
            },
          ]),
      {
        testId: 'delete',
        label: t('grid.field.delete'),
        icon: <DeleteIcon />,
        variant: 'destructive',
        disabled: isPrimary,
        onSelect: () => {
          setDeleteConfirmOpen(true);
        },
      }
    );

    return items;
  }, [
    t,
    fixedColumns,
    isPrimary,
    setActivePropertyId,
    fieldId,
    rowKey,
    setMenuOpen,
    onAddPropertyLeft,
    onAddPropertyRight,
    onHideProperty,
    onDuplicateProperty,
    isEditingDisabled,
    canCreateFilter,
    handleCreateFilter,
    type,
  ]);

  const secondItemRef = useRef<HTMLDivElement | null>(null);

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger asChild>
          <Button tabIndex={-1} className={'pointer-events-none absolute left-0 right-0 top-0 z-[-1] opacity-0'} />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className='max-h-[var(--radix-dropdown-menu-content-available-height)]'
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {isEditingDisabled && (
            <div className='mb-2 px-2 py-1.5 text-sm text-text-secondary'>{t('common.editNotSupported')}</div>
          )}
          {!isEditingDisabled && !fixedColumns && (
            <PropertyProfile
              className={'mb-2'}
              fieldId={fieldId}
              onNext={() => {
                secondItemRef.current?.focus();
              }}
              onEnter={() => {
                setMenuOpen(false);
              }}
            />
          )}
          <GridFieldActions field={field} operations={operations} firstItemRef={secondItemRef} />
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              data-testid={'grid-field-wrap'}
              data-state={wrap ? 'checked' : 'unchecked'}
              onPointerMove={(e) => e.preventDefault()}
              onPointerEnter={(e) => e.preventDefault()}
              onPointerLeave={(e) => e.preventDefault()}
              onSelect={(e) => {
                e.preventDefault();
                onToggleWrap(fieldId, !wrap);
              }}
            >
              {t('grid.field.wrapCellContent')}
              <DropdownMenuShortcut
                onSelect={(e) => {
                  e.preventDefault();
                }}
                className={'flex items-center'}
              >
                <Switch
                  onClick={(e) => {
                    e.stopPropagation();
                  }}
                  checked={wrap}
                  onCheckedChange={(e) => {
                    onToggleWrap(fieldId, e);
                  }}
                />
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <PropertyMenu
        configurationOnly={fixedColumns}
        open={propertyMenuOpen}
        onOpenChange={(status) => {
          if (!status) {
            setActivePropertyId(undefined);
          }
        }}
        fieldId={fieldId}
      />
      <DeletePropertyConfirm
        fieldId={fieldId}
        onClose={() => {
          setDeleteConfirmOpen(false);
        }}
        open={deleteConfirmOpen}
      />
      <ClearCellsConfirm
        fieldId={fieldId}
        onClose={() => {
          setClearCellsConfirmOpen(false);
        }}
        open={clearCellsConfirmOpen}
      />
    </>
  );
}

export default GridFieldMenu;
