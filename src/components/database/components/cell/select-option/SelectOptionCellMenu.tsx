import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import {
  FieldType,
  parseSelectOptionTypeOptions,
  SelectOption,
  useFieldSelector,
  useSelectFieldOptions,
} from '@/application/database-yjs';
import { SelectOptionCell as SelectOptionCellType } from '@/application/database-yjs/cell.type';
import { useAddSelectOption, useUpdateCellDispatch } from '@/application/database-yjs/dispatch';
import {
  findSelectOptionByName,
  generateOptionId,
  getColorByOption,
} from '@/application/database-yjs/fields/select-option/utils';
import { createDatabaseHistoryGroup } from '@/application/database-yjs/history';
import { YjsDatabaseKey } from '@/application/types';
import { Tag } from '@/components/_shared/tag';
import { TagsInput, Tag as TagType } from '@/components/database/components/cell/select-option/TagsInput';
import Options from '@/components/database/components/property/select/Options';
import { useGridHistoryScopeId, useRestoreGridHistoryFocus } from '@/components/database/grid/useGridContext';
import { isDatabaseHistoryHotkey } from '@/components/database/hooks/useDatabaseRowHistoryHotkeys';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';

const CREATE_OPTION = Symbol('create');

function SelectOptionCellMenu({
  open,
  onOpenChange,
  fieldId,
  rowId,
  selectOptionIds,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectOptionIds: string[];
  cell?: SelectOptionCellType;
  fieldId: string;
  rowId: string;
}) {
  const historyScopeId = useGridHistoryScopeId();
  const restoreGridHistoryFocus = useRestoreGridHistoryFocus();
  const { field, clock } = useFieldSelector(fieldId);
  const onCreateOption = useAddSelectOption(fieldId);
  const onUpdateCell = useUpdateCellDispatch(rowId, fieldId);
  const fieldType = field ? Number(field.get(YjsDatabaseKey.type)) : null;
  const isMultiple = fieldType === FieldType.MultiSelect;
  const typeOption = useMemo(() => {
    if (!field) return null;
    return parseSelectOptionTypeOptions(field);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [field, clock]);
  const { t } = useTranslation();

  const [searchValue, setSearchValue] = useState<string>('');
  const [activeId, setActiveId] = useState<string | typeof CREATE_OPTION>();
  const options = useSelectFieldOptions(fieldId, searchValue);
  const composing = useRef(false);
  const revealOption = useRef<(index: number) => void>(null);
  const createdShow = useMemo(() => {
    if (!searchValue.trim()) return false;
    return !findSelectOptionByName(typeOption?.options ?? [], searchValue);
  }, [searchValue, typeOption]);

  const activeIndex =
    activeId === CREATE_OPTION && createdShow
      ? options.length
      : Math.max(
          0,
          options.findIndex((option) => option.id === activeId)
        );
  const hoveredId = options[activeIndex]?.id;
  const createActive = createdShow && activeIndex === options.length;

  // Reveal the fallback only if a peer removed the active option. Unrelated
  // updates must leave a manually scrolled list in place.
  useLayoutEffect(() => {
    if (activeId === undefined || activeId === (createActive ? CREATE_OPTION : hoveredId)) return;
    setActiveId(undefined);
    revealOption.current?.(0);
  }, [activeId, createActive, hoveredId]);

  const handleSearch = useCallback((value: string) => {
    // TagsInput owns the preedit. Keep the current results and scroll position
    // until the input method commits its text.
    if (composing.current) return;
    setSearchValue(value);
    setActiveId(undefined);
    revealOption.current?.(0);
  }, []);

  const tags = useMemo(() => {
    if (!typeOption) return [];

    return selectOptionIds
      .map((id) => {
        const option = typeOption.options?.find((option) => option?.id === id);

        if (!option) return null;
        return {
          id: option.id,
          text: option.name,
          color: option.color,
        };
      })
      .filter(Boolean) as TagType[];
  }, [selectOptionIds, typeOption]);

  const handleTagsChange = useCallback(
    (newTags: TagType[]) => {
      const selectedIds = newTags.map((tag) => tag.id);
      const newData = selectedIds.join(',');

      if (isMultiple) void onUpdateCell(newData, undefined, { displayedIds: selectOptionIds });
      else void onUpdateCell(newData);
    },
    [isMultiple, onUpdateCell, selectOptionIds]
  );

  const handleSelectOption = useCallback(
    (optionId: string, historyGroup?: object) => {
      const isSelected = selectOptionIds.includes(optionId);

      const selected = isSelected
        ? selectOptionIds.filter((id) => id !== optionId)
        : isMultiple ? [...selectOptionIds, optionId] : [optionId];

      void onUpdateCell(selected.join(','), undefined, isMultiple ? { historyGroup, displayedIds: selectOptionIds } : { historyGroup });

      if (searchValue) handleSearch('');
    },
    [handleSearch, isMultiple, onUpdateCell, searchValue, selectOptionIds]
  );

  const handleCreateOption = useCallback(() => {
    if (!searchValue.trim()) return;
    const newOption: SelectOption = {
      id: generateOptionId(),
      name: searchValue,
      color: getColorByOption(typeOption?.options || []),
    };

    const historyGroup = createDatabaseHistoryGroup();

    const optionId = onCreateOption(newOption, historyGroup);

    if (optionId) handleSelectOption(optionId, historyGroup);
  }, [handleSelectOption, onCreateOption, searchValue, typeOption]);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
      e.stopPropagation();
      return;
    }

    if (!isDatabaseHistoryHotkey(e.nativeEvent) || searchValue !== '') {
      e.stopPropagation();
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      if (createActive) handleCreateOption();
      else if (hoveredId) handleSelectOption(hoveredId);
      return;
    }

    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();

    const count = options.length + Number(createdShow);

    if (!count) return;
    const step = e.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = (activeIndex + step + count) % count;

    setActiveId(options[nextIndex]?.id ?? CREATE_OPTION);
    if (nextIndex < options.length) revealOption.current?.(nextIndex);
  };

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) restoreGridHistoryFocus?.();
      onOpenChange(nextOpen);
    },
    [onOpenChange, restoreGridHistoryFocus]
  );

  return (
    <Popover modal='backdrop' open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger className={'absolute left-0 top-0 z-[-1] h-full w-full'} />
      <PopoverContent
        data-testid='select-option-menu'
        data-database-history-scope={historyScopeId}
        side={'bottom'}
        align={'start'}
        onMouseDown={(e) => {
          e.preventDefault();
        }}
        className={'flex max-h-[var(--radix-popover-content-available-height)] max-w-[240px] flex-col overflow-hidden'}
      >
        <div className={'shrink-0 p-2 [@media(max-height:400px)]:py-1'}>
          <TagsInput
            onWheel={(e) => e.stopPropagation()}
            autoFocus
            onMouseDown={(e) => {
              e.stopPropagation();
            }}
            className={'w-full'}
            multiple={isMultiple}
            tags={tags}
            onKeyDown={handleKeyDown}
            data-database-history-hotkeys={searchValue === '' ? 'true' : undefined}
            onTagsChange={handleTagsChange}
            inputValue={searchValue}
            onInputChange={handleSearch}
            onCompositionStart={() => {
              composing.current = true;
            }}
            onCompositionEnd={(event) => {
              composing.current = false;
              if (event.currentTarget.value !== searchValue) handleSearch(event.currentTarget.value);
            }}
          />
        </div>

        <Separator />
        <div className={'flex min-h-0 flex-col p-2 [@media(max-height:400px)]:py-1'}>
          {/* Leave space for a full option between the input and Create in landscape. */}
          <Label className={'h-8 shrink-0 [@media(max-height:400px)]:hidden'}>{t('grid.selectOption.panelTitle')}</Label>
          <Options
            fieldId={fieldId}
            selectedOptionIds={selectOptionIds}
            onSelectOption={handleSelectOption}
            hoveredId={hoveredId}
            options={options}
            onHover={setActiveId}
            revealRef={revealOption}
          />
          {createdShow ? (
            <div
              className={cn(
                'relative flex min-h-[32px] shrink-0 cursor-pointer items-center gap-[10px] rounded-300 px-2 py-1',
                'outline-hidden select-none text-sm text-text-secondary',
                createActive && 'bg-fill-content-hover text-text-primary'
              )}
              onMouseMove={() => setActiveId(CREATE_OPTION)}
              onClick={(e) => {
                e.preventDefault();
                handleCreateOption();
              }}
            >
              {t('button.create')}
              <Tag label={searchValue} />
            </div>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default SelectOptionCellMenu;
