import { type KeyboardEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { GridGroup } from '@/application/database-yjs';
import { FieldType } from '@/application/database-yjs/database.type';
import type { VerificationStatus } from '@/application/page-verification/types';
import { ReactComponent as HideIcon } from '@/assets/icons/hide.svg';
import { ReactComponent as ShowIcon } from '@/assets/icons/show.svg';
import { Tag } from '@/components/_shared/tag';
import { SelectOptionColorMap, SelectOptionFgColorMap } from '@/components/database/components/cell/cell.const';
import { VerificationStatusLabel } from '@/components/page-verification/VerificationStatusIcon';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';

/**
 * One row of the "Groups" section. Grid/List/Timeline pass their `GridGroup`s
 * straight through; Board derives rows from its columns.
 */
export type DatabaseSettingGroupVisibilityGroup = Pick<GridGroup, 'id' | 'label' | 'option' | 'isDefault'> & {
  /** Grid/List/Timeline: the persisted flag. Board: whether the column is currently rendered. */
  visible: boolean;
  rows?: unknown[];
};

export const GRID_GROUP_VISIBILITY_LIMIT = 40;

function GridGroupVisibilityLabel({
  fieldType,
  group,
  testIdPrefix,
}: {
  fieldType?: FieldType;
  group: DatabaseSettingGroupVisibilityGroup;
  testIdPrefix: string;
}) {
  if (fieldType === FieldType.Verification) return <VerificationStatusLabel status={group.id as VerificationStatus} />;
  if (!group.option) return <span className='truncate'>{group.label}</span>;

  const backgroundToken = SelectOptionColorMap[group.option.color];
  const textToken = SelectOptionFgColorMap[group.option.color];

  return (
    <div
      className='min-w-0'
      data-background-color-token={backgroundToken}
      data-testid={`${testIdPrefix}-group-visibility-option-tag-${group.id}`}
      data-text-color-token={textToken}
    >
      <Tag bgColor={backgroundToken} label={group.option.name} textColor={textToken} />
    </div>
  );
}

export function GridGroupVisibilityList({
  fieldType,
  groups,
  setVisibility,
  testIdPrefix = 'grid',
}: {
  fieldType?: FieldType;
  groups: DatabaseSettingGroupVisibilityGroup[];
  setVisibility: (groupId: string, visible: boolean) => void;
  testIdPrefix?: string;
}) {
  const { t } = useTranslation();
  const [searchValue, setSearchValue] = useState('');
  const searchEnabled = groups.length > GRID_GROUP_VISIBILITY_LIMIT;
  // Ignore stale text as soon as a newly selected field no longer needs the
  // search control. DatabaseSettingGroup also keys this list by field id so a
  // different grouping field starts with a clean query.
  const normalizedSearch = searchEnabled ? searchValue.trim().toLocaleLowerCase() : '';
  const filteredGroups = useMemo(() => {
    if (!normalizedSearch) return groups;

    return groups.filter(
      (group) =>
        group.label.toLocaleLowerCase().includes(normalizedSearch) ||
        group.id.toLocaleLowerCase().includes(normalizedSearch)
    );
  }, [groups, normalizedSearch]);
  const renderedGroups = filteredGroups.slice(0, GRID_GROUP_VISIBILITY_LIMIT);
  const isLimited = renderedGroups.length < filteredGroups.length;
  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Inside the box the horizontal arrows move the caret; Radix would close
    // the submenu on ArrowLeft.
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.stopPropagation();
      return;
    }

    if (event.ctrlKey || event.altKey || event.metaKey || event.key.length !== 1) return;

    // Radix uses printable keys for menu typeahead. Keep them in the search
    // box instead. Space is also a menu selection key, so insert it ourselves
    // before Radix suppresses the native input action.
    event.stopPropagation();
    if (event.key !== ' ') return;

    event.preventDefault();
    const input = event.currentTarget;
    const selectionStart = input.selectionStart ?? searchValue.length;
    const selectionEnd = input.selectionEnd ?? selectionStart;
    const nextValue = `${searchValue.slice(0, selectionStart)} ${searchValue.slice(selectionEnd)}`;

    setSearchValue(nextValue);
    window.setTimeout(() => input.setSelectionRange(selectionStart + 1, selectionStart + 1));
  };

  return (
    <>
      {searchEnabled && (
        <div className='sticky top-0 z-[1] bg-surface-primary py-1'>
          <DropdownMenuItem asChild onSelect={(event) => event.preventDefault()}>
            <input
              aria-label={t('searchLabel', 'Search groups')}
              autoComplete='off'
              className='h-8 w-full cursor-text rounded-300 border border-border-primary bg-fill-content px-2 text-sm text-text-primary outline-none placeholder:text-text-tertiary focus:border-border-theme-thick focus:ring-[0.5px] focus:ring-border-theme-thick'
              data-testid={`${testIdPrefix}-group-visibility-search`}
              onChange={(event) => setSearchValue(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={t('searchLabel', 'Search groups')}
              role='searchbox'
              type='search'
              value={searchValue}
            />
          </DropdownMenuItem>
        </div>
      )}

      {renderedGroups.map((group) => (
        <DropdownMenuItem
          aria-checked={group.visible}
          data-testid={`${testIdPrefix}-group-visibility-${group.id}`}
          key={group.id}
          onSelect={(event) => {
            event.preventDefault();
            setVisibility(group.id, !group.visible);
          }}
          role='menuitemcheckbox'
        >
          <GridGroupVisibilityLabel fieldType={fieldType} group={group} testIdPrefix={testIdPrefix} />
          {/* Desktop _GroupVisibilityRow: show_s in icon-secondary while visible, hide_m in icon-tertiary while hidden. */}
          {group.visible ? (
            <ShowIcon
              aria-hidden='true'
              className='ml-auto text-icon-secondary'
              data-testid={`${testIdPrefix}-group-visibility-shown-${group.id}`}
            />
          ) : (
            <HideIcon
              aria-hidden='true'
              className='ml-auto text-icon-tertiary'
              data-testid={`${testIdPrefix}-group-visibility-hidden-${group.id}`}
            />
          )}
        </DropdownMenuItem>
      ))}

      {/* Only a search can leave no match; an empty "Groups" list itself stays silent, as on desktop. */}
      {normalizedSearch && filteredGroups.length === 0 ? (
        <div
          className='px-3 py-2 text-sm text-text-secondary'
          data-testid={`${testIdPrefix}-group-visibility-empty`}
          role='status'
        >
          {t('grid.settings.noMatchingGroups', { defaultValue: 'No matching groups' })}
        </div>
      ) : null}

      {isLimited && (
        <div
          className='px-3 py-2 text-xs text-text-secondary'
          data-testid={`${testIdPrefix}-group-visibility-limit`}
          role='status'
        >
          {t('grid.settings.groupVisibilityLimited', {
            defaultValue: 'Showing {{shown}} of {{total}} groups. Search to find more.',
            shown: renderedGroups.length,
            total: filteredGroups.length,
          })}
        </div>
      )}
    </>
  );
}
